import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { conversations } from '../conversations/conversations.table.js';
import { projects } from '../projects/projects.table.js';
import { taskStatuses } from '../tasks/tasks.table.js';
import { users } from '../users/users.table.js';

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
    installationId: bigint('installation_id', { mode: 'string' }).notNull(),
    repositoryId: bigint('repository_id', { mode: 'string' }).notNull(),
    repositoryFullName: text('repository_full_name').notNull(),
    repositoryPrivate: boolean('repository_private').notNull(),
    repositoryDefaultBranch: text('repository_default_branch').notNull(),
    repositoryHtmlUrl: text('repository_html_url').notNull(),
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
  ],
);
