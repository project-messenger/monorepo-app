import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { DrizzleQueryError } from 'drizzle-orm';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Message, TaskCard } from '@app/shared';
import {
  GithubApiClient,
  type GithubPullRequestSnapshot,
} from './github-api.client.js';
import { GithubAppClient, GithubAppError } from './github-app.client.js';
import { GithubOAuthError } from './github-http.js';
import { userGithubAccounts } from '../auth/user-github-accounts.table.js';
import type { Env } from '../config/env.schema.js';
import { describeDatabaseError } from '../database/database-error.js';
import type { Database, Transaction } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import { projects } from '../projects/projects.table.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import {
  findTaskCardRow,
  findTaskRow,
  toTaskCard,
} from '../tasks/task-rows.js';
import { POSITION_STEP } from '../tasks/task-statuses.js';
import { taskHistory, tasks, taskStatuses } from '../tasks/tasks.table.js';
import { githubNotConfigured, githubUnavailable } from './github-errors.js';
import {
  activeLinkedTaskIds,
  checksColumns,
  CONNECTION_REPOSITORY_COLUMNS,
  needsCurrentStateResolution,
  PR_COLUMNS,
  recomputeChecksSummary,
  upsertPullRequest,
  type GithubPullRequestRow,
  type GithubRepositorySource,
} from './github-pull-requests.store.js';
import {
  type IntegrationMessageResult,
  type NotificationChange,
  type ThreadStateChange,
} from '../conversations/messages.service.js';
import { GithubNotificationsService } from './github-notifications.service.js';
import { verifyGithubWebhookSignature } from './github-webhook-signature.js';
import {
  githubChecks,
  githubConnections,
  githubPullRequests,
  githubWebhookDeliveries,
  taskPullRequests,
} from './github.table.js';

type CheckState = 'pending' | 'success' | 'failure' | 'neutral';
type CheckKind = 'check_suite' | 'status';

const SUPPORTED_EVENTS = new Set([
  'pull_request',
  'check_suite',
  'status',
  'repository',
  'github_app_authorization',
]);

const CLEARED_TOKENS = {
  accessTokenEncrypted: null,
  refreshTokenEncrypted: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
  tokenUpdatedAt: null,
} as const;
const MAX_ACTION_LENGTH = 100;
/** Transaction attempts when a GitHub check raced with a concurrent write. */
const PRECONDITION_RETRIES = 3;

class PullRequestPreconditionChanged extends Error {
  constructor() {
    super('Pull request preconditions changed');
    this.name = 'PullRequestPreconditionChanged';
  }
}

async function withPreconditionRetry<T>(
  run: () => Promise<T>,
  attempts = PRECONDITION_RETRIES,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      if (
        !(error instanceof PullRequestPreconditionChanged) ||
        attempt >= attempts
      ) {
        throw error;
      }
    }
  }
}

const CONNECTION_COLUMNS = {
  id: githubConnections.id,
  projectId: githubConnections.projectId,
  installationId: githubConnections.installationId,
  channelId: githubConnections.channelId,
  ...CONNECTION_REPOSITORY_COLUMNS,
  repositoryMetadataUpdatedAt: githubConnections.repositoryMetadataUpdatedAt,
  repositoryVisibilityUpdatedAt:
    githubConnections.repositoryVisibilityUpdatedAt,
  createdAt: githubConnections.createdAt,
  openedStatusId: githubConnections.openedStatusId,
  reopenedStatusId: githubConnections.reopenedStatusId,
  mergedStatusId: githubConnections.mergedStatusId,
  closedStatusId: githubConnections.closedStatusId,
};

type ConnectionRecord = GithubRepositorySource & {
  id: string;
  projectId: string;
  installationId: string;
  repositoryMetadataUpdatedAt: Date | null;
  repositoryVisibilityUpdatedAt: Date | null;
  createdAt: Date;
  channelId: string;
  openedStatusId: string | null;
  reopenedStatusId: string | null;
  mergedStatusId: string | null;
  closedStatusId: string | null;
};

type ProjectRecord = { id: string; key: string };

interface PullRequestPreflight {
  connection: ConnectionRecord | null;
  existing: {
    id: string;
    state: GithubPullRequestRow['state'];
    updatedAt: Date;
  } | null;
  currentState: GithubPullRequestRow['state'] | null;
}

function sameNullableTime(a: Date | null, b: Date | null): boolean {
  return a === b || a?.getTime() === b?.getTime();
}

function sameConnection(a: ConnectionRecord, b: ConnectionRecord): boolean {
  return (
    a.id === b.id &&
    a.projectId === b.projectId &&
    a.installationId === b.installationId &&
    a.repositoryId === b.repositoryId &&
    a.repositoryFullName === b.repositoryFullName &&
    a.repositoryPrivate === b.repositoryPrivate &&
    a.repositoryDefaultBranch === b.repositoryDefaultBranch &&
    a.repositoryHtmlUrl === b.repositoryHtmlUrl &&
    sameNullableTime(
      a.repositoryMetadataUpdatedAt,
      b.repositoryMetadataUpdatedAt,
    ) &&
    sameNullableTime(
      a.repositoryVisibilityUpdatedAt,
      b.repositoryVisibilityUpdatedAt,
    ) &&
    a.createdAt.getTime() === b.createdAt.getTime() &&
    a.channelId === b.channelId &&
    a.openedStatusId === b.openedStatusId &&
    a.reopenedStatusId === b.reopenedStatusId &&
    a.mergedStatusId === b.mergedStatusId &&
    a.closedStatusId === b.closedStatusId
  );
}

interface WebhookEffects {
  taskUpdates: Array<{ projectId: string; task: TaskCard }>;
  pullRequestUpdates: Array<{ projectId: string; taskIds: string[] }>;
  messages: Message[];
  notificationChanges: NotificationChange[];
  threadStateChanges: ThreadStateChange[];
}

function emptyEffects(): WebhookEffects {
  return {
    taskUpdates: [],
    pullRequestUpdates: [],
    messages: [],
    notificationChanges: [],
    threadStateChanges: [],
  };
}

