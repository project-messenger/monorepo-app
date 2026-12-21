import { z } from 'zod';

export const NotificationSchema = z
  .object({
    id: z.uuid(),
    type: z.literal('workspace_invitation'),
    data: z.object({
      invitationId: z.uuid(),
      workspace: z.object({ id: z.uuid(), name: z.string() }),
    }),
    createdAt: z.iso.datetime(),
    readAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'Notification' });
export type Notification = z.infer<typeof NotificationSchema>;

export const NotificationReadSchema = NotificationSchema.pick({
  id: true,
  readAt: true,
})
  .extend({ readAt: z.iso.datetime() })
  .meta({ id: 'NotificationRead' });
export type NotificationRead = z.infer<typeof NotificationReadSchema>;
