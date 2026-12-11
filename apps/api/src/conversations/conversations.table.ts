import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';
import { workspaces } from '../workspaces/workspaces.table.js';
import { ConversationKindSchema } from './conversations.schema.js';

/**
 * What a conversation is. One table for every kind (ADR-0019): messages,
 * their counter and later threads and reactions refer to one place. Only
 * `dm` exists now; channels, groups and "Избранное" add their kind here.
 */
export const conversationKind = pgEnum(
  'conversation_kind',
  ConversationKindSchema.enum,
);

/**
 * A conversation of a workspace (KAN-96: direct messages only). Who is in it —
 * conversation_members. ConversationsService and MessagesService change it.
 */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull(),
    kind: conversationKind('kind').notNull(),
    // The two people of a direct conversation, the smaller id first. Only for
    // the unique index below: who may read and write is decided by
    // conversation_members, as for every kind.
    dmUserA: uuid('dm_user_a'),
    dmUserB: uuid('dm_user_b'),
    // The counter of ADR-0011: every change in the conversation (now only a
    // new message) takes the next number in the same transaction, so the
    // numbers follow the commit order and have no gaps. Never decreases.
    lastSeq: bigint('last_seq', { mode: 'string' }).notNull().default('0'),
    // When the last message was sent, for "my conversations, latest first".
    // Set together with `last_seq`, so it costs no extra query.
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Deleting a workspace deletes its conversations and, by their cascade,
    // the messages.
    foreignKey({
      name: 'conversations_workspace_id_fk',
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'conversations_dm_user_a_fk',
      columns: [t.dmUserA],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'conversations_dm_user_b_fk',
      columns: [t.dmUserB],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // A direct conversation has both people, in order and not the same one;
    // other kinds have neither. `IS NOT NULL` is spelled out: a CHECK passes
    // when its result is NULL, and `<` with a NULL gives NULL.
    check(
      'conversations_dm_users',
      sql`(${t.kind} = 'dm' AND ${t.dmUserA} IS NOT NULL AND ${t.dmUserB} IS NOT NULL
          AND ${t.dmUserA} < ${t.dmUserB})
        OR (${t.kind} <> 'dm' AND ${t.dmUserA} IS NULL AND ${t.dmUserB} IS NULL)`,
    ),
    // One direct conversation per pair in a workspace, decided by the database
    // even when both people open it at the same moment. Its first column also
    // serves "conversations of a workspace".
    uniqueIndex('conversations_dm_pair_unique').on(
      t.workspaceId,
      t.dmUserA,
      t.dmUserB,
    ),
  ],
);

/**
 * Who is in a conversation. For a direct one, both people, for good: leaving
 * the workspace does not delete the row (the conversation stays, read-only for
 * the other person, ADR-0019). Access also needs workspace membership.
 */
export const conversationMembers = pgTable(
  'conversation_members',
  {
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // The pair is the row's identity; it also serves "members of a
    // conversation" and the access check `(conversation_id, user_id)`
    // (ADR-0011, "Последствия").
    primaryKey({
      name: 'conversation_members_pk',
      columns: [t.conversationId, t.userId],
    }),
    foreignKey({
      name: 'conversation_members_conversation_id_fk',
      columns: [t.conversationId],
      foreignColumns: [conversations.id],
    }).onDelete('cascade'),
    // Like workspace_members: a user row is never deleted (ADR-0016).
    foreignKey({
      name: 'conversation_members_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // "Conversations of a user": the rooms to join on connection.
    index('conversation_members_user_id_idx').on(t.userId),
  ],
);

/** Messages, ADR-0011. MessagesService writes them; never deleted by hand. */
export const messages = pgTable(
  'messages',
  {
    // A bigint, sent as a string: a JS number is exact only up to 2^53.
    id: bigint('id', { mode: 'string' })
      .primaryKey()
      .generatedAlwaysAsIdentity(),
    conversationId: uuid('conversation_id').notNull(),
    // The author. The message stays when they leave the workspace
    // (docs/permissions.md, "Выбывшие участники").
    userId: uuid('user_id').notNull(),
    // Made by the client; a retry with the same one returns the saved message
    // instead of a second one (ADR-0011).
    clientId: uuid('client_id').notNull(),
    // Place in the conversation, given once.
    seq: bigint('seq', { mode: 'string' }).notNull(),
    // Number of the last change; `message:sync` reads by it. Equal to `seq`
    // until editing exists.
    changeSeq: bigint('change_seq', { mode: 'string' }).notNull(),
    text: text('text').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'messages_conversation_id_fk',
      columns: [t.conversationId],
      foreignColumns: [conversations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'messages_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // No duplicate on a retry, even through another instance (ADR-0011).
    uniqueIndex('messages_user_client_id_unique').on(t.userId, t.clientId),
    // History pages by `seq`; unique also catches a counter bug.
    uniqueIndex('messages_conversation_seq_unique').on(t.conversationId, t.seq),
    // The same limit as the event schema in @app/shared, in case another
    // writer appears. `char_length` counts code points, never more than the
    // UTF-16 units the schema counts.
    check(
      'messages_text_length',
      sql`char_length(${t.text}) BETWEEN 1 AND 4000`,
    ),
    // `message:sync` by `change_seq`.
    index('messages_conversation_change_seq_idx').on(
      t.conversationId,
      t.changeSeq,
    ),
  ],
);