function addIntegrationResults(
  effects: WebhookEffects,
  results: readonly IntegrationMessageResult[],
): void {
  for (const result of results) {
    effects.messages.push(result.message);
    effects.notificationChanges.push(...result.notificationChanges);
    effects.threadStateChanges.push(...result.threadStateChanges);
  }
}

function addPullRequestUpdate(
  effects: WebhookEffects,
  projectId: string,
  taskIds: readonly string[],
): void {
  if (taskIds.length === 0) return;
  const existing = effects.pullRequestUpdates.find(
    (update) => update.projectId === projectId,
  );
  if (existing) {
    existing.taskIds = [...new Set([...existing.taskIds, ...taskIds])];
  } else {
    effects.pullRequestUpdates.push({
      projectId,
      taskIds: [...new Set(taskIds)],
    });
  }
}

function invalidPayload(): BadRequestException {
  return new BadRequestException('Invalid GitHub webhook payload');
}

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseNumericId(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  }
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value)
    ? value
    : undefined;
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    return null;
  }
  return new Date(value);
}

function parseRepositoryId(payload: JsonObject): string {
  const repository = isJsonObject(payload.repository)
    ? payload.repository
    : null;
  const id = repository ? parseNumericId(repository.id) : undefined;
  if (!id) throw invalidPayload();
  return id;
}

function parseSnapshot(value: unknown): GithubPullRequestSnapshot {
  if (!isJsonObject(value)) throw invalidPayload();
  const number = value.number;
  const title = typeof value.title === 'string' ? value.title : null;
  const body =
    value.body === null || value.body === undefined
      ? ''
      : typeof value.body === 'string'
        ? value.body
        : null;
  const htmlUrl = typeof value.html_url === 'string' ? value.html_url : null;
  const state =
    value.state === 'open' || value.state === 'closed' ? value.state : null;
  const head = isJsonObject(value.head) ? value.head : null;
  const headSha =
    head && typeof head.sha === 'string' && head.sha.length > 0
      ? head.sha
      : null;
  const user = isJsonObject(value.user) ? value.user : null;
  const authorLogin =
    user && typeof user.login === 'string' && user.login.trim().length > 0
      ? user.login.trim()
      : null;
  const avatarUrl =
    user &&
    typeof user.avatar_url === 'string' &&
    /^https?:\/\//.test(user.avatar_url)
      ? user.avatar_url
      : null;
  const createdAt = parseDate(value.created_at);
  const updatedAt = parseDate(value.updated_at);
  const mergedAt = parseDate(value.merged_at);
  const closedAt = parseDate(value.closed_at);
  if (
    typeof number !== 'number' ||
    !Number.isInteger(number) ||
    number <= 0 ||
    !title ||
    body === null ||
    !htmlUrl ||
    !state ||
    !headSha ||
    !authorLogin ||
    !createdAt ||
    !updatedAt
  ) {
    throw invalidPayload();
  }
  return {
    number,
    title,
    body,
    htmlUrl,
    authorLogin,
    authorAvatarUrl: avatarUrl,
    state,
    isDraft: value.draft === true,
    headSha,
    createdAt,
    updatedAt,
    merged: value.merged === true || mergedAt !== null,
    mergedAt,
    closedAt,
  };
}

interface RepositoryMetadata {
  fullName: string;
  isPrivate: boolean;
  defaultBranch: string;
  htmlUrl: string;
  /** GitHub `repository.updated_at`: orders repository metadata events. */
  updatedAt: Date;
}

/**
 * Some legacy/minimal test payloads carry only the repository id; a real
 * GitHub webhook always includes the full repository object. When metadata is
 * present, parse it strictly and sync it before making privacy-dependent
 * notification decisions.
 */
function parseOptionalRepositoryMetadata(
  repository: unknown,
): RepositoryMetadata | null {
  if (!isJsonObject(repository)) return null;
  const hasMetadata =
    repository.full_name !== undefined ||
    repository.private !== undefined ||
    repository.default_branch !== undefined ||
    repository.html_url !== undefined;
  return hasMetadata ? parseRepositoryMetadata(repository) : null;
}

function parseRepositoryMetadata(repository: JsonObject): RepositoryMetadata {
  const fullName =
    typeof repository.full_name === 'string' ? repository.full_name.trim() : '';
  const defaultBranch =
    typeof repository.default_branch === 'string'
      ? repository.default_branch.trim()
      : '';
  const htmlUrl =
    typeof repository.html_url === 'string' ? repository.html_url : '';
  const updatedAt = parseDate(repository.updated_at);
  if (
    !fullName ||
    typeof repository.private !== 'boolean' ||
    !defaultBranch ||
    !htmlUrl.startsWith('https://github.com/') ||
    !updatedAt
  ) {
    throw invalidPayload();
  }
  return {
    fullName,
    isPrivate: repository.private,
    defaultBranch,
    htmlUrl,
    updatedAt,
  };
}

/**
 * Task numbers mentioned as `<PROJECT_KEY>-<number>` in PR text (ADR-0027),
 * with token boundaries and case-insensitive project key. Exported for tests.
 */
export function extractTaskNumbers(projectKey: string, text: string): number[] {
  const escaped = projectKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(
    `(?<![A-Za-z0-9])${escaped}-([1-9][0-9]{0,8})(?![A-Za-z0-9])`,
    'gi',
  );
  const numbers = new Set<number>();
  for (const match of text.matchAll(regex)) {
    const number = Number(match[1]);
    if (Number.isSafeInteger(number) && number > 0 && number <= 2_147_483_647) {
      numbers.add(number);
    }
  }
  return [...numbers];
}

function isNewTransition(
  processedAt: Date | null,
  processedDeliveryId: string | null,
  eventAt: Date,
  deliveryId: string,
): boolean {
  if (processedAt === null) return true;
  const timeDiff = eventAt.getTime() - processedAt.getTime();
  if (timeDiff !== 0) return timeDiff > 0;
  // GitHub timestamps have second precision; distinct transitions may share
  // updated_at, so an equal timestamp is still new for another delivery.
  return processedDeliveryId !== deliveryId;
}

