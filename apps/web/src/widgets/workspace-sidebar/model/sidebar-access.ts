import type { WorkspaceRole } from "@/shared/api";

// Создавать проекты могут только владелец и администратор пространства (docs/permissions.md).
function canCreateProject(role: WorkspaceRole | undefined): boolean {
  return role === "owner" || role === "admin";
}

export { canCreateProject };
