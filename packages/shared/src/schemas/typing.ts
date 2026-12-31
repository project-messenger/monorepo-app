import { z } from 'zod';
import { MessageIdSchema } from './message.ts';

// Typing indicator over WebSocket (KAN-142). Ephemeral: nothing is stored in
// the database and no seq/changeSeq changes, so the events are not part of
// `message:sync`; a repeated or delayed delivery is harmless.
//
// A UUID in lower case, as PostgreSQL returns it (see idSchema in apps/api).
const IdSchema = z.uuid().toLowerCase();

/**
 * `typing:set`: whether the user is typing in the conversation or in one of
 * its threads (KAN-157). Fire-and-forget: there is no ack, accepted or
 * rejected. `parentId` is `null` or omitted for the main feed, or the id of
 * a root user/integration message of the conversation for typing in that
 * thread. The server checks access like `message:send` (including a read-only
 * DM whose other member has left the workspace) and checks that `parentId`
 * is a live root message of the same conversation; otherwise the event is
 * ignored.
 */
export const TypingSetPayloadSchema = z.object({
  conversationId: IdSchema,
  isTyping: z.boolean(),
  parentId: MessageIdSchema.nullable().optional(),
});
export type TypingSetPayload = z.infer<typeof TypingSetPayloadSchema>;

/**
 * `typing:changed`: another socket in the conversation room started or
 * stopped typing in the main feed (`parentId: null`) or in one thread. The
 * sender's own socket does not receive it, but the sender's other tabs do
 * with the sender's `userId`, so the client must ignore events whose `userId`
 * is the current user. Clients show the indicator in the main feed only for
 * `parentId: null` and in a thread only for its root id.
 */
export const TypingChangedPayloadSchema = z.object({
  conversationId: IdSchema,
  userId: IdSchema,
  isTyping: z.boolean(),
  parentId: MessageIdSchema.nullable(),
});
export type TypingChangedPayload = z.infer<
  typeof TypingChangedPayloadSchema
>;
