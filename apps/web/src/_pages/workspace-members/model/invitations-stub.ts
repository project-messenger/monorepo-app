import type { InviteMemberData } from "./invite-schema";
import type { WorkspaceInvitation } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const INVITATION_TTL_DAYS = 7;

// id и срок действия приглашения назначает бэкенд: пока его нет, заглушка
// повторяет ответ сервера, чтобы клиент не придумывал свои идентификаторы.
let sequence = 0;

export function createInvitation(
  { email, role }: InviteMemberData,
  now: Date = new Date(),
): WorkspaceInvitation {
  sequence += 1;

  return {
    id: `invitation-${sequence}`,
    email,
    role,
    status: "pending",
    invitedAt: now.toISOString(),
    expiresAt: new Date(
      now.getTime() + INVITATION_TTL_DAYS * DAY_MS,
    ).toISOString(),
  };
}