function canApplyOpenedStatus(pullRequest: GithubPullRequestRow): boolean {
  // An initial `opened` snapshot must not overwrite a later transition that
  // was already processed (close, reopen or merge), even when the stored row
  // is open again after a newer edit snapshot.
  return (
    pullRequest.state === 'open' &&
    pullRequest.mergeProcessedAt === null &&
    pullRequest.closedProcessedAt === null &&
    pullRequest.reopenedProcessedAt === null
  );
}

function checkStateFromSuite(status: unknown, conclusion: unknown): CheckState {
  if (status !== 'completed') return 'pending';
  if (
    conclusion === 'failure' ||
    conclusion === 'timed_out' ||
    conclusion === 'cancelled' ||
    conclusion === 'action_required' ||
    conclusion === 'startup_failure'
  ) {
    return 'failure';
  }
  if (conclusion === 'success') return 'success';
  return 'neutral';
}

function checkStateFromStatus(state: unknown): CheckState {
  if (state === 'pending') return 'pending';
  if (state === 'success') return 'success';
  if (state === 'failure' || state === 'error') return 'failure';
  throw invalidPayload();
}

/**
 * GitHub App webhooks (KAN-140, ADR-0027): verifies the HMAC-SHA256 signature
 * on the raw body, records the delivery id in the same transaction as its
 * effects so redelivery is a no-op, upserts PRs and checks, links tasks by PR
 * text, applies automatic status transitions and emits post-commit events.
 * The webhook body is never logged.
 */
@Injectable()
export class GithubWebhooksService {
  private readonly logger = new Logger(GithubWebhooksService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly config: ConfigService<Env, true>,
    private readonly projectRooms: ProjectRoomsService,
    @Inject(GithubNotificationsService)
    private readonly notifications: Pick<
      GithubNotificationsService,
      | 'notifyOpened'
      | 'notifyMerged'
      | 'notifyEvent'
      | 'notifyFinalChecksIfNeeded'
    >,
    @Inject(RealtimeRooms) private readonly realtimeRooms: RealtimeRooms,
    @Inject(GithubApiClient)
    private readonly githubApi: Pick<GithubApiClient, 'fetchPullRequest'>,
    @Inject(GithubAppClient)
    private readonly appClient: Pick<
      GithubAppClient,
      'createInstallationToken'
    >,
  ) {}

  async handle(input: {
    signature?: string;
    deliveryId?: string;
    event?: string;
    rawBody?: Buffer;
  }): Promise<void> {
    const secret = this.config.get('GITHUB_WEBHOOK_SECRET', { infer: true });
    if (!secret) throw githubNotConfigured();
    if (!input.rawBody) {
      throw new UnauthorizedException('Invalid GitHub webhook signature');
    }
    if (!verifyGithubWebhookSignature(secret, input.rawBody, input.signature)) {
      throw new UnauthorizedException('Invalid GitHub webhook signature');
    }
    const deliveryId = input.deliveryId?.trim();
    const event = input.event?.trim();
    if (!deliveryId || deliveryId.length > 255) {
      throw new BadRequestException('Missing GitHub delivery id');
    }
    if (!event || event.length > 100) {
      throw new BadRequestException('Missing GitHub event');
    }
    let payload: unknown;
    try {
      payload = JSON.parse(input.rawBody.toString('utf8'));
    } catch {
      throw invalidPayload();
    }
    if (!isJsonObject(payload)) throw invalidPayload();
    if (event === 'ping' || !SUPPORTED_EVENTS.has(event)) return;

    let effects: WebhookEffects | null;
    try {
      effects = await withPreconditionRetry(() =>
        withDeadlockRetry(() =>
          this.db.transaction((tx) =>
            this.process(tx, deliveryId, event, payload),
          ),
        ),
      );
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (error instanceof DrizzleQueryError) {
        this.logger.error(
          `GitHub webhook processing failed: ${describeDatabaseError(error)}`,
        );
      } else {
        this.logger.error(
          `GitHub webhook processing failed: ${error instanceof Error ? error.name : 'unknown error'}`,
        );
      }
      throw new ServiceUnavailableException('GitHub webhook processing failed');
    }
    if (!effects) return;
    for (const update of effects.taskUpdates) {
      this.projectRooms.emitTaskUpdated(update.projectId, update.task);
    }
    for (const update of effects.pullRequestUpdates) {
      this.projectRooms.emitGithubPullRequestsUpdated(
        update.projectId,
        update.taskIds,
      );
    }
    for (const message of effects.messages) {
      this.realtimeRooms.emitNewMessage(message.conversationId, message);
    }
    for (const change of effects.notificationChanges) {
      this.realtimeRooms.emitNotificationChanged(change.userId, change.change);
    }
    for (const state of effects.threadStateChanges) {
      this.realtimeRooms.emitThreadStateUpdated(state.userId, state.payload);
    }
  }

  private async process(
    tx: Transaction,
    deliveryId: string,
    event: string,
    payload: JsonObject,
  ): Promise<WebhookEffects | null> {
    const action =
      typeof payload.action === 'string'
        ? payload.action.slice(0, MAX_ACTION_LENGTH)
        : null;
    let repositoryId: string | null = null;
    try {
      const repository = isJsonObject(payload.repository)
        ? payload.repository
        : null;
      repositoryId = repository
        ? (parseNumericId(repository.id) ?? null)
        : null;
    } catch {
      repositoryId = null;
    }
    const [delivery] = await tx
      .insert(githubWebhookDeliveries)
      .values({
        deliveryId,
        event,
        action,
        repositoryId,
      })
      .onConflictDoNothing()
      .returning({ deliveryId: githubWebhookDeliveries.deliveryId });
    if (!delivery) return null;
    if (event === 'pull_request') {
      return this.processPullRequest(tx, payload, deliveryId);
    }
    if (event === 'check_suite') {
      return this.processCheckSuite(tx, payload);
    }
    if (event === 'status') {
      return this.processStatus(tx, payload);
    }
    if (event === 'repository') {
      return this.processRepository(tx, payload);
    }
    if (event === 'github_app_authorization') {
      return this.processAppAuthorization(tx, payload);
    }
    return emptyEffects();
  }

