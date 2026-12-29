import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNull } from 'drizzle-orm';
import { GithubOAuthError } from '../auth/github.client.js';
import { GithubUserTokensService } from '../auth/github-user-tokens.service.js';
import { userGithubAccounts } from '../auth/user-github-accounts.table.js';
import { conversations } from '../conversations/conversations.table.js';
import type { Database, Transaction } from '../database/database.js';
import { isUniqueViolation } from '../database/constraint-violation.js';
import { findProjectMemberAccess } from '../projects/project-access.js';
import { projects } from '../projects/projects.table.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import { tasks, taskStatuses } from '../tasks/tasks.table.js';
import { users } from '../users/users.table.js';
import { lockMembership } from '../workspaces/workspace-locks.js';
import {
  githubAlreadyConnected,
  githubAuthorizationRequired,
  githubConnectionConflict,
  githubInstallationAccessDenied,
  githubInstallationNotFound,
  githubNotConfigured,
  githubNotConnected,
  githubRepositoryNotFound,
  githubRepositoryTaken,
  githubUnavailable,
} from './github-errors.js';
import { GithubIntegrationConfig } from './github-integration.config.js';
import {
  GithubApiClient,
  type GithubRepositoryDetails,
} from './github-api.client.js';
import type {
  CreateGithubConnectionRequest,
  GithubAutoTransitionsUpdate,
  GithubConnection,
  GithubInstallation,
  GithubRepository,
  GithubSettings,
  RemoveGithubConnectionQuery,
  UpdateGithubConnectionRequest,
} from './github.schema.js';
import {
  githubConnections,
  githubPullRequests,
  taskPullRequests,
} from './github.table.js';

const CONNECTION_COLUMNS = {
  id: githubConnections.id,
  version: githubConnections.version,
  repositoryId: githubConnections.repositoryId,
  repositoryFullName: githubConnections.repositoryFullName,
  repositoryPrivate: githubConnections.repositoryPrivate,
  repositoryDefaultBranch: githubConnections.repositoryDefaultBranch,
  repositoryHtmlUrl: githubConnections.repositoryHtmlUrl,
  repositoryMetadataUpdatedAt: githubConnections.repositoryMetadataUpdatedAt,
  repositoryVisibilityUpdatedAt:
    githubConnections.repositoryVisibilityUpdatedAt,
  channelId: githubConnections.channelId,
  openedStatusId: githubConnections.openedStatusId,
  reopenedStatusId: githubConnections.reopenedStatusId,
  mergedStatusId: githubConnections.mergedStatusId,
  closedStatusId: githubConnections.closedStatusId,
  createdAt: githubConnections.createdAt,
  updatedAt: githubConnections.updatedAt,
};

