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
]);

/**
 * Notifications of a user (KAN-79, KAN-154). Each type has its own columns,
 * all present and non-null exactly for its type (the CHECK below):
 * - `workspace_invitation`: `invitation_id`; deleted with the invitation or
 *   workspace by the foreign key cascade.
 * - `mention`: `conversation_id`, `message_id`, `actor_id`; deleted with the
 *   message or conversation by the foreign key cascade and explicitly when a
 *   mention is removed by an edit or a soft delete. One notification per
 *   recipient and message (`notifications_mention_unique`).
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
          AND ${t.actorId} IS NOT NULL)`,
    ),
    // A mention notification points at a message of its conversation.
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
    // Removing a mention or soft-deleting a message finds its notifications.
    index('notifications_message_id_idx').on(t.messageId),
  ],
);
