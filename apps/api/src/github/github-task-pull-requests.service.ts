import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { GithubOAuthError } from '../auth/github.client.js';
import type { Database, Transaction } from '../database/database.js';
import { isUniqueViolation } from '../database/constraint-violation.js';
import { findProjectMemberAccess } from '../projects/project-access.js';
import { projects } from '../projects/projects.table.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import { tasks } from '../tasks/tasks.table.js';
import { lockMembership } from '../workspaces/workspace-locks.js';
import {
  GithubApiClient,
  type GithubPullRequestSnapshot,
} from './github-api.client.js';
import { GithubAppClient, GithubAppError } from './github-app.client.js';
import {
  githubAuthorizationRequired,
  githubNotConfigured,
  githubNotConnected,
  githubPullRequestAlreadyLinked,
  githubPullRequestNotFound,
  githubPullRequestUrlInvalid,
  githubRepositoryAccessDenied,
  githubUnavailable,
} from './github-errors.js';
import { GithubIntegrationConfig } from './github-integration.config.js';
import {
  CONNECTION_REPOSITORY_COLUMNS,
  PR_COLUMNS,
  repositoryFromConnection,
  toGithubPullRequest,
  upsertPullRequest,
  type GithubPullRequestRow,
  type GithubRepositorySource,
} from './github-pull-requests.store.js';
import { GithubRepositoryAccessService } from './github-repository-access.service.js';
import type {
  GithubPullRequest,
  GithubPullRequestAccess,
  GithubTaskPullRequests,
} from './github.schema.js';
import {
  githubConnections,
  githubPullRequests,
  taskPullRequests,
} from './github.table.js';

const CONNECTION_COLUMNS = {
  id: githubConnections.id,
  installationId: githubConnections.installationId,
  ...CONNECTION_REPOSITORY_COLUMNS,
};

interface ConnectionRecord extends GithubRepositorySource {
  id: string;
  installationId: string;
}

export interface ParsedPullRequestUrl {
  owner: string;
  repo: string;
  number: number;
}

/** Parses a canonical GitHub pull request URL; `null` for anything else. */
export function parsePullRequestUrl(
  value: string,
): ParsedPullRequestUrl | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'github.com') return null;
  const match =
    /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)\/?$/.exec(
      url.pathname,
    );
  if (!match) return null;
  const number = Number(match[3]);
  if (!Number.isSafeInteger(number) || number > 2_147_483_647) return null;
  return { owner: match[1], repo: match[2], number };
}

function taskNotFound(): NotFoundException {
  return new NotFoundException('Task not found');
}

function taskArchived(): ConflictException {
  return new ConflictException('Task is archived', {
    errorCode: 'task_archived',
  });
}

function linkNotFound(): NotFoundException {
  return new NotFoundException('Pull request is not linked to this task');
}

async function requireTask(
  db: Database | Transaction,
  userId: string,
  workspaceId: string,
  projectId: string,
  taskId: string,
  allowArchived = false,
): Promise<void> {
  await findProjectMemberAccess(db, userId, workspaceId, projectId);
  const [task] = await db
    .select({ id: tasks.id, archivedAt: tasks.archivedAt })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.id, taskId)))
    .limit(1);
  if (!task) throw taskNotFound();
  if (!allowArchived && task.archivedAt !== null) throw taskArchived();
}

async function lockProject(tx: Transaction, projectId: string): Promise<void> {
  const [project] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, projectId))
    .for('update');
  if (!project) throw new NotFoundException('Project not found');
}

/**
 * The GitHub access check runs before the transaction and before the project
 * lock. If the connection was replaced or made private while the transaction
 * waited, the old check does not cover the current private repository; ask the
 * client to retry so the next request performs the actual GitHub check.
 */
function ensureAccessStillApplies(
  currentConnection: ConnectionRecord | undefined,
  checkedConnection: ConnectionRecord,
): ConnectionRecord {
  if (
    !currentConnection ||
    currentConnection.id !== checkedConnection.id ||
    currentConnection.repositoryId !== checkedConnection.repositoryId
  ) {
    throw githubNotConnected();
  }
  if (
    currentConnection.repositoryPrivate !== checkedConnection.repositoryPrivate
  ) {
    throw githubUnavailable();
  }
  return currentConnection;
}

/**
 * Task ↔ pull request API (KAN-140, ADR-0027): list, manual link and unlink.
 * Manual actions are available to Project Admin and Developer, require the
 * task to be active and, for a private repository, the current user's GitHub
 * access to the connected repository. All mutations lock workspace membership
 * → project access → project row, like task mutations.
 */
