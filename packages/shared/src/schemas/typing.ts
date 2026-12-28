import { z } from 'zod';

// Typing indicator over WebSocket (KAN-142). Ephemeral: nothing is stored in
// the database and no seq/changeSeq changes, so the events are not part of
// `message:sync`; a repeated or delayed delivery is harmless.
//
// A UUID in lower case, as PostgreSQL returns it (see idSchema in apps/api).
const IdSchema = z.uuid().toLowerCase();

/**
 * `typing:set`: whether the user is typing in the conversation. Fire-and-forget:
 * there is no ack, accepted or rejected. The server checks access like
 * `message:send` (including a read-only DM whose other member has left the
 * workspace).
 */
export const TypingSetPayloadSchema = z.object({
  conversationId: IdSchema,
  isTyping: z.boolean(),
});
export type TypingSetPayload = z.infer<typeof TypingSetPayloadSchema>;

/**
 * `typing:changed`: another socket in the conversation room started or
 * stopped typing. The sender's own socket does not receive it, but the
 * sender's other tabs do with the sender's `userId`, so the client must
 * ignore events whose `userId` is the current user.
 */
export const TypingChangedPayloadSchema = z.object({
  conversationId: IdSchema,
  userId: IdSchema,
  isTyping: z.boolean(),
});
export type TypingChangedPayload = z.infer<
  typeof TypingChangedPayloadSchema
>;