  private async processPullRequest(
    tx: Transaction,
    payload: JsonObject,
    deliveryId: string,
  ): Promise<WebhookEffects> {
    const action = typeof payload.action === 'string' ? payload.action : null;
    if (!action) throw invalidPayload();
    const repositoryId = parseRepositoryId(payload);
    const snapshot = parseSnapshot(payload.pull_request);
    const metadata = parseOptionalRepositoryMetadata(payload.repository);
    // Fetch GitHub's current PR state before locking the project: a slow
    // GitHub call must not block task moves in this project. The lock holder
    // rechecks the connection and saved PR before using the fetched state.
    const preflight = await this.preflightPullRequest(
      tx,
      repositoryId,
      snapshot,
    );
    const context = await this.lockConnectionForRepository(tx, repositoryId);
    if (!context) return emptyEffects();
    if (
      !preflight.connection ||
      !sameConnection(preflight.connection, context.connection)
    ) {
      throw new PullRequestPreconditionChanged();
    }
    const { project, connection: initialConnection } = context;
    const connection = metadata
      ? await this.tightenConnectionRepository(tx, initialConnection, metadata)
      : initialConnection;

    const [existingPr] = await tx
      .select({ id: githubPullRequests.id })
      .from(githubPullRequests)
      .where(
        and(
          eq(githubPullRequests.connectionId, connection.id),
          eq(githubPullRequests.number, snapshot.number),
        ),
      )
      .limit(1);
    const previousTaskIds = existingPr
      ? await activeLinkedTaskIds(tx, existingPr.id)
      : [];
    const upsert = await upsertPullRequest(tx, connection.id, snapshot, {
      resolveCurrentState: async (existing) => {
        if (
          preflight.existing === null ||
          preflight.currentState === null ||
          existing.id !== preflight.existing.id ||
          existing.state !== preflight.existing.state ||
          existing.updatedAt.getTime() !==
            preflight.existing.updatedAt.getTime()
        ) {
          throw new PullRequestPreconditionChanged();
        }
        return preflight.currentState;
      },
    });
    const pullRequest = upsert.row;
    const effects = emptyEffects();
    const notificationContext = {
      id: connection.id,
      channelId: connection.channelId,
      repositoryPrivate: connection.repositoryPrivate,
    };
    if (!initialConnection.repositoryPrivate && connection.repositoryPrivate) {
      addPullRequestUpdate(
        effects,
        project.id,
        await this.connectionLinkedTaskIds(tx, connection.id),
      );
    }

    if (upsert.stale) {
      // A stale snapshot must not change PR fields or links, but events that
      // were never processed (e.g. a newer edit or synchronize payload arrived
      // first) still need their message and automatic status transition when
      // the transition still matches the stored PR state.
      if (action === 'opened' && pullRequest.openedProcessedAt === null) {
        addIntegrationResults(
          effects,
          await this.notifications.notifyOpened(
            tx,
            project,
            notificationContext,
            pullRequest,
          ),
        );
        if (connection.openedStatusId && canApplyOpenedStatus(pullRequest)) {
          effects.taskUpdates.push(
            ...(await this.applyTransition(
              tx,
              project,
              pullRequest.id,
              connection.openedStatusId,
            )),
          );
        }
      }
      if (
        action === 'reopened' &&
        pullRequest.state === 'open' &&
        isNewTransition(
          pullRequest.reopenedProcessedAt,
          pullRequest.reopenedProcessedDeliveryId,
          snapshot.updatedAt,
          deliveryId,
        )
      ) {
        addIntegrationResults(
          effects,
          await this.notifications.notifyEvent(
            tx,
            project,
            notificationContext,
            pullRequest,
            'reopened',
          ),
        );
        await this.markTransitionProcessed(
          tx,
          pullRequest.id,
          'reopened',
          snapshot.updatedAt,
          deliveryId,
        );
        if (connection.reopenedStatusId) {
          effects.taskUpdates.push(
            ...(await this.applyTransition(
              tx,
              project,
              pullRequest.id,
              connection.reopenedStatusId,
            )),
          );
        }
      }
      if (
        action === 'closed' &&
        !snapshot.merged &&
        pullRequest.state === 'closed' &&
        isNewTransition(
          pullRequest.closedProcessedAt,
          pullRequest.closedProcessedDeliveryId,
          snapshot.updatedAt,
          deliveryId,
        )
      ) {
        addIntegrationResults(
          effects,
          await this.notifications.notifyEvent(
            tx,
            project,
            notificationContext,
            pullRequest,
            'closed',
          ),
        );
        await this.markTransitionProcessed(
          tx,
          pullRequest.id,
          'closed',
          snapshot.updatedAt,
          deliveryId,
        );
        if (connection.closedStatusId) {
          effects.taskUpdates.push(
            ...(await this.applyTransition(
              tx,
              project,
              pullRequest.id,
              connection.closedStatusId,
            )),
          );
        }
      }
      if (
        action !== 'closed' ||
        !snapshot.merged ||
        pullRequest.state !== 'merged' ||
        pullRequest.mergeProcessedAt !== null
      ) {
        return effects;
      }
      addIntegrationResults(
        effects,
        await this.notifications.notifyMerged(
          tx,
          project,
          notificationContext,
          pullRequest,
        ),
      );
      await this.markMergeProcessed(tx, pullRequest.id);
      if (connection.mergedStatusId) {
        effects.taskUpdates.push(
          ...(await this.applyTransition(
            tx,
            project,
            pullRequest.id,
            connection.mergedStatusId,
          )),
        );
      }
      const currentTaskIds = await activeLinkedTaskIds(tx, pullRequest.id);
      addPullRequestUpdate(effects, project.id, [
        ...previousTaskIds,
        ...currentTaskIds,
      ]);
      return effects;
    }

    await this.autoLinkTasks(tx, project, pullRequest);

    let targetStatusId: string | null = null;
    if (action === 'closed' && snapshot.merged) {
      if (pullRequest.mergeProcessedAt === null) {
        addIntegrationResults(
          effects,
          await this.notifications.notifyMerged(
            tx,
            project,
            notificationContext,
            pullRequest,
          ),
        );
        await this.markMergeProcessed(tx, pullRequest.id);
        targetStatusId = connection.mergedStatusId;
      }
    } else if (action === 'opened') {
      addIntegrationResults(
        effects,
        await this.notifications.notifyOpened(
          tx,
          project,
          notificationContext,
          pullRequest,
        ),
      );
      targetStatusId = canApplyOpenedStatus(pullRequest)
        ? connection.openedStatusId
        : null;
    } else if (action === 'reopened') {
      if (
        isNewTransition(
          pullRequest.reopenedProcessedAt,
          pullRequest.reopenedProcessedDeliveryId,
          snapshot.updatedAt,
          deliveryId,
        )
      ) {
        addIntegrationResults(
          effects,
          await this.notifications.notifyEvent(
            tx,
            project,
            notificationContext,
            pullRequest,
            'reopened',
          ),
        );
        await this.markTransitionProcessed(
          tx,
          pullRequest.id,
          'reopened',
          snapshot.updatedAt,
          deliveryId,
        );
        targetStatusId = connection.reopenedStatusId;
      }
    } else if (action === 'closed') {
      if (
        isNewTransition(
          pullRequest.closedProcessedAt,
          pullRequest.closedProcessedDeliveryId,
          snapshot.updatedAt,
          deliveryId,
        )
      ) {
        addIntegrationResults(
          effects,
          await this.notifications.notifyEvent(
            tx,
            project,
            notificationContext,
            pullRequest,
            'closed',
          ),
        );
        await this.markTransitionProcessed(
          tx,
          pullRequest.id,
          'closed',
          snapshot.updatedAt,
          deliveryId,
        );
        targetStatusId = connection.closedStatusId;
      }
    } else if (action === 'review_requested') {
      addIntegrationResults(
        effects,
        await this.notifications.notifyEvent(
          tx,
          project,
          notificationContext,
          pullRequest,
          'review_requested',
        ),
      );
    }
    addIntegrationResults(
      effects,
      await this.notifications.notifyFinalChecksIfNeeded(
        tx,
        project,
        notificationContext,
        pullRequest,
      ),
    );
    if (targetStatusId) {
      effects.taskUpdates.push(
        ...(await this.applyTransition(
          tx,
          project,
          pullRequest.id,
          targetStatusId,
        )),
      );
    }
    const currentTaskIds = await activeLinkedTaskIds(tx, pullRequest.id);
    addPullRequestUpdate(effects, project.id, [
      ...previousTaskIds,
      ...currentTaskIds,
    ]);
    return effects;
  }

