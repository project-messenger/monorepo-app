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
  /** Корень проекта: `/:workspaceId/projects/:projectId` (ведёт в канал или на доску). */
  workspaceProject: (workspaceId: string, projectId: string) =>
    `/${workspaceId}/projects/${projectId}`,
  /** Доска задач проекта: `/:workspaceId/projects/:projectId/board`. */
  workspaceProjectBoard: (workspaceId: string, projectId: string) =>
    `/${workspaceId}/projects/${projectId}/board`,
  /** Канал проекта: `/:workspaceId/projects/:projectId/channels/:channelId`. */
  workspaceProjectChannel: (
    workspaceId: string,
    projectId: string,
    channelId: string,
  ) => `/${workspaceId}/projects/${projectId}/channels/${channelId}`,
  /** Настройки GitHub проекта: `/:workspaceId/projects/:projectId/github`. */
  workspaceProjectGithub: (workspaceId: string, projectId: string) =>
    `/${workspaceId}/projects/${projectId}/github`,
  /** Страница создания проекта: `/:workspaceId/projects/new`. */
  workspaceNewProject: (workspaceId: string) => `/${workspaceId}/projects/new`,
  /** Страница переписки: `/:workspaceId/direct-messages/:conversationId`. */
  workspaceDirectMessage: (workspaceId: string, conversationId: string) =>
    `/${workspaceId}/direct-messages/${conversationId}`,
  /** Страница приглашения по ссылке из письма: `/invite/:token`. */
  invite: (token: string) => `/invite/${token}`,
} as const;
