// Room names are built from ids only (ADR-0011, "Комнаты"). Each prefix is
// its own namespace, so ids from different tables never collide.

/** Every connection of a user: sign-out everywhere, removal, personal events. */
export function userRoom(userId: string): string {
  return `user:${userId}`;
}

/** Connections opened with one session: closed when it ends (ADR-0013). */
export function sessionRoom(sessionId: string): string {
  return `session:${sessionId}`;
}

/**
 * Members of a conversation: `message:new` goes here. Sockets join it on
 * connection and when a direct conversation is opened, and leave it when the
 * user leaves the workspace (ADR-0019).
 */
export function chatRoom(conversationId: string): string {
  return `chat:${conversationId}`;
}

/**
 * Members of a project: task and board events go here (KAN-121). Sockets join
 * it on connection and when added to the project, and leave it with project
 * or workspace membership.
 */
export function projectRoom(projectId: string): string {
  return `project:${projectId}`;
}