@Injectable()
export class GithubTaskPullRequestsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    @Inject(GithubApiClient)
    private readonly github: Pick<GithubApiClient, 'fetchPullRequest'>,
    @Inject(GithubAppClient)
    private readonly appClient: Pick<
      GithubAppClient,
      'createInstallationToken'
    >,
    @Inject(GithubRepositoryAccessService)
    private readonly access: Pick<GithubRepositoryAccessService, 'check'>,
    @Inject(GithubIntegrationConfig)
    private readonly integration: Pick<GithubIntegrationConfig, 'isConfigured'>,
    @Inject(ProjectRoomsService)
    private readonly projectRooms: Pick<
      ProjectRoomsService,
      'emitGithubPullRequestsUpdated'
    >,
  ) {}

  async findForTask(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
  ): Promise<GithubTaskPullRequests> {
    await requireTask(this.db, userId, workspaceId, projectId, taskId, true);
    const connection = await this.findConnection(this.db, projectId);
    if (!connection) {
      return { access: 'not_connected', pullRequests: [] };
    }
    if (!this.integration.isConfigured()) throw githubNotConfigured();
    const access = await this.checkAccess(userId, connection);
    if (access !== 'granted') {
      return { access, pullRequests: [] };
    }
    const rows = await this.db
      .select(PR_COLUMNS)
      .from(taskPullRequests)
      .innerJoin(
        githubPullRequests,
        eq(taskPullRequests.pullRequestId, githubPullRequests.id),
      )
      .where(
        and(
          eq(taskPullRequests.taskId, taskId),
          isNull(taskPullRequests.dismissedAt),
          eq(githubPullRequests.connectionId, connection.id),
        ),
      )
      .orderBy(asc(githubPullRequests.createdAt), asc(githubPullRequests.id));
    const currentConnection = ensureAccessStillApplies(
      await this.findConnection(this.db, projectId),
      connection,
    );
    return {
      access: 'granted',
      pullRequests: rows.map((row) =>
        toGithubPullRequest(row, currentConnection),
      ),
    };
  }

  async link(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
    url: string,
  ): Promise<GithubPullRequest> {
    await requireTask(this.db, userId, workspaceId, projectId, taskId);
    const connection = await this.findConnection(this.db, projectId);
    if (!connection) throw githubNotConnected();
    if (!this.integration.isConfigured()) throw githubNotConfigured();
    const parsed = parsePullRequestUrl(url);
    if (!parsed) throw githubPullRequestUrlInvalid();
    // Check access before comparing the repository name: otherwise a member
    // without access to a private repository could guess its name from 400 vs
    // 403 answers.
    await this.requireAccess(userId, connection);
    const fullName = `${parsed.owner}/${parsed.repo}`;
    if (
      fullName.toLowerCase() !== connection.repositoryFullName.toLowerCase()
    ) {
      throw githubPullRequestUrlInvalid();
    }

    const [existing] = await this.db
      .select(PR_COLUMNS)
      .from(githubPullRequests)
      .where(
        and(
          eq(githubPullRequests.connectionId, connection.id),
          eq(githubPullRequests.number, parsed.number),
        ),
      )
      .limit(1);
    let snapshot: GithubPullRequestSnapshot | undefined;
    if (!existing) {
      snapshot = await this.fetchPullRequest(connection, parsed.number);
    }

    let pullRequest: GithubPullRequestRow;
    try {
      pullRequest = await this.db.transaction(async (tx) => {
        await lockMembership(tx, userId, workspaceId);
        await requireTask(tx, userId, workspaceId, projectId, taskId);
        await lockProject(tx, projectId);
        // The task may have been archived while this transaction waited for
        // the project lock; check again before linking.
        await requireTask(tx, userId, workspaceId, projectId, taskId);
        const currentConnection = ensureAccessStillApplies(
          await this.lockConnection(tx, projectId),
          connection,
        );
        const [inside] = await tx
          .select(PR_COLUMNS)
          .from(githubPullRequests)
          .where(
            and(
              eq(githubPullRequests.connectionId, currentConnection.id),
              eq(githubPullRequests.number, parsed.number),
            ),
          )
          .limit(1)
          .for('update');
        const row =
          inside ??
          (snapshot
            ? (await upsertPullRequest(tx, currentConnection.id, snapshot)).row
            : null);
        if (!row) throw githubPullRequestNotFound();
        const [link] = await tx
          .select({
            id: taskPullRequests.id,
            dismissedAt: taskPullRequests.dismissedAt,
          })
          .from(taskPullRequests)
          .where(
            and(
              eq(taskPullRequests.taskId, taskId),
              eq(taskPullRequests.pullRequestId, row.id),
            ),
          )
          .limit(1)
          .for('update');
        if (link && link.dismissedAt === null) {
          throw githubPullRequestAlreadyLinked();
        }
        if (link) {
          await tx
            .update(taskPullRequests)
            .set({ dismissedAt: null, source: 'manual' })
            .where(eq(taskPullRequests.id, link.id));
        } else {
          await tx.insert(taskPullRequests).values({
            taskId,
            pullRequestId: row.id,
            source: 'manual',
          });
        }
        return row;
      });
    } catch (error) {
      if (
        isUniqueViolation(error, 'task_pull_requests_task_pull_request_unique')
      ) {
        throw githubPullRequestAlreadyLinked();
      }
      throw error;
    }
    this.projectRooms.emitGithubPullRequestsUpdated(projectId, [taskId]);
    return toGithubPullRequest(pullRequest, connection);
  }

  async unlink(
    userId: string,
    workspaceId: string,
    projectId: string,
    taskId: string,
    pullRequestId: string,
  ): Promise<void> {
    await requireTask(this.db, userId, workspaceId, projectId, taskId);
    const connection = await this.findConnection(this.db, projectId);
    if (!connection) throw githubNotConnected();
    if (!this.integration.isConfigured()) throw githubNotConfigured();
    await this.requireAccess(userId, connection);

    await this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      await requireTask(tx, userId, workspaceId, projectId, taskId);
      await lockProject(tx, projectId);
      // The task may have been archived while this transaction waited for the
      // project lock; check again before unlinking.
      await requireTask(tx, userId, workspaceId, projectId, taskId);
      const currentConnection = ensureAccessStillApplies(
        await this.lockConnection(tx, projectId),
        connection,
      );
      const [link] = await tx
        .select({ id: taskPullRequests.id })
        .from(taskPullRequests)
        .innerJoin(
          githubPullRequests,
          eq(taskPullRequests.pullRequestId, githubPullRequests.id),
        )
        .where(
          and(
            eq(taskPullRequests.taskId, taskId),
            eq(taskPullRequests.pullRequestId, pullRequestId),
            isNull(taskPullRequests.dismissedAt),
            eq(githubPullRequests.connectionId, currentConnection.id),
          ),
        )
        .limit(1)
        .for('update', { of: taskPullRequests });
      if (!link) throw linkNotFound();
      await tx
        .update(taskPullRequests)
        .set({ dismissedAt: new Date() })
        .where(eq(taskPullRequests.id, link.id));
    });
    this.projectRooms.emitGithubPullRequestsUpdated(projectId, [taskId]);
  }

  private async findConnection(
    db: Database | Transaction,
    projectId: string,
  ): Promise<ConnectionRecord | undefined> {
    const [connection] = await db
      .select(CONNECTION_COLUMNS)
      .from(githubConnections)
      .where(eq(githubConnections.projectId, projectId))
      .limit(1);
    return connection;
  }

  private async lockConnection(
    tx: Transaction,
    projectId: string,
  ): Promise<ConnectionRecord | undefined> {
    const [connection] = await tx
      .select(CONNECTION_COLUMNS)
      .from(githubConnections)
      .where(eq(githubConnections.projectId, projectId))
      .limit(1)
      .for('update');
    return connection;
  }

  private async checkAccess(
    userId: string,
    connection: ConnectionRecord,
  ): Promise<GithubPullRequestAccess> {
    try {
      return await this.access.check(
        userId,
        repositoryFromConnection(connection),
      );
    } catch (error) {
      if (error instanceof GithubOAuthError) throw githubUnavailable();
      throw error;
    }
  }

  private async requireAccess(
    userId: string,
    connection: ConnectionRecord,
  ): Promise<void> {
    const access = await this.checkAccess(userId, connection);
    if (access === 'github_not_linked') throw githubAuthorizationRequired();
    if (access === 'repository_access_denied') {
      throw githubRepositoryAccessDenied();
    }
  }

  private async fetchPullRequest(
    connection: ConnectionRecord,
    number: number,
  ): Promise<GithubPullRequestSnapshot> {
    let token: string;
    try {
      token = (
        await this.appClient.createInstallationToken(
          connection.installationId,
          [connection.repositoryId],
        )
      ).token;
    } catch (error) {
      if (error instanceof GithubAppError) throw githubUnavailable();
      throw error;
    }
    try {
      return await this.github.fetchPullRequest(
        token,
        connection.repositoryFullName,
        number,
        connection.repositoryId,
      );
    } catch (error) {
      if (error instanceof GithubOAuthError) {
        if (error.status === 404) throw githubPullRequestNotFound();
        throw githubUnavailable();
      }
      throw error;
    }
  }
}
