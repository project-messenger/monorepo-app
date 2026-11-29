import type { WorkspaceInvitation, WorkspaceMember } from "./types";

// Данные из макета KAN-64: бэкенд ещё не подключён.
export const MOCK_MEMBERS: WorkspaceMember[] = [
  {
    id: "member-1",
    userId: "user-1",
    name: "Анна Смирнова",
    email: "anna@orbital.team",
    avatarUrl: null,
    role: "owner",
    presence: "online",
    joinedAt: "2026-01-12T09:00:00.000Z",
  },
  {
    id: "member-2",
    userId: "user-2",
    name: "Максим Волков",
    email: "max@orbital.team",
    avatarUrl: null,
    role: "admin",
    presence: "online",
    joinedAt: "2026-02-03T09:00:00.000Z",
  },
  {
    id: "member-3",
    userId: "user-3",
    name: "Елена Ким",
    email: "elena@orbital.team",
    avatarUrl: null,
    role: "member",
    presence: "offline",
    joinedAt: "2026-03-21T09:00:00.000Z",
  },
  {
    id: "member-4",
    userId: "user-4",
    name: "Илья Орлов",
    email: "ilya@orbital.team",
    avatarUrl: null,
    role: "member",
    presence: "dnd",
    joinedAt: "2026-04-08T09:00:00.000Z",
  },
];

export const MOCK_INVITATIONS: WorkspaceInvitation[] = [
  {
    id: "invitation-1",
    email: "daria@orbital.team",
    role: "member",
    status: "pending",
    invitedAt: "2026-11-28T09:00:00.000Z",
    expiresAt: "2026-12-05T09:00:00.000Z",
  },
];

/** Текущий пользователь по макету — владелец пространства. */
export const MOCK_CURRENT_USER_ID = "user-1";