  private async processCheckSuite(
    tx: Transaction,
    payload: JsonObject,
  ): Promise<WebhookEffects> {
    const repositoryId = parseRepositoryId(payload);
    const suite = isJsonObject(payload.check_suite)
      ? payload.check_suite
      : null;
    if (!suite) throw invalidPayload();
    const id = parseNumericId(suite.id);
    const headSha =
      typeof suite.head_sha === 'string' ? suite.head_sha.toLowerCase() : '';
    const eventAt = parseDate(suite.updated_at);
    if (!id || !/^[0-9a-f]{40,64}$/.test(headSha) || !eventAt) {
      throw invalidPayload();
    }
    const state = checkStateFromSuite(suite.status, suite.conclusion);
    const context = await this.lockConnectionForRepository(tx, repositoryId);
    if (!context) return emptyEffects();
    const metadata = parseOptionalRepositoryMetadata(payload.repository);
    const connection = metadata
      ? await this.tightenConnectionRepository(tx, context.connection, metadata)
      : context.connection;
    return this.upsertCheckAndSummarize(
      tx,
      context.project,
      connection,
      !context.connection.repositoryPrivate && connection.repositoryPrivate,
      headSha,
      'check_suite',
      id,
      id,
      state,
      eventAt,
    );
  }

  private async processStatus(
    tx: Transaction,
    payload: JsonObject,
  ): Promise<WebhookEffects> {
    const repositoryId = parseRepositoryId(payload);
    const headSha =
      typeof payload.sha === 'string' ? payload.sha.toLowerCase() : '';
    const externalKey =
      typeof payload.context === 'string' ? payload.context.trim() : '';
    if (
      !/^[0-9a-f]{40,64}$/.test(headSha) ||
      externalKey.length === 0 ||
      externalKey.length > 255
    ) {
      throw invalidPayload();
    }
    const state = checkStateFromStatus(payload.state);
    const eventAt = parseDate(payload.updated_at);
    const statusId = parseNumericId(payload.id);
    if (!eventAt || !statusId) throw invalidPayload();
    const context = await this.lockConnectionForRepository(tx, repositoryId);
    if (!context) return emptyEffects();
    const metadata = parseOptionalRepositoryMetadata(payload.repository);
    const connection = metadata
      ? await this.tightenConnectionRepository(tx, context.connection, metadata)
      : context.connection;
    return this.upsertCheckAndSummarize(
      tx,
      context.project,
      connection,
      !context.connection.repositoryPrivate && connection.repositoryPrivate,
      headSha,
      'status',
      externalKey,
      statusId,
      state,
      eventAt,
    );
  }

