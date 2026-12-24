import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  conversations,
  messages,
} from '../conversations/conversations.table.js';
import { projects } from '../projects/projects.table.js';
import { taskStatuses, tasks } from '../tasks/tasks.table.js';
import { users } from '../users/users.table.js';
import {
  GithubChecksStateSchema,
  GithubPullRequestStateSchema,
} from './github.schema.js';

/**
 * The GitHub repository connected to a project (KAN-139, ADR-0027). One
 * repository per project and one project per repository: `project_id` and
 * `repository_id` are each unique. `installation_id` and the repository fields
 * are read from GitHub through the current user's token, not trusted from the
 * browser. The notification channel and automatic task transitions are
 * settings of the same row.
 */
export const githubConnections = pgTable(
  'github_connections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    projectId: uuid('project_id').notNull(),
    // Optimistic concurrency version of the connection (KAN-145): starts at
    // 1 and increments on settings changes (PATCH and clearing transition
    // rules on column delete), not on webhook metadata/visibility updates.
    // PATCH and DELETE compare the expected connection id and version under
    // the project lock.
    version: integer('version').notNull().default(1),
    installationId: bigint('installation_id', { mode: 'string' }).notNull(),
    repositoryId: bigint('repository_id', { mode: 'string' }).notNull(),
    repositoryFullName: text('repository_full_name').notNull(),
    repositoryPrivate: boolean('repository_private').notNull(),
    repositoryDefaultBranch: text('repository_default_branch').notNull(),
    repositoryHtmlUrl: text('repository_html_url').notNull(),
    // GitHub `repository.updated_at` of the newest repository metadata applied
    // to this connection, so a delayed `repository` webhook cannot roll name,
    // branch or link back.
    repositoryMetadataUpdatedAt: timestamp('repository_metadata_updated_at', {
      withTimezone: true,
    }),
    // GitHub `repository.updated_at` of the newest visibility decision (from
    // `repository` or tightened by a PR/check payload), so a delayed event
    // cannot make a private repository public again.
    repositoryVisibilityUpdatedAt: timestamp(
      'repository_visibility_updated_at',
      { withTimezone: true },
    ),
    channelId: uuid('channel_id').notNull(),
    // A column of this project, or null for "do not change the task status".
    openedStatusId: uuid('opened_status_id'),
    reopenedStatusId: uuid('reopened_status_id'),
    mergedStatusId: uuid('merged_status_id'),
    closedStatusId: uuid('closed_status_id'),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'github_connections_project_id_fk',
      columns: [t.projectId],
      foreignColumns: [projects.id],
    }).onDelete('cascade'),
    // The channel must belong to the same project (the service also checks it
    // is a channel conversation, not a group or a DM).
    foreignKey({
      name: 'github_connections_channel_fk',
      columns: [t.channelId, t.projectId],
      foreignColumns: [conversations.id, conversations.projectId],
    }),
    // Each selected status must be a status of this project; a null status
    // skips the composite FK (MATCH SIMPLE).
    foreignKey({
      name: 'github_connections_opened_status_fk',
      columns: [t.openedStatusId, t.projectId],
      foreignColumns: [taskStatuses.id, taskStatuses.projectId],
    }),
    foreignKey({
      name: 'github_connections_reopened_status_fk',
      columns: [t.reopenedStatusId, t.projectId],
      foreignColumns: [taskStatuses.id, taskStatuses.projectId],
    }),
    foreignKey({
      name: 'github_connections_merged_status_fk',
      columns: [t.mergedStatusId, t.projectId],
      foreignColumns: [taskStatuses.id, taskStatuses.projectId],
    }),
    foreignKey({
      name: 'github_connections_closed_status_fk',
      columns: [t.closedStatusId, t.projectId],
      foreignColumns: [taskStatuses.id, taskStatuses.projectId],
    }),
    foreignKey({
      name: 'github_connections_created_by_fk',
      columns: [t.createdBy],
      foreignColumns: [users.id],
    }),
    // One repository per project and one project per repository.
    unique('github_connections_project_id_unique').on(t.projectId),
    unique('github_connections_repository_id_unique').on(t.repositoryId),
    check(
      'github_connections_positive_ids',
      sql`${t.installationId} > 0 AND ${t.repositoryId} > 0`,
    ),
    check('github_connections_version_positive', sql`${t.version} > 0`),
  ],
);

/** State of a pull request stored from GitHub webhooks (KAN-140). */
export const githubPullRequestState = pgEnum(
  'github_pull_request_state',
  GithubPullRequestStateSchema.enum,
);
/** Aggregated CI state and one check's contribution. */
export const githubChecksState = pgEnum(
  'github_checks_state',
  GithubChecksStateSchema.enum,
);
export const githubCheckKind = pgEnum('github_check_kind', [
  'check_suite',
  'status',
]);
export const taskPullRequestSource = pgEnum('task_pull_request_source', [
  'auto',
  'manual',
]);