interface ConnectionRecord {
  id: string;
  version: number;
  repositoryId: string;
  repositoryFullName: string;
  repositoryPrivate: boolean;
  repositoryDefaultBranch: string;
  repositoryHtmlUrl: string;
  repositoryMetadataUpdatedAt: Date | null;
  repositoryVisibilityUpdatedAt: Date | null;
  channelId: string;
  openedStatusId: string | null;
  reopenedStatusId: string | null;
  mergedStatusId: string | null;
  closedStatusId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface ProjectStatusOption {
  id: string;
  name: string;
}

const OPENED_DEFAULT_NAME = 'на проверке';
const MERGED_DEFAULT_NAME = 'готово';

function statusIdByName(
  statuses: readonly ProjectStatusOption[],
  name: string,
): string | null {
  const wanted = name.trim().toLowerCase();
  const match = statuses.find(
    (status) => status.name.trim().toLowerCase() === wanted,
  );
  return match?.id ?? null;
}

/**
 * Default automatic transitions of a new connection (ADR-0027): existing
 * columns named «На проверке» and «Готово»; closed without merge changes
 * nothing. A renamed or missing column leaves the rule as "do not change".
 */
export function defaultAutoTransitions(
  statuses: readonly ProjectStatusOption[],
): {
  openedStatusId: string | null;
  reopenedStatusId: string | null;
  mergedStatusId: string | null;
  closedStatusId: string | null;
} {
  return {
    openedStatusId: statusIdByName(statuses, OPENED_DEFAULT_NAME),
    reopenedStatusId: statusIdByName(statuses, OPENED_DEFAULT_NAME),
    mergedStatusId: statusIdByName(statuses, MERGED_DEFAULT_NAME),
    closedStatusId: null,
  };
}

/** Resolves omitted fields to defaults on creation and validates explicit ids. */
export function resolveCreateAutoTransitions(
  statuses: readonly ProjectStatusOption[],
  input: GithubAutoTransitionsUpdate | undefined,
): {
  openedStatusId: string | null;
  reopenedStatusId: string | null;
  mergedStatusId: string | null;
  closedStatusId: string | null;
} {
  const defaults = defaultAutoTransitions(statuses);
  const known = new Set(statuses.map((status) => status.id));
  const pick = (
    value: string | null | undefined,
    fallback: string | null,
  ): string | null => {
    if (value === undefined) return fallback;
    if (value !== null && !known.has(value)) {
      throw new BadRequestException('Status is not a status of this project');
    }
    return value;
  };
  return {
    openedStatusId: pick(input?.openedStatusId, defaults.openedStatusId),
    reopenedStatusId: pick(input?.reopenedStatusId, defaults.reopenedStatusId),
    mergedStatusId: pick(input?.mergedStatusId, defaults.mergedStatusId),
    closedStatusId: pick(input?.closedStatusId, defaults.closedStatusId),
  };
}

/**
 * Project GitHub connection (KAN-139, ADR-0027): settings, installation
 * repositories, connect/update/disconnect. Only a Project Admin; a Developer
 * gets 403, a non-member 404. Repository data comes from GitHub checked with
 * the current user's token, never from the request body alone.
 */
@Injectable()
export class GithubConnectionsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(GithubApiClient)
    private readonly github: Pick<
      GithubApiClient,
      'fetchInstallationRepositories' | 'fetchUserInstallations'
    >,
    @Inject(GithubUserTokensService)
    private readonly tokens: Pick<GithubUserTokensService, 'withValidToken'>,
    @Inject(GithubIntegrationConfig)
    private readonly integration: Pick<
      GithubIntegrationConfig,
      'isConfigured' | 'installUrl'
    >,
    @Inject(ProjectRoomsService)
    private readonly projectRooms: Pick<
      ProjectRoomsService,
      'emitGithubPullRequestsUpdated'
    >,
  ) {}

  async findSettings(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<GithubSettings> {
    await requireProjectAdmin(this.db, userId, workspaceId, projectId);
    const [user] = await this.db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const [account] = await this.db
      .select({
        login: userGithubAccounts.login,
        accessTokenEncrypted: userGithubAccounts.accessTokenEncrypted,
        refreshTokenEncrypted: userGithubAccounts.refreshTokenEncrypted,
        refreshTokenExpiresAt: userGithubAccounts.refreshTokenExpiresAt,
      })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, userId))
      .limit(1);
    const githubLinked = account !== undefined;
    const githubLogin =
      account &&
      account.accessTokenEncrypted !== null &&
      account.refreshTokenEncrypted !== null &&
      account.refreshTokenExpiresAt !== null &&
      account.refreshTokenExpiresAt.getTime() > Date.now()
        ? account.login
        : null;
    const [connection] = await this.db
      .select(CONNECTION_COLUMNS)
      .from(githubConnections)
      .where(eq(githubConnections.projectId, projectId))
      .limit(1);
    return {
      configured: this.integration.isConfigured(),
      installUrl: this.integration.installUrl(),
      viewer: {
        githubLogin,
        githubLinked,
        hasPassword: user?.passwordHash != null,
      },
      connection: connection ? toConnection(connection) : null,
    };
  }

  async listInstallations(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<GithubInstallation[]> {
    await requireProjectAdmin(this.db, userId, workspaceId, projectId);
    requireConfigured(this.integration);
    let installations: GithubInstallation[] | null;
    try {
      installations = await this.tokens.withValidToken(userId, (token) =>
        this.github.fetchUserInstallations(token),
      );
    } catch (error) {
      if (error instanceof GithubOAuthError) throw githubUnavailable();
      throw error;
    }
    if (installations === null) throw githubAuthorizationRequired();
    return installations;
  }

  async listInstallationRepositories(
    userId: string,
    workspaceId: string,
    projectId: string,
    installationId: string,
  ): Promise<GithubRepository[]> {
    await requireProjectAdmin(this.db, userId, workspaceId, projectId);
    requireConfigured(this.integration);
    const repositories = await this.listRepositories(userId, installationId);
    return repositories.map(
      ({ id, fullName, isPrivate, defaultBranch, htmlUrl }) => ({
        id,
        fullName,
        isPrivate,
        defaultBranch,
        htmlUrl,
      }),
    );
  }

  async createConnection(
    userId: string,
    workspaceId: string,
    projectId: string,
    body: CreateGithubConnectionRequest,
  ): Promise<GithubConnection> {
    await requireProjectAdmin(this.db, userId, workspaceId, projectId);
    requireConfigured(this.integration);
    const repositories = await this.listRepositories(
      userId,
      body.installationId,
    );
    const repository = repositories.find(
      (candidate) => candidate.id === body.repositoryId,
    );
    if (!repository) throw githubRepositoryNotFound();

    try {
      return await this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        await requireProjectAdmin(tx, userId, workspaceId, projectId);
        await lockProject(tx, projectId);
        await requireProjectChannel(tx, projectId, body.channelId);
        const statuses = await loadProjectStatuses(tx, projectId);
        const transitions = resolveCreateAutoTransitions(
          statuses,
          body.autoTransitions,
        );
        const [created] = await tx
          .insert(githubConnections)
          .values({
            projectId,
            installationId: body.installationId,
            repositoryId: repository.id,
            repositoryFullName: repository.fullName,
            repositoryPrivate: repository.isPrivate,
            repositoryDefaultBranch: repository.defaultBranch,
            repositoryHtmlUrl: repository.htmlUrl,
            repositoryMetadataUpdatedAt: repository.updatedAt ?? null,
            repositoryVisibilityUpdatedAt: repository.updatedAt ?? null,
            channelId: body.channelId,
            ...transitions,
            createdBy: userId,
          })
          .returning(CONNECTION_COLUMNS);
        return toConnection(created);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'github_connections_project_id_unique')) {
        throw githubAlreadyConnected();
      }
      if (isUniqueViolation(error, 'github_connections_repository_id_unique')) {
        throw githubRepositoryTaken();
      }
      throw error;
    }
  }

  async updateConnection(
    userId: string,
    workspaceId: string,
    projectId: string,
    body: UpdateGithubConnectionRequest,
  ): Promise<GithubConnection> {
    await requireProjectAdmin(this.db, userId, workspaceId, projectId);
    return this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      await requireProjectAdmin(tx, userId, workspaceId, projectId);
      await lockProject(tx, projectId);
      const [connection] = await tx
        .select(CONNECTION_COLUMNS)
        .from(githubConnections)
        .where(eq(githubConnections.projectId, projectId))
        .limit(1)
        .for('update');
      if (!connection) throw githubNotConnected();
      if (
        connection.id !== body.expectedConnectionId ||
        connection.version !== body.expectedVersion
      ) {
        throw githubConnectionConflict();
      }
      const changes: Partial<typeof githubConnections.$inferInsert> = {
        version: connection.version + 1,
        updatedAt: new Date(),
      };
      if (body.channelId !== undefined) {
        await requireProjectChannel(tx, projectId, body.channelId);
        changes.channelId = body.channelId;
      }
      if (body.autoTransitions !== undefined) {
        const statuses = await loadProjectStatuses(tx, projectId);
        const known = new Set(statuses.map((status) => status.id));
        const transitions = body.autoTransitions;
        const next = {
          openedStatusId: connection.openedStatusId,
          reopenedStatusId: connection.reopenedStatusId,
          mergedStatusId: connection.mergedStatusId,
          closedStatusId: connection.closedStatusId,
        };
        for (const key of [
          'openedStatusId',
          'reopenedStatusId',
          'mergedStatusId',
          'closedStatusId',
        ] as const) {
          const value = transitions[key];
          if (value === undefined) continue;
          if (value !== null && !known.has(value)) {
            throw new BadRequestException(
              'Status is not a status of this project',
            );
          }
          next[key] = value;
        }
        changes.openedStatusId = next.openedStatusId;
        changes.reopenedStatusId = next.reopenedStatusId;
        changes.mergedStatusId = next.mergedStatusId;
        changes.closedStatusId = next.closedStatusId;
      }
      const [updated] = await tx
        .update(githubConnections)
        .set(changes)
        .where(
          and(
            eq(githubConnections.projectId, projectId),
            eq(githubConnections.id, connection.id),
            eq(githubConnections.version, connection.version),
          ),
        )
        .returning(CONNECTION_COLUMNS);
      if (!updated) throw githubConnectionConflict();
      return toConnection(updated);
    });
  }

  async removeConnection(
    userId: string,
    workspaceId: string,
    projectId: string,
    query: RemoveGithubConnectionQuery,
  ): Promise<void> {
    const taskIds = await this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      await requireProjectAdmin(tx, userId, workspaceId, projectId);
      await lockProject(tx, projectId);
      const [connection] = await tx
        .select({
          id: githubConnections.id,
          version: githubConnections.version,
        })
        .from(githubConnections)
        .where(eq(githubConnections.projectId, projectId))
        .limit(1)
        .for('update');
      if (!connection) throw githubNotConnected();
      if (
        connection.id !== query.expectedConnectionId ||
        connection.version !== query.expectedVersion
      ) {
        throw githubConnectionConflict();
      }
      const linked = await tx
        .selectDistinct({ taskId: taskPullRequests.taskId })
        .from(githubConnections)
        .innerJoin(
          githubPullRequests,
          eq(githubPullRequests.connectionId, githubConnections.id),
        )
        .innerJoin(
          taskPullRequests,
          eq(taskPullRequests.pullRequestId, githubPullRequests.id),
        )
        .innerJoin(tasks, eq(tasks.id, taskPullRequests.taskId))
        .where(
          and(
            eq(githubConnections.id, connection.id),
            isNull(taskPullRequests.dismissedAt),
            isNull(tasks.archivedAt),
          ),
        );
      const [deleted] = await tx
        .delete(githubConnections)
        .where(
          and(
            eq(githubConnections.projectId, projectId),
            eq(githubConnections.id, connection.id),
            eq(githubConnections.version, connection.version),
          ),
        )
        .returning({ id: githubConnections.id });
      if (!deleted) throw githubConnectionConflict();
      return linked.map((row) => row.taskId);
    });
    if (taskIds.length > 0) {
      this.projectRooms.emitGithubPullRequestsUpdated(projectId, taskIds);
    }
  }

  private async listRepositories(
    userId: string,
    installationId: string,
  ): Promise<GithubRepositoryDetails[]> {
    let repositories: GithubRepositoryDetails[] | null;
    try {
      repositories = await this.tokens.withValidToken(userId, (token) =>
        this.github.fetchInstallationRepositories(token, installationId),
      );
    } catch (error) {
      if (error instanceof GithubOAuthError) {
        if (error.status === 404) throw githubInstallationNotFound();
        // GitHub answers 403 for an installation the user's account cannot
        // access; rate limits keep the same status and become 503 below.
        if (error.status === 403 && !error.rateLimited) {
          throw githubInstallationAccessDenied();
        }
        throw githubUnavailable();
      }
      throw error;
    }
    if (repositories === null) throw githubAuthorizationRequired();
    return repositories;
  }
}

