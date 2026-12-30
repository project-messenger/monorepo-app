import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { messages } from '../conversations/conversations.table.js';
import { users } from '../users/users.table.js';
import { workspaceInvitations } from '../workspaces/workspaces.table.js';

export const notificationType = pgEnum('notification_type', [
  'workspace_invitation',
  'mention',
  'thread_reply',
  'reply',
]);

/**
 * Notifications of a user (KAN-79, KAN-154, KAN-158). Each type has its own
 * columns, all present and non-null exactly for its type (the CHECK below):
 * - `workspace_invitation`: `invitation_id`; deleted with the invitation or
 *   workspace by the foreign key cascade.
 * - `mention`: `conversation_id`, `message_id`, `actor_id`; deleted with the
 *   message or conversation by the foreign key cascade and explicitly when a
 *   mention is removed by an edit or a soft delete. One notification per
 *   recipient and message (`notifications_mention_unique`).
 * - `thread_reply`: `conversation_id`, `message_id` (the reply), `actor_id`
 *   (its author, `NULL` for a GitHub integration reply, which has no author);
 *   created for subscribers of the root when a reply is sent, deleted with the
 *   message or explicitly on soft delete. One notification per recipient and
 *   reply (`notifications_thread_reply_unique`).
 * - `reply`: `conversation_id`, `message_id` (the new reply to a message),
 *   `actor_id` (its user author); created in the send transaction for the
 *   author of the quoted message unless the reply is to oneself or the
 *   recipient already gets `mention` (KAN-168, ADR-0035), deleted with the
 *   message or explicitly on soft delete. One notification per recipient and
 *   reply (`notifications_reply_unique`).
 */
export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    recipientId: uuid('recipient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: notificationType('type').notNull(),
    invitationId: uuid('invitation_id')
      .unique()
      .references(() => workspaceInvitations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id'),
    messageId: bigint('message_id', { mode: 'string' }),
    // The author of the message who mentioned the recipient.
    actorId: uuid('actor_id').references(() => users.id, {
      onDelete: 'cascade',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (t) => [
    index('notifications_recipient_created_idx').on(
      t.recipientId,
      t.createdAt.desc(),
      t.id.desc(),
    ),
    check(
      'notifications_type_fields',
      sql`(${t.type} = 'workspace_invitation'
          AND ${t.invitationId} IS NOT NULL
          AND ${t.conversationId} IS NULL
          AND ${t.messageId} IS NULL
          AND ${t.actorId} IS NULL)
        OR (${t.type} = 'mention'
          AND ${t.invitationId} IS NULL
          AND ${t.conversationId} IS NOT NULL
          AND ${t.messageId} IS NOT NULL
          AND ${t.actorId} IS NOT NULL)
        OR (${t.type} = 'thread_reply'
          AND ${t.invitationId} IS NULL
          AND ${t.conversationId} IS NOT NULL
          AND ${t.messageId} IS NOT NULL)
        OR (${t.type} = 'reply'
          AND ${t.invitationId} IS NULL
          AND ${t.conversationId} IS NOT NULL
          AND ${t.messageId} IS NOT NULL
          AND ${t.actorId} IS NOT NULL)`,
    ),
    // A mention, reply or thread_reply notification points at a message of
    // its conversation.
    foreignKey({
      name: 'notifications_conversation_message_fk',
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'),
    // At most one notification per recipient and message, even if two edits
    // race: the database keeps it idempotent.
    uniqueIndex('notifications_mention_unique')
      .on(t.recipientId, t.messageId)
      .where(sql`${t.type} = 'mention'`),
    uniqueIndex('notifications_thread_reply_unique')
      .on(t.recipientId, t.messageId)
      .where(sql`${t.type} = 'thread_reply'`),
    uniqueIndex('notifications_reply_unique')
      .on(t.recipientId, t.messageId)
      .where(sql`${t.type} = 'reply'`),
    // Removing a mention or soft-deleting a message finds its notifications.
    index('notifications_message_id_idx').on(t.messageId),
  ],
);
