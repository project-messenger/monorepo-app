export const ROUTES = {
  LANDING: "/",
  LOGIN: "/login",
  REGISTER: "/register",
  /** Страница участников пространства: `/:workspaceId/members`. */
  workspaceMembers: (workspaceId: string) => `/${workspaceId}/members`,
} as const;
