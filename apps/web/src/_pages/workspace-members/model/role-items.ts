import type { AssignableWorkspaceRole, WorkspaceRole } from "./types";
import { WORKSPACE_ROLE_LABELS } from "./labels";
import { canInviteWithRole } from "./permissions";

/** Роль, которую можно назначить приглашением или сменой роли. */
type AssignableRole = AssignableWorkspaceRole;

// Владельца назначают передачей владения, поэтому в списке ролей его нет.
export const ASSIGNABLE_ROLE_ITEMS: {
  value: AssignableRole;
  label: string;
}[] = [
  { value: "member", label: WORKSPACE_ROLE_LABELS.member },
  { value: "admin", label: WORKSPACE_ROLE_LABELS.admin },
];

/**
 * Роли, которые текущий пользователь вправе назначить приглашённому:
 * Admin приглашает только участника, Owner — и админа (docs/permissions.md).
 */
function assignableRoleItemsFor(role: WorkspaceRole) {
  return ASSIGNABLE_ROLE_ITEMS.filter((item) =>
    canInviteWithRole(role, item.value),
  );
}

export { assignableRoleItemsFor };
export type { AssignableRole };
