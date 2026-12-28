import type {
  BoardColumn,
  ConversationReadState,
  GithubPullRequestsUpdatedPayload,
  Message,
  NotificationChanged,
  TaskCard,
  TaskDeletedPayload,
  TaskMoveResult,
} from '@app/shared';
import { Injectable, Module } from '@nestjs/common';
import { chatRoom, projectRoom, userRoom } from './rooms.js';
import type { AppServer } from './socket.types.js';

/**
 * Moves the sockets of a user into rooms and out of them, on every backend
 * instance: services call it after a commit that changes who may see a
 * conversation (ADR-0019) or a project board (KAN-121). A separate provider,
 * so a service needs neither the gateway nor socket.io: RealtimeGateway gives
 * it the server when the server starts.
 *
 * The Redis adapter only publishes `socketsJoin()` and `socketsLeave()`,
 * even for this instance's sockets, which move when the message comes back.
 * So the sockets here are moved directly first: while Redis is down, a
 * removal still takes them out of the rooms (the same as for
 * `disconnectSockets()` in the gateway). Moving a socket twice does nothing.
 */
@Injectable()
export class RealtimeRooms {
  private server?: AppServer;

  /** Called by RealtimeGateway in `afterInit`. */
  attach(server: AppServer): void {
    this.server = server;
  }

  /** Every connection of these users joins the rooms. */
  join(userIds: readonly string[], rooms: readonly string[]): void {
    // No server: the app runs without WebSocket (the OpenAPI generator, unit
    // tests). No rooms: nothing to send.
    if (!this.server || userIds.length === 0 || rooms.length === 0) return;
    const from = userIds.map(userRoom);
    this.server.local.in(from).socketsJoin([...rooms]);
    this.server.in(from).socketsJoin([...rooms]);
  }

  /** Every connection of the user leaves the rooms. */
  leave(userId: string, rooms: readonly string[]): void {
    if (!this.server || rooms.length === 0) return;
    const from = userRoom(userId);
    this.server.local.in(from).socketsLeave([...rooms]);
    this.server.in(from).socketsLeave([...rooms]);
  }

  /** Sends a notification change to all the recipient's connections. */
  emitNotificationChanged(userId: string, change: NotificationChanged): void {
    this.server?.to(userRoom(userId)).emit('notification:changed', change);
  }

  /**
   * Sends the user's new read state of a conversation (KAN-150) only to
   * their `user:<userId>` room: every tab and every instance, never to the
   * other participants.
   */
  emitConversationReadUpdated(
    userId: string,
    state: ConversationReadState,
  ): void {
    this.server?.to(userRoom(userId)).emit('conversation:read_updated', state);
  }

  /**
   * Takes every socket out of a room, here and on other instances. Used when
   * a project is deleted (KAN-121).
   */
  clearRoom(room: string): void {
    if (!this.server) return;
    this.server.local.in(room).socketsLeave([room]);
    this.server.in(room).socketsLeave([room]);
  }

  /**
   * Sends `message:new` to every socket in the conversation's room, here and
   * on other instances. System messages have no sending socket to exclude, so
   * services broadcast them with this after the commit (KAN-106).
   */
  emitNewMessage(conversationId: string, message: Message): void {
    if (!this.server) return;
    this.server.to(chatRoom(conversationId)).emit('message:new', message);
  }

  /**
   * Sends `message:updated` after an HTTP edit or soft delete commits
   * (KAN-148, KAN-153). Goes to every socket in the conversation room,
   * including the author's other tabs. A self chat also sends to the owner's
   * user room, like `message:new`, in case its room subscription was lost.
   */
  emitUpdatedMessage(message: Message, selfUserId?: string): void {
    if (!this.server) return;
    const rooms = [chatRoom(message.conversationId)];
    if (selfUserId !== undefined) rooms.push(userRoom(selfUserId));
    this.server.to(rooms).emit('message:updated', message);
  }

  /** Board and task events of a project go to `project:<projectId>`. */
  emitTaskCreated(projectId: string, task: TaskCard): void {
    if (!this.server) return;
    this.server.to(projectRoom(projectId)).emit('task:created', task);
  }

  emitTaskUpdated(projectId: string, task: TaskCard): void {
    if (!this.server) return;
    this.server.to(projectRoom(projectId)).emit('task:updated', task);
  }

  emitTaskArchived(projectId: string, task: TaskCard): void {
    if (!this.server) return;
    this.server.to(projectRoom(projectId)).emit('task:archived', task);
  }

  emitTaskRestored(projectId: string, task: TaskCard): void {
    if (!this.server) return;
    this.server.to(projectRoom(projectId)).emit('task:restored', task);
  }

  emitTaskDeleted(projectId: string, payload: TaskDeletedPayload): void {
    if (!this.server) return;
    this.server.to(projectRoom(projectId)).emit('task:deleted', payload);
  }

  emitTaskMoved(projectId: string, payload: TaskMoveResult): void {
    if (!this.server) return;
    this.server.to(projectRoom(projectId)).emit('task:moved', payload);
  }

  emitBoardColumnsUpdated(
    projectId: string,
    columns: readonly BoardColumn[],
  ): void {
    if (!this.server) return;
    this.server
      .to(projectRoom(projectId))
      .emit('board:columns_updated', [...columns]);
  }

  /**
   * Tells project members that linked PR data changed; the event carries no
   * PR details, only task ids for refetching over HTTP (ADR-0027).
   */
  emitGithubPullRequestsUpdated(
    projectId: string,
    taskIds: readonly string[],
  ): void {
    if (!this.server || taskIds.length === 0) return;
    const payload: GithubPullRequestsUpdatedPayload = {
      taskIds: [...new Set(taskIds)],
    };
    this.server
      .to(projectRoom(projectId))
      .emit('github:pull_requests_updated', payload);
  }
}

/** No imports, so a domain module can import it without a cycle. */
@Module({
  providers: [RealtimeRooms],
  exports: [RealtimeRooms],
})
export class RealtimeRoomsModule {}
