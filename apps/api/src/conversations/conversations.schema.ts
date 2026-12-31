import {
  ConversationReadStateSchema as SocketConversationReadStateSchema,
  MessageReactionEmojiSchema,
  MessageSchema as SocketMessageSchema,
  MessageTextSchema,
  SeqSchema,
  ThreadStateSchema as SocketThreadStateSchema,
} from '@app/shared';
import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';
import { userTextSchema } from '../common/user-text.schema.js';

/** Kinds of conversation (ADR-0019, ADR-0025, ADR-0036): direct messages, project channels, groups, self chats and task discussions. */
export const ConversationKindSchema = z
  .enum(['dm', 'channel', 'group', 'self', 'task'])
  .meta({ id: 'ConversationKind' });
export type ConversationKind = z.infer<typeof ConversationKindSchema>;

// A channel's name: 1–100 after trim(), like workspace and project names
// (KAN-106). Unique in its project regardless of case.
const ChannelNameSchema = userTextSchema({ min: 1, max: 100 });

export const CreateChannelRequestSchema = z
  .object({
    name: ChannelNameSchema,
    // `false` (the default): a public channel, every member of the project is
    // in it. `true`: a closed channel, only its members read it.
    isPrivate: z.boolean().default(false),
  })
  .meta({ id: 'CreateChannelRequest' });
export type CreateChannelRequest = z.infer<typeof CreateChannelRequestSchema>;

/**
 * A project channel as the current user sees it. `isMember` says whether they
 * are in it (and so may read and send): a Project Admin sees a closed channel
 * they have not joined, but can read it only after joining.
 */
export const ChannelSchema = z
  .object({
    id: z.uuid(),
    workspaceId: z.uuid(),
    projectId: z.uuid(),
    name: z.string(),
    isPrivate: z.boolean(),
    isMember: z.boolean(),
    // The conversation's counter (ADR-0011): `message:sync` with it as
    // `afterChangeSeq` gets what changed after this answer.
    lastChangeSeq: SeqSchema,
    // The current user's read state (KAN-150). A non-member who only sees the
    // card of a closed channel gets 0 / 0 / 0 / null.
    lastReadSeq: SeqSchema,
    unreadCount: z.number().int().min(0),
    mentionCount: z.number().int().min(0),
    firstUnreadSeq: SeqSchema.nullable(),
    // null until the first message.
    lastMessageAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Channel' });
export type Channel = z.infer<typeof ChannelSchema>;

export const AddChannelMemberRequestSchema = z
  .object({
    // A member of the same project.
    userId: idSchema,
  })
  .meta({ id: 'AddChannelMemberRequest' });
export type AddChannelMemberRequest = z.infer<
  typeof AddChannelMemberRequestSchema
>;

/** A member of a channel, as the API returns them after an invitation. */
export const ChannelMemberSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    joinedAt: z.iso.datetime(),
  })
  .meta({ id: 'ChannelMember' });
export type ChannelMember = z.infer<typeof ChannelMemberSchema>;

// A group's name is optional: 0–100 after trim(), duplicates are allowed
// (KAN-107). Both null and an empty string mean "no name".
const GroupNameSchema = userTextSchema({ min: 0, max: 100 }).describe(
  '0–100 characters after trim. On the frontend, trim leading and trailing whitespace before checking the length with this schema.',
);

export const CreateGroupRequestSchema = z
  .object({
    name: GroupNameSchema.optional(),
    // Other members of the same workspace to add besides the creator (the
    // creator becomes the owner automatically). 0–99, so with the owner the
    // group has 1–100 participants; a group of one is allowed, and two people
    // are still a group, not a direct message (KAN-107).
    participantIds: z
      .array(idSchema)
      .max(99)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'Must not repeat a user',
      })
      .default([]),
  })
  .meta({ id: 'CreateGroupRequest' });
export type CreateGroupRequest = z.infer<typeof CreateGroupRequestSchema>;

/** `name: null` or an empty string clears the group's name. */
export const UpdateGroupRequestSchema = z
  .object({
    name: GroupNameSchema.nullable(),
  })
  .meta({ id: 'UpdateGroupRequest' });
export type UpdateGroupRequest = z.infer<typeof UpdateGroupRequestSchema>;