  private async processRepository(
    tx: Transaction,
    payload: JsonObject,
  ): Promise<WebhookEffects> {
    const repositoryId = parseRepositoryId(payload);
    const repository = isJsonObject(payload.repository)
      ? payload.repository
      : null;
    if (!repository) throw invalidPayload();
    const metadata = parseRepositoryMetadata(repository);
    const context = await this.lockConnectionForRepository(tx, repositoryId);
    if (!context) return emptyEffects();
    const installation = isJsonObject(payload.installation)
      ? parseNumericId(payload.installation.id)
      : undefined;
    const connection = await this.syncConnectionRepository(
      tx,
      context.connection,
      metadata,
      installation,
    );
    const taskIds = await this.connectionLinkedTaskIds(tx, connection.id);
    const effects = emptyEffects();
    addPullRequestUpdate(effects, context.project.id, taskIds);
    return effects;
  }

  private async processAppAuthorization(
    tx: Transaction,
    payload: JsonObject,
  ): Promise<WebhookEffects> {
    if (payload.action !== undefined && payload.action !== 'revoked') {
      return emptyEffects();
    }
    const sender = isJsonObject(payload.sender) ? payload.sender : null;
    const githubId = sender ? parseNumericId(sender.id) : undefined;
    if (!githubId) throw invalidPayload();
    await tx
      .update(userGithubAccounts)
      .set(CLEARED_TOKENS)
      .where(eq(userGithubAccounts.githubId, githubId));
    return emptyEffects();
  }

  /**
   * Only a `repository` event may change repository metadata or make a
   * repository public again. PR and check payloads may carry a newer privacy
   * flag, so they can tighten public → private at once, but never loosen a
   * connection privatized by a newer event. `repository.updated_at` is the
   * GitHub event time used as separate watermarks for visibility and the
   * remaining metadata; the local connection `updatedAt` only reflects a
   * database write and cannot order GitHub deliveries.
   */
  private async tightenConnectionRepository(
    tx: Transaction,
    connection: ConnectionRecord,
    metadata: RepositoryMetadata,
  ): Promise<ConnectionRecord> {
    if (!metadata.isPrivate) return connection;
    const watermark = connection.repositoryVisibilityUpdatedAt;
    // Connections created before the watermark columns existed have `null`;
    // use their creation time as a conservative baseline so a delayed event
    // cannot loosen them, while a future repository event still can.
    const baseline = watermark ?? connection.createdAt;
    if (metadata.updatedAt.getTime() < baseline.getTime()) {
      return connection;
    }
    if (
      connection.repositoryPrivate &&
      metadata.updatedAt.getTime() === baseline.getTime()
    ) {
      return connection;
    }
    const nextWatermark =
      baseline.getTime() > metadata.updatedAt.getTime()
        ? baseline
        : metadata.updatedAt;
    const [updated] = await tx
      .update(githubConnections)
      .set({
        repositoryPrivate: true,
        repositoryVisibilityUpdatedAt: nextWatermark,
        updatedAt: new Date(),
      })
      .where(eq(githubConnections.id, connection.id))
      .returning(CONNECTION_COLUMNS);
    return updated ?? connection;
  }

  private async syncConnectionRepository(
    tx: Transaction,
    connection: ConnectionRecord,
    metadata: RepositoryMetadata,
    installationId?: string,
  ): Promise<ConnectionRecord> {
    const eventTime = metadata.updatedAt.getTime();
    const metadataBaseline =
      connection.repositoryMetadataUpdatedAt ?? connection.createdAt;
    const visibilityBaseline =
      connection.repositoryVisibilityUpdatedAt ?? connection.createdAt;

    let repositoryFullName = connection.repositoryFullName;
    let repositoryPrivate = connection.repositoryPrivate;
    let repositoryDefaultBranch = connection.repositoryDefaultBranch;
    let repositoryHtmlUrl = connection.repositoryHtmlUrl;
    let repositoryMetadataUpdatedAt = connection.repositoryMetadataUpdatedAt;
    let repositoryVisibilityUpdatedAt =
      connection.repositoryVisibilityUpdatedAt;

    // A delayed rename can still be newer than the last applied metadata even
    // when a newer PR or check payload already advanced the visibility
    // watermark, so the two watermarks are checked independently.
    const metadataApplied = eventTime >= metadataBaseline.getTime();
    if (metadataApplied) {
      repositoryFullName = metadata.fullName;
      repositoryDefaultBranch = metadata.defaultBranch;
      repositoryHtmlUrl = metadata.htmlUrl;
      repositoryMetadataUpdatedAt = metadata.updatedAt;
    }

    const loosensPrivacy = connection.repositoryPrivate && !metadata.isPrivate;
    if (
      eventTime >= visibilityBaseline.getTime() &&
      !(loosensPrivacy && eventTime <= visibilityBaseline.getTime())
    ) {
      repositoryPrivate = metadata.isPrivate;
      repositoryVisibilityUpdatedAt = metadata.updatedAt;
    }

    // The installation id is part of the repository metadata: a delayed
    // repository event rejected by the metadata watermark must not roll it back.
    const installationChanged =
      metadataApplied &&
      installationId !== undefined &&
      installationId !== connection.installationId;
    const changed =
      installationChanged ||
      repositoryFullName !== connection.repositoryFullName ||
      repositoryPrivate !== connection.repositoryPrivate ||
      repositoryDefaultBranch !== connection.repositoryDefaultBranch ||
      repositoryHtmlUrl !== connection.repositoryHtmlUrl ||
      repositoryMetadataUpdatedAt?.getTime() !==
        connection.repositoryMetadataUpdatedAt?.getTime() ||
      repositoryVisibilityUpdatedAt?.getTime() !==
        connection.repositoryVisibilityUpdatedAt?.getTime();
    if (!changed) return connection;
    const [updated] = await tx
      .update(githubConnections)
      .set({
        repositoryFullName,
        repositoryPrivate,
        repositoryDefaultBranch,
        repositoryHtmlUrl,
        repositoryMetadataUpdatedAt,
        repositoryVisibilityUpdatedAt,
        ...(installationChanged ? { installationId } : {}),
        updatedAt: new Date(),
      })
      .where(eq(githubConnections.id, connection.id))
      .returning(CONNECTION_COLUMNS);
    return updated ?? connection;
  }

