import type { InvitationEmailStatus } from "./types";

// Статус доставки письма приглашения — назначает бэкенд.
export const INVITATION_EMAIL_STATUS_LABELS: Record<
  InvitationEmailStatus,
  string
> = {
  sending: "Отправляется",
  sent: "Отправлено",
  failed: "Не отправлено",
};
