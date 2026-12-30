import { MessageKindSchema, MessageReactionEmojiSchema } from '@app/shared';
import { sql } from 'drizzle-orm';
import {
  type PgTableExtraConfigValue,
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { projects } from '../projects/projects.table.js';
import { tasks } from '../tasks/tasks.table.js';
import { users } from '../users/users.table.js';
import { workspaces } from '../workspaces/workspaces.table.js';
import { conversationKind } from './conversation-kind.js';

export { conversationKind };

/** Who wrote a message: a user, or the server (KAN-106). */
export const messageKind = pgEnum('message_kind', MessageKindSchema.enum);

/** The fixed reaction palette, shared with `@app/shared` (KAN-151). */
export const messageReactionEmoji = pgEnum(
  'message_reaction_emoji',
  MessageReactionEmojiSchema.enum,
);

/**
 * A conversation of a workspace: a direct message, project channel, group,
 * self chat or task discussion (KAN-96, KAN-106, KAN-107, KAN-108, KAN-174).
 * Who is in it — conversation_members. ConversationsService, ChannelsService,
 * GroupsService and MessagesService change it.
 */
export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull(),
    kind: conversationKind('kind').notNull(),
    // The project of a channel or task discussion; null for every other kind
    // (ADR-0019, ADR-0036).
    projectId: uuid('project_id'),
    // The task of a task discussion; null for every other kind (KAN-174,
    // ADR-0036). Unique: one discussion per task. Access follows project
    // membership, like an open channel; deleting the task cascades.
    taskId: uuid('task_id'),
    // A channel's name (1–100 after trim), unique in its project without
    // regard to case across public and private channels; or a group's optional
    // name (0–100, no uniqueness). Null for other kinds and unnamed groups.
    name: text('name'),
    // The owner of a group or of a personal self chat; null for every other
    // kind (KAN-107, KAN-108). Always one of the conversation's
    // conversation_members.
    ownerId: uuid('owner_id'),
    // `false`: public, every member of the project is in it. `true`: closed,
    // only its members read it; a Project Admin sees its name and manages it.
    isPrivate: boolean('is_private'),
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
  (t): PgTableExtraConfigValue[] => [
    // Deleting a workspace deletes its conversations and, by their cascade,
    // the messages.
    foreignKey({
      name: 'conversations_workspace_id_fk',
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    // Deleting a project deletes its channels. The pair with `workspace_id`
    // keeps a channel's workspace equal to its project's workspace. With a
    // NULL `project_id` (every other kind) PostgreSQL skips the check.
    foreignKey({
      name: 'conversations_project_fk',
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [projects.id, projects.workspaceId],
    }).onDelete('cascade'),
    // Deleting a task deletes its discussion (and, by its cascade, the
    // messages). The pair with `project_id` keeps a task discussion in its
    // task's project; with a NULL `task_id` (every other kind) PostgreSQL
    // skips the check.
    foreignKey({
      name: 'conversations_task_fk',
      columns: [t.taskId, t.projectId],
      foreignColumns: [tasks.id, tasks.projectId],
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
    // Deleting the owner's user row removes their groups, like a direct
    // conversation when one of its two people is deleted.
    foreignKey({
      name: 'conversations_owner_id_fk',
      columns: [t.ownerId],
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
    // A channel belongs to a project and has a name and a visibility; a task
    // discussion belongs to a project too but has neither a name nor a
    // visibility; other kinds have no project. A group has no project,
    // visibility or DM pair, but may have a name and has an owner.
    // `kind::text` keeps comparisons independent of the enum type (the
    // migration rebuilds that type).
    check(
      'conversations_channel_fields',
      sql`(${t.kind}::text = 'channel' AND ${t.projectId} IS NOT NULL
          AND ${t.name} IS NOT NULL AND ${t.isPrivate} IS NOT NULL)
        OR (${t.kind}::text = 'task' AND ${t.projectId} IS NOT NULL
          AND ${t.name} IS NULL AND ${t.isPrivate} IS NULL)
        OR (${t.kind}::text NOT IN ('channel', 'task') AND ${t.projectId} IS NULL
          AND ${t.isPrivate} IS NULL)`,
    ),
    check(
      'conversations_task_fields',
      sql`(${t.kind}::text = 'task' AND ${t.taskId} IS NOT NULL)
        OR (${t.kind}::text <> 'task' AND ${t.taskId} IS NULL)`,
    ),
    check(
      'conversations_owner_fields',
      sql`(${t.kind}::text IN ('group', 'self') AND ${t.ownerId} IS NOT NULL)
        OR (${t.kind}::text NOT IN ('group', 'self') AND ${t.ownerId} IS NULL)`,
    ),
    check(
      'conversations_group_name_only',
      sql`${t.name} IS NULL OR ${t.kind}::text IN ('channel', 'group')`,
    ),
    check(
      'conversations_channel_name_length',
      sql`${t.name} IS NULL OR char_length(${t.name}) BETWEEN 1 AND 100`,
    ),
    // A channel always has a non-empty name (the input schema trims and
    // refuses empty ones); a group may have none. Groups with an empty input
    // name store NULL.
    check(
      'conversations_channel_has_name',
      sql`${t.kind}::text <> 'channel' OR ${t.name} IS NOT NULL`,
    ),
    // One direct conversation per pair in a workspace, decided by the database
    // even when both people open it at the same moment. Its first column also
    // serves "conversations of a workspace".
    uniqueIndex('conversations_dm_pair_unique').on(
      t.workspaceId,
      t.dmUserA,
      t.dmUserB,
    ),
    // A channel name is unique in its project regardless of case; public and
    // private channels share the namespace. Other kinds have NULL `name`, and
    // PostgreSQL keeps NULLs distinct.
    uniqueIndex('conversations_project_name_unique').on(
      t.projectId,
      sql`lower(${t.name})`,
    ),
    // "Channels of a project", the list.
    index('conversations_project_id_idx').on(t.projectId),
    // One task discussion per task; NULLs are distinct for other kinds.
    unique('conversations_task_id_unique').on(t.taskId),
    // A task's source points at one channel conversation with its kind, so
    // PostgreSQL needs the pair to be unique (KAN-122).
    unique('conversations_id_kind_unique').on(t.id, t.kind),
    // A project's GitHub connection points at a channel of the same project
    // (KAN-139, ADR-0027): the pair is the target of its composite FK.
    unique('conversations_id_project_id_unique').on(t.id, t.projectId),
    // One self chat per user in a workspace (KAN-108). Groups and other kinds
    // are outside the predicate, so a user may own many groups.
    uniqueIndex('conversations_self_unique')
      .on(t.workspaceId, t.ownerId)
      .where(sql`${t.kind} = 'self'`),
  ],
);

/**
 * Who is in a conversation. For a direct one, both people, for good: leaving
 * the workspace does not delete the row (the conversation stays, read-only for
 * the other person, ADR-0019). A self chat keeps its owner's row the same
 * way. Access also needs workspace membership.
 */
export const conversationMembers = pgTable(
  'conversation_members',
  {
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    // The member's high-water mark of read messages (KAN-150): live root
    // messages with `seq` above it count as unread. Only grows; a new member
    // starts at the conversation's current `last_seq`, so old history is not
    // unread (the migration trigger also fills omitted inserts). Stored as
    // bigint decimal string like `seq`.
    lastReadSeq: bigint('last_read_seq', { mode: 'string' })
      .notNull()
      .default('0'),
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
    check(
      'conversation_members_last_read_seq_non_negative',
      sql`${t.lastReadSeq} >= 0`,
    ),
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
    kind: messageKind('kind').notNull().default('user'),
    // The author, or null for a system message. The message stays when the
    // author leaves the workspace (docs/permissions.md, "Выбывшие участники").
    userId: uuid('user_id'),
    // Made by the client; a retry with the same one returns the saved message
    // instead of a second one (ADR-0011). For a system message the server
    // makes a random one: no client retries it.
    clientId: uuid('client_id').notNull(),
    // Place in the conversation, given once.
    seq: bigint('seq', { mode: 'string' }).notNull(),
    // Number of the last change; `message:sync` reads by it. Equal to `seq`
    // until the message changes: editing or clearing a saved-from link.
    changeSeq: bigint('change_seq', { mode: 'string' }).notNull(),
    text: text('text').notNull(),
    // When the author last edited the text (KAN-148). Null if never edited.
    editedAt: timestamp('edited_at', { withTimezone: true }),
    // Soft deletion (KAN-153, ADR-0011): the row stays with empty text so
    // `message:sync` can deliver the tombstone; `seq` stays, `changeSeq` and
    // the conversation counter move. Never cleared: there is no restore.
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    // The original message of a saved copy (KAN-108, "Избранное"). Both set
    // together or both null. Deleting the source keeps the copy and clears
    // the reference; it never deletes the saved text. The trigger
    // `messages_saved_from_clear` gives the copy a new change_seq and the
    // conversation a new last_seq, so message:sync delivers the cleared link.
    savedFromConversationId: uuid('saved_from_conversation_id'),
    savedFromMessageId: bigint('saved_from_message_id', { mode: 'string' }),
    // The root user or integration message this replies to (KAN-123):
    // one-level threads. Null for a root message; a composite FK keeps the
    // parent in the same conversation. Messages are soft-deleted (KAN-153),
    // so the root row stays and existing replies keep their parent; new
    // replies to a deleted root are refused by the service.
    parentId: bigint('parent_id', { mode: 'string' }),
    // The message this one answers as a quote (KAN-168, ADR-0035):
    // independent of `parent_id`; a composite FK keeps the target in the same
    // conversation. Soft deletion keeps the target row, so the reply keeps
    // this id and serializes a tombstone quote; a physical delete clears only
    // this column (`ON DELETE SET NULL (reply_to_message_id)` — the column
    // list is added in the generated migration, because otherwise PostgreSQL
    // would also try to null the NOT NULL `conversation_id`).
    replyToMessageId: bigint('reply_to_message_id', { mode: 'string' }),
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
    // The pair from the source: the message must belong to the conversation.
    uniqueIndex('messages_conversation_id_id_unique').on(
      t.conversationId,
      t.id,
    ),
    foreignKey({
      name: 'messages_saved_from_fk',
      columns: [t.savedFromConversationId, t.savedFromMessageId],
      foreignColumns: [t.conversationId, t.id],
    }).onDelete('set null'),
    // A reply's parent is a message of the same conversation (KAN-123). The
    // existing unique `(conversation_id, id)` serves as the target; NULL
    // `parent_id` skips the check. No ON DELETE action: soft delete keeps the
    // root row, and a physical cascade removes a whole conversation anyway.
    foreignKey({
      name: 'messages_parent_id_fk',
      columns: [t.conversationId, t.parentId],
      foreignColumns: [t.conversationId, t.id],
    }),
    // A quoted message belongs to the same conversation (KAN-168). The
    // physical delete clears only `reply_to_message_id` (see the migration);
    // soft delete keeps the row, so the quote stays as a tombstone.
    foreignKey({
      name: 'messages_reply_to_fk',
      columns: [t.conversationId, t.replyToMessageId],
      foreignColumns: [t.conversationId, t.id],
    }).onDelete('set null'),
    // Clearing links when a source message is deleted (ON DELETE SET NULL)
    // looks copies up by this pair; partial, because most messages are not
    // saved copies.
    index('messages_saved_from_idx')
      .on(t.savedFromConversationId, t.savedFromMessageId)
      .where(sql`${t.savedFromConversationId} IS NOT NULL`),
    // Quoted replies of a message (live quote fetch) and the FK action on a
    // physical delete; partial, because most messages are not quotes.
    index('messages_reply_to_idx')
      .on(t.conversationId, t.replyToMessageId)
      .where(sql`${t.replyToMessageId} IS NOT NULL`),
    // Thread reads by root and main history of roots only (KAN-123).
    index('messages_thread_replies_idx')
      .on(t.conversationId, t.parentId, t.seq)
      .where(sql`${t.parentId} IS NOT NULL`),
    index('messages_root_history_idx')
      .on(t.conversationId, t.seq)
      .where(sql`${t.parentId} IS NULL`),
    check(
      'messages_parent_not_self',
      sql`${t.parentId} IS NULL OR ${t.parentId} <> ${t.id}`,
    ),
    check(
      'messages_reply_to_not_self',
      sql`${t.replyToMessageId} IS NULL OR ${t.replyToMessageId} <> ${t.id}`,
    ),
    check(
      'messages_saved_from_pair',
      sql`(${t.savedFromConversationId} IS NULL) = (${t.savedFromMessageId} IS NULL)`,
    ),
    // A user message has an author; system and integration messages have none.
    check(
      'messages_author_by_kind',
      sql`(${t.kind} = 'user' AND ${t.userId} IS NOT NULL)
        OR (${t.kind} IN ('system', 'integration') AND ${t.userId} IS NULL)`,
    ),
    // History pages by `seq`; unique also catches a counter bug.
    uniqueIndex('messages_conversation_seq_unique').on(t.conversationId, t.seq),
    // The same limit as the event schema in @app/shared, in case another
    // writer appears. `char_length` counts code points, never more than the
    // UTF-16 units the schema counts. A soft-deleted tombstone has empty text.
    check(
      'messages_text_length',
      sql`(${t.deletedAt} IS NOT NULL AND ${t.text} = '')
        OR (${t.deletedAt} IS NULL AND char_length(${t.text}) BETWEEN 1 AND 4000)`,
    ),
    // `message:sync` by `change_seq`.
    index('messages_conversation_change_seq_idx').on(
      t.conversationId,
      t.changeSeq,
    ),
  ],
);

/**
 * Manual subscriptions to message threads (KAN-158, ADR-0031): one row per
 * subscriber and root message. A row exists only while the user is subscribed;
 * it both enables `thread_reply` notifications and stores the subscriber's
 * high-water mark `last_read_seq` of read replies in the thread (only live
 * foreign replies with `seq` above it count as unread). Deleting the root
 * message, conversation or user cascades.
 */
export const threadSubscriptions = pgTable(
  'thread_subscriptions',
  {
    conversationId: uuid('conversation_id').notNull(),
    rootMessageId: bigint('root_message_id', { mode: 'string' }).notNull(),
    userId: uuid('user_id').notNull(),
    // The subscriber's high-water mark of replies read in this thread. Set to
    // the conversation's current `last_seq` on subscribe, only grows via
    // mark-read, clamped to the conversation counter. Stored as bigint string.
    lastReadSeq: bigint('last_read_seq', { mode: 'string' })
      .notNull()
      .default('0'),
    subscribedAt: timestamp('subscribed_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // One subscription per user and root; serves "subscribers of a root".
    primaryKey({
      name: 'thread_subscriptions_pk',
      columns: [t.rootMessageId, t.userId],
    }),
    // The root must belong to the same conversation (the pair is unique on
    // messages). Deleting the message physically removes its subscriptions.
    foreignKey({
      name: 'thread_subscriptions_message_fk',
      columns: [t.conversationId, t.rootMessageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'thread_subscriptions_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // "Subscriptions of a user in a conversation" and the user cascade.
    index('thread_subscriptions_user_conversation_idx').on(
      t.userId,
      t.conversationId,
    ),
    check(
      'thread_subscriptions_last_read_seq_non_negative',
      sql`${t.lastReadSeq} >= 0`,
    ),
  ],
);

/**
 * The current mentions of a user message (KAN-154): one row per mentioned
 * participant, unique by message and user. MessagesService recalculates them
 * from the text on edit and clears them on soft delete. The unique pair
 * `(message_id, user_id)` is the primary key and serves "mentions of a
 * message"; the other indexes serve user and conversation lookups. Deleting
 * the message or its conversation removes the rows.
 */
export const messageMentions = pgTable(
  'message_mentions',
  {
    messageId: bigint('message_id', { mode: 'string' }).notNull(),
    // Stored for conversation-scoped queries; the composite FK keeps it equal
    // to the message's conversation.
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'message_mentions_pk',
      columns: [t.messageId, t.userId],
    }),
    foreignKey({
      name: 'message_mentions_message_fk',
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'message_mentions_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // "Mentions of a user" and "mentions of a user in a conversation".
    index('message_mentions_user_id_idx').on(t.userId, t.conversationId),
    // "Mentions in a conversation".
    index('message_mentions_conversation_id_idx').on(
      t.conversationId,
      t.userId,
    ),
  ],
);

/**
 * Reactions of users to live user messages (KAN-151, ADR-0028, ADR-0034):
 * one row per message, user and emoji. The primary key keeps a user from
 * reacting twice and serves "reactions of a message"; the `(user_id, conversation_id)`
 * index serves user lookups and the user FK cascade. MessagesService adds and
 * removes rows only for accessible live user messages and clears them on soft
 * delete; deleting a message, conversation or user cascades.
 */
export const messageReactions = pgTable(
  'message_reactions',
  {
    messageId: bigint('message_id', { mode: 'string' }).notNull(),
    // Stored for conversation-scoped queries and cleanup; the composite FK
    // keeps it equal to the message's conversation.
    conversationId: uuid('conversation_id').notNull(),
    userId: uuid('user_id').notNull(),
    emoji: messageReactionEmoji('emoji').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({
      name: 'message_reactions_pk',
      columns: [t.messageId, t.userId, t.emoji],
    }),
    foreignKey({
      name: 'message_reactions_message_fk',
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'message_reactions_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // "Reactions of a user" and "reactions of a user in a conversation".
    index('message_reactions_user_id_idx').on(t.userId, t.conversationId),
  ],
);

/**
 * Pinned messages of conversations (KAN-152): at most one row per message.
 * `conversation_id` is stored for the pinned-list index and is kept equal to
 * the message's conversation by the composite FK, which also cascades when a
 * message is physically deleted. The primary key enforces one pin per
 * message; soft deletion and losing access are handled by MessagesService and
 * the access-checked HTTP endpoints, not by the table. Deleting the pinner
 * cascades their pins.
 */
export const messagePins = pgTable(
  'message_pins',
  {
    messageId: bigint('message_id', { mode: 'string' }).notNull(),
    conversationId: uuid('conversation_id').notNull(),
    pinnedBy: uuid('pinned_by').notNull(),
    // clock_timestamp(), not now(): now() is the transaction start, before a
    // wait for the conversation lock, so pins could get out of lock order.
    // Ordering the pinned list uses pinned_at (newest first, then message id).
    pinnedAt: timestamp('pinned_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [
    primaryKey({
      name: 'message_pins_pk',
      columns: [t.conversationId, t.messageId],
    }),
    foreignKey({
      name: 'message_pins_message_fk',
      columns: [t.conversationId, t.messageId],
      foreignColumns: [messages.conversationId, messages.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'message_pins_pinned_by_fk',
      columns: [t.pinnedBy],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // "Pinned messages of a conversation" in pinned order.
    index('message_pins_conversation_pinned_idx').on(
      t.conversationId,
      t.pinnedAt,
      t.messageId,
    ),
    // User deletion cascade and "pins of a user".
    index('message_pins_pinned_by_idx').on(t.pinnedBy),
  ],
);
