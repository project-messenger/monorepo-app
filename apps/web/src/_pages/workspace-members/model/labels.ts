import type { MemberPresence, WorkspaceRole } from "./types";

export const WORKSPACE_ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Владелец",
  admin: "Администратор",
  member: "Участник",
};

/** Подписи статусов: online — зелёный, offline — приглушённый, dnd — предупреждающий. */
export const MEMBER_PRESENCE_LABELS: Record<MemberPresence, string> = {
  online: "В сети",
  offline: "Не в сети",
  dnd: "Не беспокоить",
};

export const MEMBER_PRESENCE_CLASSES: Record<MemberPresence, string> = {
  online: "text-primary",
  offline: "text-muted-foreground",
  dnd: "text-warning-foreground",
};