/**
 * Pull requests of connected repositories (KAN-140, ADR-0027). Webhook
 * deliveries and manual links upsert them; details are returned to users only
 * after the repository access check. The checks summary is the aggregate of
 * `github_checks` rows for the current head commit; all summary fields are null
 * until GitHub reports checks.
 */
export const githubPullRequests = pgTable(
  'github_pull_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    connectionId: uuid('connection_id').notNull(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    htmlUrl: text('html_url').notNull(),
    authorLogin: text('author_login').notNull(),
    authorAvatarUrl: text('author_avatar_url'),
    state: githubPullRequestState('state').notNull(),
    isDraft: boolean('is_draft').notNull().default(false),
    headSha: text('head_sha').notNull(),
    checksState: githubChecksState('checks_state'),
    checksTotal: integer('checks_total'),
    checksPassed: integer('checks_passed'),
    checksFailed: integer('checks_failed'),
    checksPending: integer('checks_pending'),
    checksUpdatedAt: timestamp('checks_updated_at', { withTimezone: true }),
    // When the opened notification was posted; a late `opened` still reaches
    // the thread if another event created its root first.
    openedProcessedAt: timestamp('opened_processed_at', { withTimezone: true }),
    // GitHub `updated_at` of the snapshot whose reopen/close-without-merge
    // transition was processed in the current cycle. A delayed stale event is
    // applied only when its marker is older and the current PR state matches.
    // The opposite marker is cleared when a newer transition is applied.
    reopenedProcessedAt: timestamp('reopened_processed_at', {
      withTimezone: true,
    }),
    // Delivery id distinguishes separate transitions with the same
    // second-precision GitHub `updated_at`.
    reopenedProcessedDeliveryId: text('reopened_processed_delivery_id'),
    closedProcessedAt: timestamp('closed_processed_at', { withTimezone: true }),
    closedProcessedDeliveryId: text('closed_processed_delivery_id'),
    // When the merge outcome (message and automatic status transition) was
    // processed; a late stale webhook still applies a merge not yet handled.
    mergeProcessedAt: timestamp('merge_processed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull(),
    mergedAt: timestamp('merged_at', { withTimezone: true }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'github_pull_requests_connection_id_fk',
      columns: [t.connectionId],
      foreignColumns: [githubConnections.id],
    }).onDelete('cascade'),
    unique('github_pull_requests_connection_number_unique').on(
      t.connectionId,
      t.number,
    ),
    index('github_pull_requests_connection_head_sha_idx').on(
      t.connectionId,
      t.headSha,
    ),
    check('github_pull_requests_positive_number', sql`${t.number} > 0`),
    check(
      'github_pull_requests_checks_all_or_none',
      sql`(${t.checksState} IS NULL
          AND ${t.checksTotal} IS NULL
          AND ${t.checksPassed} IS NULL
          AND ${t.checksFailed} IS NULL
          AND ${t.checksPending} IS NULL
          AND ${t.checksUpdatedAt} IS NULL)
        OR (${t.checksState} IS NOT NULL
          AND ${t.checksTotal} IS NOT NULL
          AND ${t.checksPassed} IS NOT NULL
          AND ${t.checksFailed} IS NOT NULL
          AND ${t.checksPending} IS NOT NULL
          AND ${t.checksUpdatedAt} IS NOT NULL)`,
    ),
    check(
      'github_pull_requests_checks_counts',
      sql`${t.checksTotal} IS NULL
        OR (${t.checksTotal} >= 0 AND ${t.checksPassed} >= 0
          AND ${t.checksFailed} >= 0 AND ${t.checksPending} >= 0
          AND ${t.checksPassed} + ${t.checksFailed} + ${t.checksPending} <= ${t.checksTotal})`,
    ),
    check(
      'github_pull_requests_reopened_delivery_id_length',
      sql`${t.reopenedProcessedDeliveryId} IS NULL
        OR char_length(${t.reopenedProcessedDeliveryId}) BETWEEN 1 AND 255`,
    ),
    check(
      'github_pull_requests_closed_delivery_id_length',
      sql`${t.closedProcessedDeliveryId} IS NULL
        OR char_length(${t.closedProcessedDeliveryId}) BETWEEN 1 AND 255`,
    ),
  ],
);

/**
 * Final CI states already posted to a PR thread (KAN-140): one row per PR,
 * head commit and final state, so a later failure reaches the thread while a
 * repeated success after failure on the same commit does not.
 */