/** A participant of a group, as the API returns them after being added. */
export const GroupMemberSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    joinedAt: z.iso.datetime(),
  })
  .meta({ id: 'GroupMember' });
export type GroupMember = z.infer<typeof GroupMemberSchema>;

export const AddGroupMemberRequestSchema = z
  .object({
    // A member of the same workspace. The owner is already a participant, so
    // adding them answers 409 already_group_member.
    userId: idSchema,
  })
  .meta({ id: 'AddGroupMemberRequest' });
export type AddGroupMemberRequest = z.infer<typeof AddGroupMemberRequestSchema>;

/**
 * A group conversation of the current user. Only its members see it; the
 * owner manages its name and members. Messages use the same history and
 * WebSocket events as direct messages and channels.
 */
export const GroupSchema = z
  .object({
    id: z.uuid(),
    workspaceId: z.uuid(),
    // null when the group has no name.
    name: z.string().nullable(),
    ownerId: z.uuid(),
    members: z.array(GroupMemberSchema),
    // The conversation's counter (ADR-0011): `message:sync` with it as
    // `afterChangeSeq` gets what changed after this answer.
    lastChangeSeq: SeqSchema,
    // The current user's read state (KAN-150).
    lastReadSeq: SeqSchema,
    unreadCount: z.number().int().min(0),
    mentionCount: z.number().int().min(0),
    firstUnreadSeq: SeqSchema.nullable(),
    // null until the first message.
    lastMessageAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'Group' });
export type Group = z.infer<typeof GroupSchema>;

/**
 * A message, the same object as in the `message:new` event of @app/shared:
 * the schema is imported, not repeated, so HTTP and WebSocket can't drift.
 */
// Already has `id: 'Message'` in @app/shared (the WebSocket reference uses
// the same schema); re-meta here would register a second schema with that id.
export const MessageSchema = SocketMessageSchema;

/**
 * A pinned message of a conversation (KAN-152): the current `Message` and
 * who pinned it when. The list is ordered by `pinnedAt` newest first.
 */
export const PinnedMessageSchema = z
  .object({
    message: MessageSchema,
    pinnedBy: z.uuid(),
    pinnedAt: z.iso.datetime(),
  })
  .meta({ id: 'PinnedMessage' });
export type PinnedMessage = z.infer<typeof PinnedMessageSchema>;

export const OpenDirectMessageRequestSchema = z
  .object({
    // A member of the workspace, not the current user.
    userId: idSchema,
  })
  .meta({ id: 'OpenDirectMessageRequest' });
export type OpenDirectMessageRequest = z.infer<
  typeof OpenDirectMessageRequestSchema
>;

/** The other person of a direct conversation. */
export const DirectMessageUserSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    // false: they have left the workspace or were removed. The conversation
    // can still be read, but not written to (`message:send` → `read_only`).
    isMember: z.boolean(),
  })
  .meta({ id: 'DirectMessageUser' });

/**
 * A direct conversation of the current user. Its messages: history by HTTP
 * (`GET /conversations/{id}/messages`), new ones by WebSocket.
 */
export const DirectMessageSchema = z
  .object({
    id: z.uuid(),
    workspaceId: z.uuid(),
    otherUser: DirectMessageUserSchema,
    // The conversation's counter (ADR-0011): `message:sync` with it as
    // `afterChangeSeq` gets what changed after this answer.
    lastChangeSeq: SeqSchema,
    // The current user's read state (KAN-150).
    lastReadSeq: SeqSchema,
    unreadCount: z.number().int().min(0),
    mentionCount: z.number().int().min(0),
    firstUnreadSeq: SeqSchema.nullable(),
    // null until the first message.
    lastMessageAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'DirectMessage' });
export type DirectMessage = z.infer<typeof DirectMessageSchema>;

/**
 * The current user's personal conversation with themselves ("Избранное",
 * KAN-108). Its messages: history by HTTP (`GET /conversations/{id}/messages`),
 * new ones by WebSocket. Only its owner may read and write it.
 */
export const SelfChatSchema = z
  .object({
    id: z.uuid(),
    workspaceId: z.uuid(),
    // The conversation's counter (ADR-0011): `message:sync` with it as
    // `afterChangeSeq` gets what changed after this answer.
    lastChangeSeq: SeqSchema,
    // The current user's read state (KAN-150).
    lastReadSeq: SeqSchema,
    unreadCount: z.number().int().min(0),
    mentionCount: z.number().int().min(0),
    firstUnreadSeq: SeqSchema.nullable(),
    // null until the first message.
    lastMessageAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'SelfChat' });
