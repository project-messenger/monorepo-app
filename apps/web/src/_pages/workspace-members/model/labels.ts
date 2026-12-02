import type { WorkspaceRole } from "@/shared/api";

// Роли Workspace и их правила — docs/permissions.md.
export const WORKSPACE_ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: "Владелец",
  admin: "Администратор",
  member: "Участник",
};