async function requireProjectAdmin(
  db: Database | Transaction,
  userId: string,
  workspaceId: string,
  projectId: string,
): Promise<void> {
  const access = await findProjectMemberAccess(
    db,
    userId,
    workspaceId,
    projectId,
  );
  if (access.projectRole !== 'project_admin') {
    throw new ForbiddenException(
      'Only a Project Admin may manage GitHub integration',
    );
  }
}

function requireConfigured(
  integration: Pick<GithubIntegrationConfig, 'isConfigured'>,
): void {
  if (!integration.isConfigured()) throw githubNotConfigured();
}

async function lockProject(tx: Transaction, projectId: string): Promise<void> {
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .for('update');
  if (!project) throw new NotFoundException('Project not found');
}

async function requireProjectChannel(
  tx: Transaction,
  projectId: string,
  channelId: string,
): Promise<void> {
  const [channel] = await tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(
      and(
        eq(conversations.id, channelId),
        eq(conversations.projectId, projectId),
        eq(conversations.kind, 'channel'),
      ),
    )
    .limit(1);
  if (!channel) {
    throw new BadRequestException('Channel is not a channel of this project');
  }
}

async function loadProjectStatuses(
  tx: Transaction,
  projectId: string,
): Promise<ProjectStatusOption[]> {
  return tx
    .select({ id: taskStatuses.id, name: taskStatuses.name })
    .from(taskStatuses)
    .where(eq(taskStatuses.projectId, projectId));
}

function toConnection(row: ConnectionRecord): GithubConnection {
  return {
    id: row.id,
    version: row.version,
    repository: {
      id: row.repositoryId,
      fullName: row.repositoryFullName,
      isPrivate: row.repositoryPrivate,
      defaultBranch: row.repositoryDefaultBranch,
      htmlUrl: row.repositoryHtmlUrl,
    },
    channelId: row.channelId,
    autoTransitions: {
      openedStatusId: row.openedStatusId,
      reopenedStatusId: row.reopenedStatusId,
      mergedStatusId: row.mergedStatusId,
      closedStatusId: row.closedStatusId,
    },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
