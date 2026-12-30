import { MessageIdSchema } from '@app/shared';
import { z } from 'zod';

const NotificationBaseSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});

/**
 * A notification of the current user (KAN-79, KAN-154, KAN-158, KAN-168):
 * - `workspace_invitation`: `data.invitationId` and the workspace to open;
 * - `mention`: the conversation, message and thread root (`null` for a root
 *   message) to navigate to and the message author `{ id, name }`;
 * - `reply`: someone replied to the user's message; the conversation, the new
 *   reply message, its thread root (`null` for a reply in the main feed) and
 *   the reply author `{ id, name }`;
 * - `thread_reply`: a reply in a subscribed thread, with the conversation,
 *   reply, thread root and reply author `{ id, name }`, who is `null` for a
 *   GitHub integration reply.
 * Notifications carry no message text or channel name and grant no access:
 * opening the conversation still checks the user's current access.
 */
export const NotificationSchema = z
  .discriminatedUnion('type', [
    NotificationBaseSchema.extend({
      type: z.literal('workspace_invitation'),
      data: z.object({
        invitationId: z.uuid(),
        workspace: z.object({ id: z.uuid(), name: z.string() }),
      }),
    }),
    NotificationBaseSchema.extend({
      type: z.literal('mention'),
      data: z.object({
        conversationId: z.uuid(),
        messageId: MessageIdSchema,
        rootMessageId: MessageIdSchema.nullable(),
        author: z.object({ id: z.uuid(), name: z.string() }),
      }),
    }),
    NotificationBaseSchema.extend({
      type: z.literal('reply'),
      data: z.object({
        conversationId: z.uuid(),
        messageId: MessageIdSchema,
        rootMessageId: MessageIdSchema.nullable(),
        author: z.object({ id: z.uuid(), name: z.string() }),
      }),
    }),
    NotificationBaseSchema.extend({
      type: z.literal('thread_reply'),
      data: z.object({
        conversationId: z.uuid(),
        messageId: MessageIdSchema,
        rootMessageId: MessageIdSchema,
        author: z
          .object({ id: z.uuid(), name: z.string() })
          .nullable()
          .describe(
            'The reply author; `null` for a GitHub integration reply with no user author.',
          ),
      }),
    }),
  ])
  .meta({ id: 'Notification' });
export type Notification = z.infer<typeof NotificationSchema>;

export const NotificationReadSchema = z
  .object({
    id: z.uuid(),
    readAt: z.iso.datetime(),
  })
  .meta({ id: 'NotificationRead' });
export type NotificationRead = z.infer<typeof NotificationReadSchema>;
