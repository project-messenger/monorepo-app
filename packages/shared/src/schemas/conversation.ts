import { z } from "zod";
import { SeqSchema } from "./message.ts";

/**
 * The current user's read state of one conversation (KAN-150). `lastReadSeq`
 * is the member's high-water mark; a conversation has no per-message read
 * receipts. `unreadCount` counts live root user and integration messages with
 * `seq > lastReadSeq` that the user did not write (system messages, thread
 * replies and own messages are excluded). `mentionCount` counts those unread
 * messages that mention the user; self-mentions are not counted because an
 * own message is not unread. `firstUnreadSeq` is the smallest unread `seq`, or
 * `null` when `unreadCount` is 0 (also the flag that there is no unread).
 */
export const ConversationReadStateSchema = z
  .object({
    conversationId: z.uuid(),
    lastReadSeq: SeqSchema,
    unreadCount: z.number().int().min(0),
    mentionCount: z.number().int().min(0),
    firstUnreadSeq: SeqSchema.nullable(),
  })
  .meta({ id: "ConversationReadState" });
export type ConversationReadState = z.infer<
  typeof ConversationReadStateSchema
>;
