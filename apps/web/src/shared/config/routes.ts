// Соглашение об именах: статические пути — константы SCREAMING_SNAKE_CASE,
// пути с параметром — функции camelCase: так параметр виден на месте вызова.
export const ROUTES = {
  LANDING: "/",
  OVERVIEW: "/overview",
  HOME: "/home",
  LOGIN: "/login",
  REGISTER: "/register",
  /** Отдельная страница 403 без привязки к пространству: `/403`. */
  ACCESS_DENIED: "/403",
  /** Экран создания пространства (KAN-61): `/create-workspace`. */
  CREATE_WORKSPACE: "/create-workspace",
  /** Страница участников пространства: `/:workspaceId/members`. */
  workspaceMembers: (workspaceId: string) => `/${workspaceId}/members`,
  /** Страница проекта: `/:workspaceId/projects/:projectId`. */
  workspaceProject: (workspaceId: string, projectId: string) =>
    `/${workspaceId}/projects/${projectId}`,
  /** Список задач проекта: `/:workspaceId/projects/:projectId/tasks` (KAN-119, временно). */
  workspaceProjectTasks: (workspaceId: string, projectId: string) =>
    `/${workspaceId}/projects/${projectId}/tasks`,
  /** Создание отдельной задачи проекта: `/:workspaceId/projects/:projectId/tasks/new` (KAN-119). */
  workspaceProjectNewTask: (workspaceId: string, projectId: string) =>
    `/${workspaceId}/projects/${projectId}/tasks/new`,
  /** Настройки GitHub проекта: `/:workspaceId/projects/:projectId/github`. */
  workspaceProjectGithub: (workspaceId: string, projectId: string) =>
    `/${workspaceId}/projects/${projectId}/github`,
  /** Страница создания проекта: `/:workspaceId/projects/new`. */
  workspaceNewProject: (workspaceId: string) => `/${workspaceId}/projects/new`,
  /** Страница личной переписки: `/:workspaceId/direct-messages/:conversationId`. */
  workspaceDirectMessage: (workspaceId: string, conversationId: string) =>
    `/${workspaceId}/direct-messages/${conversationId}`,
  /** Страница приглашения по ссылке из письма: `/invite/:token`. */
  invite: (token: string) => `/invite/${token}`,
} as const;
