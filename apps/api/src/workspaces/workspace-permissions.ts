import type { WorkspaceRole } from './workspaces.schema.js';

// Who may do what with a workspace: the "Управление пространством" rows of
// the matrix in docs/permissions.md. Plain functions with no database, so the
// rules are tested on their own (workspace-permissions.spec.ts) and the service
// only asks them. KAN-79 adds the rules for members and invitations here.

/** Rename = "Изменение настроек Workspace": Owner and Admin. */
export function canRenameWorkspace(role: WorkspaceRole): boolean {
  return role === 'owner' || role === 'admin';
}

/** Delete: only the Owner. */
export function canDeleteWorkspace(role: WorkspaceRole): boolean {
  return role === 'owner';
}
