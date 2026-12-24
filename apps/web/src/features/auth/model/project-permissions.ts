import type { WorkspaceRole } from "@/shared/api";

/** Роли, которым разрешено создавать проект: Owner и Admin; Member — нет («Создание проектов», docs/permissions.md). */
const PROJECT_CREATE_ALLOWED_ROLES: readonly WorkspaceRole[] = [
  "owner",
  "admin",
];

/** Создать проект вправе Owner и Admin; Member — нет («Создание проектов», docs/permissions.md). */
function canCreateProject(role: WorkspaceRole | undefined): boolean {
  return role !== undefined && PROJECT_CREATE_ALLOWED_ROLES.includes(role);
}

export { PROJECT_CREATE_ALLOWED_ROLES, canCreateProject };
