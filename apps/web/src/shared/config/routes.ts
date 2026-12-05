export const ROUTES = {
  LANDING: "/",
  LOGIN: "/login",
  REGISTER: "/register",
  /** Экран создания пространства (KAN-61): `/create-workspace`. */
  CREATE_WORKSPACE: "/create-workspace",
  /** Страница участников пространства: `/:workspaceId/members`. */
  workspaceMembers: (workspaceId: string) => `/${workspaceId}/members`,
} as const;
