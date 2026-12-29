import { z } from "zod";
import { MessageIdSchema } from "./message.ts";

// A UUID in lower case, as PostgreSQL returns it.
const IdSchema = z.uuid().toLowerCase();

/** How many messages one conversation can have pinned at once (KAN-152). */
export const MESSAGE_PIN_LIMIT = 100;

/**
 * `message:pinned`: a message was pinned in a conversation (KAN-152). The
 * event goes to the conversation room; clients refetch the pinned list over
 * HTTP. Pin metadata is not part of `Message`, but a real pin moves the
 * message's `changeSeq` so `message:sync` returns the message.
 */
export const MessagePinnedPayloadSchema = z
  .object({
    conversationId: IdSchema,
    messageId: MessageIdSchema,
    pinnedBy: IdSchema,
    pinnedAt: z.iso.datetime(),
  })
  .meta({ id: "MessagePinnedPayload" });
export type MessagePinnedPayload = z.infer<typeof MessagePinnedPayloadSchema>;

/**
 * `message:unpinned`: a message was unpinned or its pin was removed by soft
 * deletion (KAN-152). Clients refetch the pinned list over HTTP.
 */
export const MessageUnpinnedPayloadSchema = z
  .object({
    conversationId: IdSchema,
    messageId: MessageIdSchema,
  })
  .meta({ id: "MessageUnpinnedPayload" });
export type MessageUnpinnedPayload = z.infer<
  typeof MessageUnpinnedPayloadSchema
>;
