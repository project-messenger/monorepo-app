import type { AssignableWorkspaceRole } from './members.schema.js';
import type { WorkspaceRole } from './workspaces.schema.js';

// Who may do what with a workspace: the "Управление пространством" rows of
// the matrix in docs/permissions.md. Plain functions with no database, so the
// rules are tested on their own (workspace-permissions.spec.ts) and the service
// only asks them.

/** Rename = "Изменение настроек Workspace": Owner and Admin. */
export function canRenameWorkspace(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin';
}

/** Delete: only the Owner. */
export function canDeleteWorkspace(role: WorkspaceRole): boolean {
  return role === 'owner';
}

// "Управление участниками". `actor` is the role of the one who acts, `target`
// the role of the member they act on.

/**
 * "Назначение и снятие Admin": only the Owner changes roles, and not their own
 * one: the Owner changes only by transferring ownership.
 */
export function canChangeMemberRole(
  actor: WorkspaceRole,
  target: WorkspaceRole,
): boolean {
  return actor === 'owner' && target !== 'owner';
}

/**
 * "Удаление Member / Admin из Workspace": the Owner removes Admins and
 * Members, an Admin removes only Members, a Member removes nobody. Nobody
 * removes the Owner.
 */
export function canRemoveMember(
  actor: WorkspaceRole,
  target: WorkspaceRole,
): boolean {
  if (target === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'admin' && target === 'member';
}

/** Any member except the Owner, who transfers ownership or deletes first. */
export function canLeaveWorkspace(role: WorkspaceRole): boolean {
  return role !== 'owner';
}

/** "Передача владения Workspace": only the Owner. */
export function canTransferOwnership(role: WorkspaceRole): boolean {
  return role === 'owner';
}

// "Приглашение участников" and "Отзыв приглашений".

/** See, cancel and re-send invitations: Owner and Admin. */
export function canManageInvitations(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * The role an invitation gives: the Owner invites Admins and Members, an Admin
 * only Members (an Admin can't make another Admin, docs/permissions.md).
 */
export function canInviteWithRole(
  actor: WorkspaceRole,
  role: AssignableWorkspaceRole,
): boolean {
  if (actor === 'owner') return true;
  return actor === 'admin' && role === 'member';
}
