export const ROUTES = {
  LANDING: "/",
  LOGIN: "/login",
  REGISTER: "/register",
  /** Страница участников пространства: `/workspace/:slug/members`. */
  workspaceMembers: (slug: string) => `/workspace/${slug}/members`,
} as const;