export type SelfChat = z.infer<typeof SelfChatSchema>;

/**
 * Marks a conversation read up to `lastReadSeq` (KAN-150). The value is
 * clamped to the conversation's current `lastSeq` and never decreases the
 * current mark; repeating a value is idempotent.
 */
export const MarkConversationReadRequestSchema = z
  .object({
    lastReadSeq: SeqSchema,
  })
  .meta({ id: 'MarkConversationReadRequest' });
export type MarkConversationReadRequest = z.infer<
  typeof MarkConversationReadRequestSchema
>;

/**
 * The user's read state of the conversation after a marked-read mutation.
 * The same schema as the `conversation:read_updated` WebSocket event payload
 * in @app/shared, so HTTP and realtime cannot drift.
 */
export const ConversationReadStateSchema = SocketConversationReadStateSchema;
export type ConversationReadState = z.infer<typeof ConversationReadStateSchema>;

/**
 * Editing a user message (KAN-148). The same text rules as `message:send`:
 * 1–4000 characters after trim, including markup, no U+0000.
 */
export const EditMessageRequestSchema = z
  .object({
    text: MessageTextSchema,
  })
  .meta({ id: 'EditMessageRequest' });
export type EditMessageRequest = z.infer<typeof EditMessageRequestSchema>;

/**
 * A reaction to add or remove (KAN-151). The emoji is one of the fixed
 * palette values from `@app/shared`; anything else fails validation.
 */
export const MessageReactionRequestSchema = z
  .object({
    emoji: MessageReactionEmojiSchema,
  })
  .meta({ id: 'MessageReactionRequest' });
export type MessageReactionRequest = z.infer<
  typeof MessageReactionRequestSchema
>;

/** The largest page of history. */
export const MESSAGE_PAGE_MAX = 100;

// No `.meta({ id })` here: Nest's Swagger lists the query parameters only
// from an inline object schema, not from a named one (a `$ref`).
export const MessageHistoryQuerySchema = z.object({
  // Messages with a smaller `seq`; without it, the latest ones.
  beforeSeq: SeqSchema.optional(),
  limit: z.coerce.number().int().min(1).max(MESSAGE_PAGE_MAX).default(50),
});
export type MessageHistoryQuery = z.infer<typeof MessageHistoryQuerySchema>;

/**
 * One page of history, oldest first. `hasMore`: there are older messages; ask
 * again with `beforeSeq` = the first message's `seq`. `lastChangeSeq` is the
 * conversation's counter, read in the same database snapshot as the page:
 * `message:sync` from it returns only messages changed after the snapshot, so
 * it catches up with later changes (including replies), but it does not load
 * older pages or replies that already existed in the snapshot — read a root's
 * thread with the replies endpoint.
 */
export const MessagePageSchema = z
  .object({
    messages: z.array(MessageSchema),
    hasMore: z.boolean(),
    lastChangeSeq: SeqSchema,
  })
  .meta({ id: 'MessagePage' });
export type MessagePage = z.infer<typeof MessagePageSchema>;

/**
 * Marks a subscribed thread read up to `lastReadSeq` (KAN-158). The value is
 * clamped to the conversation's current `lastSeq` and never decreases the
 * stored mark; repeating a value is idempotent.
 */
export const MarkThreadReadRequestSchema = z
  .object({
    lastReadSeq: SeqSchema,
  })
  .meta({ id: 'MarkThreadReadRequest' });
export type MarkThreadReadRequest = z.infer<typeof MarkThreadReadRequestSchema>;

/**
 * The current user's state of a thread after a subscription mutation
 * (KAN-158). The same schema as the `thread:state_updated` WebSocket event
 * payload in `@app/shared` (without the ids).
 */
export const ThreadStateSchema = SocketThreadStateSchema;
export type ThreadState = z.infer<typeof ThreadStateSchema>;

// Path parameter `/conversations/{id}`.
export const ConversationIdSchema = idSchema;

// Path parameter `/channels/{channelId}`.
export const ChannelIdSchema = idSchema;

// Path parameter `/groups/{groupId}`.
export const GroupIdSchema = idSchema;
