import { canChangeMemberRole, canRemoveMember } from "./permissions";
import type {
  AssignableWorkspaceRole,
  WorkspaceMember,
  WorkspaceRole,
} from "./types";

/**
 * Что можно делать с участником в строке таблицы: правки вычисляются здесь,
 * а не в JSX, чтобы таблица оставалась только разметкой.
 */
type MemberRowAccess = {
  isCurrentUser: boolean;
  /** Роль, которую можно назначить: у владельца и себя — нет. */
  assignableRole: AssignableWorkspaceRole | null;
  canChangeRole: boolean;
  canRemove: boolean;
  /** Показывать селект роли вместо текста: право есть и роль назначаема. */
  hasRoleSelect: boolean;
};

function getMemberRowAccess(props: {
  member: WorkspaceMember;
  currentUserId: string;
  currentUserRole?: WorkspaceRole;
}): MemberRowAccess {
  const { member, currentUserId, currentUserRole } = props;
  const isCurrentUser = member.userId === currentUserId;
  const assignableRole = member.role === "owner" ? null : member.role;
  // Себя из списка не удаляют и роль себе не меняют.
  const canChangeRole =
    !isCurrentUser &&
    currentUserRole !== undefined &&
    canChangeMemberRole(currentUserRole);
  const canRemove =
    !isCurrentUser &&
    currentUserRole !== undefined &&
    canRemoveMember(currentUserRole, member.role);
  const hasRoleSelect = canChangeRole && assignableRole !== null;

  return {
    isCurrentUser,
    assignableRole,
    canChangeRole,
    canRemove,
    hasRoleSelect,
  };
}

export { getMemberRowAccess };
export type { MemberRowAccess };
