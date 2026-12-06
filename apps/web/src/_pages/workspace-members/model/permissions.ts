import type { AssignableWorkspaceRole, WorkspaceRole } from "./types";

// Кто что делает на странице «Команда и доступ» — строки «Управление участниками»
// из docs/permissions.md. Функции без состояния: их проверяют тестами.

/** Приглашать и отзывать приглашения: Owner и Admin. */
function canManageInvitations(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

/** Назначать роль при приглашении: админа приглашает только Owner. */
function canInviteWithRole(
  role: WorkspaceRole,
  invited: AssignableWorkspaceRole,
): boolean {
  if (role === "owner") return true;

  return role === "admin" && invited === "member";
}

/** Менять роли участников: только Owner. */
function canChangeMemberRole(role: WorkspaceRole): boolean {
  return role === "owner";
}

/** Исключать из пространства: Owner — любого, Admin — только участника. */
function canRemoveMember(role: WorkspaceRole, target: WorkspaceRole): boolean {
  if (role === "owner") return target !== "owner";

  return role === "admin" && target === "member";
}

export {
  canManageInvitations,
  canInviteWithRole,
  canChangeMemberRole,
  canRemoveMember,
};
