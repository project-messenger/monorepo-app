import { MessageSchema as SocketMessageSchema, SeqSchema } from '@app/shared';
import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';

/** Kinds of conversation (ADR-0019). Only direct messages so far. */
export const ConversationKindSchema = z
  .enum(['dm'])
  .meta({ id: 'ConversationKind' });
export type ConversationKind = z.infer<typeof ConversationKindSchema>;

/**
 * A message, the same object as in the `message:new` event of @app/shared:
 * the schema is imported, not repeated, so HTTP and WebSocket can't drift.
 */
export const MessageSchema = SocketMessageSchema.meta({ id: 'Message' });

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
    // null until the first message.
    lastMessageAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'DirectMessage' });
export type DirectMessage = z.infer<typeof DirectMessageSchema>;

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
 * after the first page, `message:sync` from it catches up with the rest.
 */
export const MessagePageSchema = z
  .object({
    messages: z.array(MessageSchema),
    hasMore: z.boolean(),
    lastChangeSeq: SeqSchema,
  })
  .meta({ id: 'MessagePage' });
export type MessagePage = z.infer<typeof MessagePageSchema>;

// Path parameter `/conversations/{id}`.
export const ConversationIdSchema = idSchema;
