// Соглашение об именах: статические пути — константы SCREAMING_SNAKE_CASE,
// пути с параметром — функции camelCase: так параметр виден на месте вызова.
export const ROUTES = {
  LANDING: "/",
  OVERVIEW: "/overview",
  LOGIN: "/login",
  REGISTER: "/register",
  /** Экран создания пространства (KAN-61): `/create-workspace`. */
  CREATE_WORKSPACE: "/create-workspace",
  /** Страница участников пространства: `/:workspaceId/members`. */
  workspaceMembers: (workspaceId: string) => `/${workspaceId}/members`,
  /** Страница создания проекта: `/:workspaceId/projects/new`. */
  workspaceNewProject: (workspaceId: string) => `/${workspaceId}/projects/new`,
  /** Страница личной переписки: `/:workspaceId/direct-messages/:conversationId`. */
  workspaceDirectMessage: (workspaceId: string, conversationId: string) =>
    `/${workspaceId}/direct-messages/${conversationId}`,
} as const;
