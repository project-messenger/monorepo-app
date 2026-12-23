import { z } from 'zod';

export const NotificationChangedSchema = z.object({
  kind: z.enum(['created', 'read', 'removed']),
  invitationId: z.uuid(),
});
export type NotificationChanged = z.infer<typeof NotificationChangedSchema>;