  private async lockConnectionForRepository(
    tx: Transaction,
    repositoryId: string,
  ): Promise<{ project: ProjectRecord; connection: ConnectionRecord } | null> {
    const [initial] = await tx
      .select({ projectId: githubConnections.projectId })
      .from(githubConnections)
      .where(eq(githubConnections.repositoryId, repositoryId))
      .limit(1);
    if (!initial) return null;
    const [project] = await tx
      .select({ id: projects.id, key: projects.key })
      .from(projects)
      .where(eq(projects.id, initial.projectId))
      .for('update');
    if (!project) return null;
    const [connection] = await tx
      .select(CONNECTION_COLUMNS)
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.id))
      .limit(1);
    if (!connection || connection.repositoryId !== repositoryId) return null;
    return { project, connection };
  }

  private async preflightPullRequest(
    tx: Transaction,
    repositoryId: string,
    snapshot: GithubPullRequestSnapshot,
  ): Promise<PullRequestPreflight> {
    const [connection] = await tx
      .select(CONNECTION_COLUMNS)
      .from(githubConnections)
      .where(eq(githubConnections.repositoryId, repositoryId))
      .limit(1);
    if (!connection) {
      return { connection: null, existing: null, currentState: null };
    }
    const [existing] = await tx
      .select({
        id: githubPullRequests.id,
        state: githubPullRequests.state,
        updatedAt: githubPullRequests.updatedAt,
      })
      .from(githubPullRequests)
      .where(
        and(
          eq(githubPullRequests.connectionId, connection.id),
          eq(githubPullRequests.number, snapshot.number),
        ),
      )
      .limit(1);
    const existingRow = existing ?? null;
    const currentState =
      existingRow && needsCurrentStateResolution(existingRow, snapshot)
        ? await this.fetchCurrentPullRequestState(connection, snapshot.number)
        : null;
    return { connection, existing: existingRow, currentState };
  }

  private async fetchCurrentPullRequestState(
    connection: ConnectionRecord,
    number: number,
  ): Promise<GithubPullRequestRow['state']> {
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
    let current: GithubPullRequestSnapshot;
    try {
      current = await this.githubApi.fetchPullRequest(
        token,
        connection.repositoryFullName,
        number,
        connection.repositoryId,
      );
    } catch (error) {
      if (error instanceof GithubOAuthError) throw githubUnavailable();
      throw error;
    }
    return current.merged ? 'merged' : current.state;
  }

  private async autoLinkTasks(
    tx: Transaction,
    project: ProjectRecord,
    pullRequest: GithubPullRequestRow,
  ): Promise<void> {
    const numbers = extractTaskNumbers(
      project.key,
      `${pullRequest.title}\n${pullRequest.body}`,
    );
    const found =
      numbers.length === 0
        ? []
        : await tx
            .select({ id: tasks.id })
            .from(tasks)
            .where(
              and(
                eq(tasks.projectId, project.id),
                isNull(tasks.archivedAt),
                inArray(tasks.number, numbers),
              ),
            );
    const matchedIds = new Set(found.map((task) => task.id));
    const existingAuto = await tx
      .select({ id: taskPullRequests.id, taskId: taskPullRequests.taskId })
      .from(taskPullRequests)
      .innerJoin(tasks, eq(tasks.id, taskPullRequests.taskId))
      .where(
        and(
          eq(taskPullRequests.pullRequestId, pullRequest.id),
          eq(taskPullRequests.source, 'auto'),
          isNull(taskPullRequests.dismissedAt),
          isNull(tasks.archivedAt),
        ),
      );
    const removeIds = existingAuto
      .filter((link) => !matchedIds.has(link.taskId))
      .map((link) => link.id);
    if (removeIds.length > 0) {
      await tx
        .delete(taskPullRequests)
        .where(inArray(taskPullRequests.id, removeIds));
    }
    if (found.length > 0) {
      await tx
        .insert(taskPullRequests)
        .values(
          found.map((task) => ({
            taskId: task.id,
            pullRequestId: pullRequest.id,
            source: 'auto' as const,
          })),
        )
        .onConflictDoNothing();
    }
  }

  private async markMergeProcessed(
    tx: Transaction,
    pullRequestId: string,
  ): Promise<void> {
    await tx
      .update(githubPullRequests)
      .set({ mergeProcessedAt: new Date() })
      .where(eq(githubPullRequests.id, pullRequestId));
  }

  private async markTransitionProcessed(
    tx: Transaction,
    pullRequestId: string,
    transition: 'reopened' | 'closed',
    eventAt: Date,
    deliveryId: string,
  ): Promise<void> {
    await tx
      .update(githubPullRequests)
      .set(
        transition === 'reopened'
          ? {
              reopenedProcessedAt: eventAt,
              reopenedProcessedDeliveryId: deliveryId,
              closedProcessedAt: null,
              closedProcessedDeliveryId: null,
            }
          : {
              closedProcessedAt: eventAt,
              closedProcessedDeliveryId: deliveryId,
              reopenedProcessedAt: null,
              reopenedProcessedDeliveryId: null,
            },
      )
      .where(eq(githubPullRequests.id, pullRequestId));
  }

  private async connectionLinkedTaskIds(
    tx: Transaction,
    connectionId: string,
  ): Promise<string[]> {
    const linked = await tx
      .selectDistinct({ taskId: taskPullRequests.taskId })
      .from(taskPullRequests)
      .innerJoin(
        githubPullRequests,
        eq(taskPullRequests.pullRequestId, githubPullRequests.id),
      )
      .innerJoin(tasks, eq(tasks.id, taskPullRequests.taskId))
      .where(
        and(
          eq(githubPullRequests.connectionId, connectionId),
          isNull(taskPullRequests.dismissedAt),
          isNull(tasks.archivedAt),
        ),
      );
    return linked.map((row) => row.taskId);
  }

  private async applyTransition(
    tx: Transaction,
    project: ProjectRecord,
    pullRequestId: string,
    targetStatusId: string,
  ): Promise<Array<{ projectId: string; task: TaskCard }>> {
    const [target] = await tx
      .select({ id: taskStatuses.id, name: taskStatuses.name })
      .from(taskStatuses)
      .where(
        and(
          eq(taskStatuses.id, targetStatusId),
          eq(taskStatuses.projectId, project.id),
        ),
      )
      .limit(1);
    if (!target) return [];
    const taskIds = await activeLinkedTaskIds(tx, pullRequestId);
    const updates: Array<{ projectId: string; task: TaskCard }> = [];
    for (const taskId of taskIds) {
      const current = await findTaskRow(tx, project.id, taskId);
      if (
        !current ||
        current.archivedAt !== null ||
        current.statusId === target.id
      ) {
        continue;
      }
      const position = await nextTaskPosition(tx, project.id, target.id);
      await tx
        .update(tasks)
        .set({
          statusId: target.id,
          position,
          updatedAt: new Date(),
        })
        .where(and(eq(tasks.id, taskId), eq(tasks.projectId, project.id)));
      await tx.insert(taskHistory).values({
        taskId,
        userId: null,
        field: 'status',
        oldValue: { id: current.statusId, label: current.statusName },
        newValue: { id: target.id, label: target.name },
      });
      const updated = await findTaskCardRow(tx, project.id, taskId);
      if (updated) {
        updates.push({ projectId: project.id, task: toTaskCard(updated) });
      }
    }
    return updates;
  }

  private async upsertCheckAndSummarize(
    tx: Transaction,
    project: ProjectRecord,
    connection: ConnectionRecord,
    privacyTightened: boolean,
    headSha: string,
    kind: CheckKind,
    externalKey: string,
    eventId: string,
    state: CheckState,
    eventAt: Date,
  ): Promise<WebhookEffects> {
    const effects = emptyEffects();
    if (privacyTightened) {
      addPullRequestUpdate(
        effects,
        project.id,
        await this.connectionLinkedTaskIds(tx, connection.id),
      );
    }
    const [existing] = await tx
      .select({
        updatedAt: githubChecks.updatedAt,
        state: githubChecks.state,
        eventId: githubChecks.eventId,
      })
      .from(githubChecks)
      .where(
        and(
          eq(githubChecks.connectionId, connection.id),
          eq(githubChecks.headSha, headSha),
          eq(githubChecks.kind, kind),
          eq(githubChecks.externalKey, externalKey),
        ),
      )
      .limit(1);
    if (
      existing &&
      !shouldReplaceCheck(existing, { updatedAt: eventAt, state, eventId })
    ) {
      return effects;
    }
    await tx
      .insert(githubChecks)
      .values({
        connectionId: connection.id,
        headSha,
        kind,
        externalKey,
        eventId,
        state,
        updatedAt: eventAt,
      })
      .onConflictDoUpdate({
        target: [
          githubChecks.connectionId,
          githubChecks.headSha,
          githubChecks.kind,
          githubChecks.externalKey,
        ],
        set: { eventId, state, updatedAt: eventAt },
      });
    const summary = await recomputeChecksSummary(tx, connection.id, headSha);
    if (!summary) return effects;
    const updatedPullRequests = await tx
      .update(githubPullRequests)
      .set(checksColumns(summary))
      .where(
        and(
          eq(githubPullRequests.connectionId, connection.id),
          eq(githubPullRequests.headSha, headSha),
        ),
      )
      .returning(PR_COLUMNS);
    if (updatedPullRequests.length === 0) return effects;
    const notificationContext = {
      id: connection.id,
      channelId: connection.channelId,
      repositoryPrivate: connection.repositoryPrivate,
    };
    for (const pullRequest of updatedPullRequests) {
      addIntegrationResults(
        effects,
        await this.notifications.notifyFinalChecksIfNeeded(
          tx,
          project,
          notificationContext,
          pullRequest,
        ),
      );
    }
    const linked = await tx
      .selectDistinct({ taskId: taskPullRequests.taskId })
      .from(taskPullRequests)
      .innerJoin(
        githubPullRequests,
        eq(taskPullRequests.pullRequestId, githubPullRequests.id),
      )
      .innerJoin(tasks, eq(tasks.id, taskPullRequests.taskId))
      .where(
        and(
          eq(githubPullRequests.connectionId, connection.id),
          eq(githubPullRequests.headSha, headSha),
          isNull(taskPullRequests.dismissedAt),
          isNull(tasks.archivedAt),
        ),
      );
    const taskIds = linked.map((row) => row.taskId);
    addPullRequestUpdate(effects, project.id, taskIds);
    return effects;
  }
}

