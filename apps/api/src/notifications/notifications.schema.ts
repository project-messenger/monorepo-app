import { MessageIdSchema } from '@app/shared';
import { z } from 'zod';

const NotificationBaseSchema = z.object({
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});

/**
 * A notification of the current user (KAN-79, KAN-154):
 * - `workspace_invitation`: `data.invitationId` and the workspace to open;
 * - `mention`: the conversation and message to navigate to and the message
 *   author `{ id, name }`. It carries no message text or channel name and
 *   grants no access: opening the conversation still checks the user's
 *   current access (a closed channel may have become inaccessible later).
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
        author: z.object({ id: z.uuid(), name: z.string() }),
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