export const githubPullRequestCheckNotifications = pgTable(
  'github_pull_request_check_notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pullRequestId: uuid('pull_request_id').notNull(),
    headSha: text('head_sha').notNull(),
    state: githubChecksState('state').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'github_pull_request_check_notifications_pull_request_fk',
      columns: [t.pullRequestId],
      foreignColumns: [githubPullRequests.id],
    }).onDelete('cascade'),
    unique('github_pull_request_check_notifications_unique').on(
      t.pullRequestId,
      t.headSha,
      t.state,
    ),
    check(
      'github_pull_request_check_notifications_final_state',
      sql`${t.state} <> 'pending'`,
    ),
    check(
      'github_pull_request_check_notifications_head_sha_length',
      sql`char_length(${t.headSha}) BETWEEN 40 AND 64`,
    ),
  ],
);

/**
 * One check suite or commit status context for a commit (KAN-140). The
 * webhook upserts by (connection, commit, kind, external key), then recomputes
 * the PR summary, so repeated deliveries and multiple suites do not spam.
 */
export const githubChecks = pgTable(
  'github_checks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    connectionId: uuid('connection_id').notNull(),
    headSha: text('head_sha').notNull(),
    kind: githubCheckKind('kind').notNull(),
    externalKey: text('external_key').notNull(),
    // GitHub id of the event/run (`check_suite.id` or `status.id`), used to
    // order two events that share the same second-precision `updated_at`.
    eventId: bigint('event_id', { mode: 'string' }),
    state: githubChecksState('state').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'github_checks_connection_id_fk',
      columns: [t.connectionId],
      foreignColumns: [githubConnections.id],
    }).onDelete('cascade'),
    unique('github_checks_connection_commit_key_unique').on(
      t.connectionId,
      t.headSha,
      t.kind,
      t.externalKey,
    ),
    check(
      'github_checks_external_key_length',
      sql`char_length(${t.externalKey}) BETWEEN 1 AND 255`,
    ),
    check(
      'github_checks_head_sha_length',
      sql`char_length(${t.headSha}) BETWEEN 40 AND 64`,
    ),
    check(
      'github_checks_event_id_positive',
      sql`${t.eventId} IS NULL OR ${t.eventId} > 0`,
    ),
  ],
);

/**
 * Link between a task and a pull request (KAN-140): auto by task key in PR
 * title/body or manual by URL. Unlinking keeps the row with `dismissedAt`, so
 * automatic linking does not restore it; a manual link clears the dismissal.
 */
export const taskPullRequests = pgTable(
  'task_pull_requests',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    taskId: uuid('task_id').notNull(),
    pullRequestId: uuid('pull_request_id').notNull(),
    source: taskPullRequestSource('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'task_pull_requests_task_id_fk',
      columns: [t.taskId],
      foreignColumns: [tasks.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'task_pull_requests_pull_request_id_fk',
      columns: [t.pullRequestId],
      foreignColumns: [githubPullRequests.id],
    }).onDelete('cascade'),
    unique('task_pull_requests_task_pull_request_unique').on(
      t.taskId,
      t.pullRequestId,
    ),
    // "Linked tasks of a PR" for webhook updates and events.
    index('task_pull_requests_pull_request_idx').on(t.pullRequestId),
  ],
);

/**
 * Thread root message of a PR in a notification channel (KAN-140): reply
 * events go under this message. A channel change creates a new root in the
 * new channel while old messages stay as history.
 */
export const githubPullRequestMessages = pgTable(
  'github_pull_request_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    pullRequestId: uuid('pull_request_id').notNull(),
    conversationId: uuid('conversation_id').notNull(),
    rootMessageId: bigint('root_message_id', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'github_pull_request_messages_pr_fk',
      columns: [t.pullRequestId],
      foreignColumns: [githubPullRequests.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'github_pull_request_messages_conversation_fk',
      columns: [t.conversationId],
      foreignColumns: [conversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'github_pull_request_messages_root_fk',
      columns: [t.conversationId, t.rootMessageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'),
    unique('github_pull_request_messages_pr_channel_unique').on(
      t.pullRequestId,
      t.conversationId,
    ),
  ],
);

/**
 * Processed GitHub webhook deliveries (KAN-140): the primary key makes a
 * redelivery a no-op even across API instances. Inserted in the same
 * transaction as its effects, so a failed transaction is retried.
 */
export const githubWebhookDeliveries = pgTable(
  'github_webhook_deliveries',
  {
    deliveryId: text('delivery_id').primaryKey(),
    event: text('event').notNull(),
    action: text('action'),
    repositoryId: bigint('repository_id', { mode: 'string' }),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    check(
      'github_webhook_deliveries_delivery_id_length',
      sql`char_length(${t.deliveryId}) BETWEEN 1 AND 255`,
    ),
    check(
      'github_webhook_deliveries_event_length',
      sql`char_length(${t.event}) BETWEEN 1 AND 100`,
    ),
  ],
);