interface StoredCheckOrder {
  updatedAt: Date;
  state: CheckState;
  eventId: string | null;
}

/**
 * Orders check events. `updated_at` wins when it differs. At GitHub's
 * second-precision equal timestamp, a newer run id (`status.id`; for a check
 * suite the same suite id is its run) wins, so a legitimate rerun is not
 * blocked. For the same run, a final conclusion beats a delayed `pending`.
 */
function shouldReplaceCheck(
  existing: StoredCheckOrder,
  incoming: StoredCheckOrder,
): boolean {
  const timeDiff = incoming.updatedAt.getTime() - existing.updatedAt.getTime();
  if (timeDiff !== 0) return timeDiff > 0;
  if (
    incoming.eventId !== null &&
    existing.eventId !== null &&
    incoming.eventId !== existing.eventId
  ) {
    return BigInt(incoming.eventId) > BigInt(existing.eventId);
  }
  const existingFinal = existing.state !== 'pending';
  const incomingFinal = incoming.state !== 'pending';
  if (existingFinal !== incomingFinal) return incomingFinal;
  return false;
}

async function nextTaskPosition(
  tx: Transaction,
  projectId: string,
  statusId: string,
): Promise<string> {
  const [row] = await tx
    .select({ max: sql<string | null>`max(${tasks.position})` })
    .from(tasks)
    .where(and(eq(tasks.projectId, projectId), eq(tasks.statusId, statusId)));
  const current = row?.max ? BigInt(row.max) : 0n;
  return (current + POSITION_STEP).toString();
}
