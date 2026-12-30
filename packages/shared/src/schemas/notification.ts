import { z } from "zod";
import { MessageIdSchema } from "./message.ts";

const NotificationChangeKindSchema = z.enum(["created", "read", "removed"]);

/**
 * A notification of the recipient was created, marked read or removed. The
 * event goes to all the recipient's connections after the change commits;
 * clients refresh the notifications list over HTTP. `type` matches the
 * notification's `type`: an invitation notification carries `invitationId`, a
 * mention, reply or thread_reply notification carries the conversation,
 * message and thread root to navigate to.
 */
export const NotificationChangedSchema = z.discriminatedUnion("type", [
  z.object({
    kind: NotificationChangeKindSchema,
    type: z.literal("workspace_invitation"),
    // Null when the invitation had no notification row (created before the
    // recipient verified their email); accept/decline still notify open tabs
    // to refresh the invitation list.
    notificationId: z.uuid().nullable(),
    invitationId: z.uuid(),
  }),
  z.object({
    kind: NotificationChangeKindSchema,
    type: z.literal("mention"),
    notificationId: z.uuid(),
    conversationId: z.uuid(),
    messageId: MessageIdSchema,
    // The thread root when the mention is in a reply; `null` for a root
    // message in the main feed.
    rootMessageId: MessageIdSchema.nullable(),
  }),
  z.object({
    kind: NotificationChangeKindSchema,
    type: z.literal("reply"),
    notificationId: z.uuid(),
    conversationId: z.uuid(),
    messageId: MessageIdSchema,
    // The thread root when the reply is in a thread; `null` for a reply in
    // the main feed.
    rootMessageId: MessageIdSchema.nullable(),
  }),
  z.object({
    kind: NotificationChangeKindSchema,
    type: z.literal("thread_reply"),
    notificationId: z.uuid(),
    conversationId: z.uuid(),
    messageId: MessageIdSchema,
    rootMessageId: MessageIdSchema,
  }),
]);
export type NotificationChanged = z.infer<typeof NotificationChangedSchema>;
