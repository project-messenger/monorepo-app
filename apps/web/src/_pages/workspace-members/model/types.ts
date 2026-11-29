// Роли Workspace и их правила — docs/permissions.md.
export type WorkspaceRole = "owner" | "admin" | "member";

// Статус присутствия приходит снапшотом в списке участников.
export type MemberPresence = "online" | "offline" | "dnd";

export interface WorkspaceMember {
  id: string;
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  presence: MemberPresence;
  joinedAt: string;
}

export type InvitationStatus = "pending" | "expired" | "accepted";

export interface WorkspaceInvitation {
  id: string;
  email: string;
  role: Exclude<WorkspaceRole, "owner">;
  status: InvitationStatus;
  invitedAt: string;
  expiresAt: string;
}
