import { z } from "zod";
import { MessageIdSchema, SeqSchema } from "./message.ts";

/**
 * The current user's state of one thread (KAN-158). A subscription exists
 * only after an explicit subscribe action. `lastReadSeq` is the subscriber's
 * high-water mark of read replies in the thread (`null` when not subscribed);
 * `unreadCount` counts live replies of the root written by another user with
 * `seq > lastReadSeq`, and is `0` when not subscribed. Thread replies never
 * affect the conversation's `unreadCount`, `mentionCount` or
 * `firstUnreadSeq`.
 */
export const ThreadStateSchema = z
  .object({
    subscribed: z.boolean(),
    lastReadSeq: SeqSchema.nullable(),
    unreadCount: z.number().int().min(0),
  })
  .meta({ id: "ThreadState" });
export type ThreadState = z.infer<typeof ThreadStateSchema>;

/**
 * The current user's thread state changed (KAN-158): after subscribing,
 * unsubscribing or marking the thread read over HTTP, or when a new or
 * deleted reply changed the subscriber's `unreadCount`. Sent only to the
 * user's `user:<userId>` room (all tabs and instances).
 */
export const ThreadStateUpdatedPayloadSchema = ThreadStateSchema.extend({
  conversationId: z.uuid(),
  rootMessageId: MessageIdSchema,
}).meta({ id: "ThreadStateUpdatedPayload" });
export type ThreadStateUpdatedPayload = z.infer<
  typeof ThreadStateUpdatedPayloadSchema
>;
