import type {
  BoardColumn,
  ConversationReadState,
  GithubPullRequestsUpdatedPayload,
  Message,
  MessageReactionEmoji,
  MessagePinnedPayload,
  MessageUnpinnedPayload,
  NotificationChanged,
  TaskCard,
  TaskDeletedPayload,
  TaskMoveResult,
  ThreadState,
  ThreadStateUpdatedPayload,
} from '@app/shared';
import { Injectable, Logger, Module } from '@nestjs/common';
import { chatRoom, projectRoom, userRoom } from './rooms.js';
import type { AppServer } from './socket.types.js';

type ListedSocket = Awaited<ReturnType<AppServer['fetchSockets']>>[number];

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
  private readonly logger = new Logger(RealtimeRooms.name);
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
   * Sends `message:pinned` to every socket in the conversation room, here and
   * on other instances (KAN-152). Clients refetch the pinned list over HTTP.
   */
  emitMessagePinned(payload: MessagePinnedPayload): void {
    this.server
      ?.to(chatRoom(payload.conversationId))
      .emit('message:pinned', payload);
  }

  /**
   * Sends `message:unpinned` to every socket in the conversation room, here
   * and on other instances (KAN-152), including when soft deletion removed
   * the pin.
   */
  emitMessageUnpinned(payload: MessageUnpinnedPayload): void {
    this.server
      ?.to(chatRoom(payload.conversationId))
      .emit('message:unpinned', payload);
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
   * Sends the user's new state of a thread (KAN-158) only to their
   * `user:<userId>` room: every tab and every instance, never to the other
   * participants. There is no thread room (ADR-0011, ADR-0031).
   */
  emitThreadStateUpdated(
    userId: string,
    payload: ThreadStateUpdatedPayload,
  ): void {
    this.server?.to(userRoom(userId)).emit('thread:state_updated', payload);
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
   * on other instances. System and integration messages have no sending socket
   * to exclude, so their services call this with only the id and message
   * (KAN-106). A user send passes the sending socket id to exclude it (it got
   * the ack), the owner's id for a self chat, and — when a retry returns a
   * message that already has reactions or its root has thread subscribers —
   * the reactor ids per emoji and the subscribers' thread states, so each
   * recipient gets its own `reactedByMe`, `threadSubscribed` and
   * `threadUnreadCount` (KAN-151, KAN-158).
   */
  emitNewMessage(
    conversationId: string,
    message: Message,
    options: {
      selfUserId?: string;
      excludeSocketId?: string;
      reactionUsersByEmoji?: ReadonlyMap<
        MessageReactionEmoji,
        ReadonlySet<string>
      >;
      threadStatesByUser?: ReadonlyMap<string, ThreadState>;
    } = {},
  ): void {
    if (!this.server) return;
    const rooms = [chatRoom(conversationId)];
    if (options.selfUserId !== undefined)
      rooms.push(userRoom(options.selfUserId));
    const hasThreadStates =
      options.threadStatesByUser !== undefined &&
      options.threadStatesByUser.size > 0;
    if (options.reactionUsersByEmoji !== undefined || hasThreadStates) {
      void this.emitPersonalizedMessage(
        this.server,
        'message:new',
        rooms,
        message,
        options.reactionUsersByEmoji,
        options.threadStatesByUser,
        options.excludeSocketId,
      );
      return;
    }
    const target = this.server.to(rooms);
    const delivery =
      options.excludeSocketId === undefined
        ? target
        : target.except(options.excludeSocketId);
    delivery.emit('message:new', message);
  }

  /**
   * Sends `message:updated` after an HTTP edit, soft delete or reaction
   * change commits (KAN-148, KAN-153, KAN-151). Goes to every socket in the
   * conversation room, including the author's other tabs. A self chat also
   * sends to the owner's user room, like `message:new`, in case its room
   * subscription was lost.
   *
   * Reactions carry `reactedByMe`, which depends on the recipient, and a root
   * carries viewer-dependent `threadSubscribed`/`threadUnreadCount`, while
   * the HTTP mutation and the DB hold only one viewer's view. When the message
   * has reactions or its root has thread subscribers, services pass the
   * reactor ids per emoji and the subscribers' thread states: every socket in
   * the rooms gets the same `Message` with its own fields (KAN-151, ADR-0028,
   * KAN-158). `fetchSockets()` finds sockets on every instance through the
   * Redis adapter and returns their plain `data.userId`. Without reactions or
   * subscribers there is nothing personal, so the plain room broadcast stays.
   */
  emitUpdatedMessage(
    message: Message,
    selfUserId?: string,
    reactionUsersByEmoji?: ReadonlyMap<
      MessageReactionEmoji,
      ReadonlySet<string>
    >,
    threadStatesByUser?: ReadonlyMap<string, ThreadState>,
  ): void {
    if (!this.server) return;
    const rooms = [chatRoom(message.conversationId)];
    if (selfUserId !== undefined) rooms.push(userRoom(selfUserId));
    const hasThreadStates =
      threadStatesByUser !== undefined && threadStatesByUser.size > 0;
    if (reactionUsersByEmoji === undefined && !hasThreadStates) {
      this.server.to(rooms).emit('message:updated', message);
      return;
    }
    void this.emitPersonalizedMessage(
      this.server,
      'message:updated',
      rooms,
      message,
      reactionUsersByEmoji,
      threadStatesByUser,
    );
  }

  private async emitPersonalizedMessage(
    server: AppServer,
    event: 'message:new' | 'message:updated',
    rooms: readonly string[],
    message: Message,
    reactionUsersByEmoji:
      ReadonlyMap<MessageReactionEmoji, ReadonlySet<string>> | undefined,
    threadStatesByUser: ReadonlyMap<string, ThreadState> | undefined,
    excludeSocketId?: string,
  ): Promise<void> {
    const delivered = new Set<string>();
    // Local sockets do not need the Redis adapter: deliver to them first, so
    // a slow or failed inter-server lookup neither holds them up nor drops
    // their events. Then fetch again across instances; already delivered
    // local sockets are skipped by id.
    try {
      const localTarget = server.local.in([...rooms]);
      const localSockets = await (
        excludeSocketId === undefined
          ? localTarget
          : localTarget.except(excludeSocketId)
      ).fetchSockets();
      this.emitPersonalizedTo(
        event,
        localSockets,
        delivered,
        message,
        reactionUsersByEmoji,
        threadStatesByUser,
      );
    } catch (err) {
      this.logPersonalizedFailure(event, 'local', err);
    }
    try {
      const target = server.in([...rooms]);
      const sockets = await (
        excludeSocketId === undefined ? target : target.except(excludeSocketId)
      ).fetchSockets();
      this.emitPersonalizedTo(
        event,
        sockets,
        delivered,
        message,
        reactionUsersByEmoji,
        threadStatesByUser,
      );
    } catch (err) {
      this.logPersonalizedFailure(event, 'remote', err);
    }
  }

  private emitPersonalizedTo(
    event: 'message:new' | 'message:updated',
    sockets: readonly ListedSocket[],
    delivered: Set<string>,
    message: Message,
    reactionUsersByEmoji:
      ReadonlyMap<MessageReactionEmoji, ReadonlySet<string>> | undefined,
    threadStatesByUser: ReadonlyMap<string, ThreadState> | undefined,
  ): void {
    const byViewer = new Map<string, Message>();
    for (const socket of sockets) {
      if (delivered.has(socket.id)) continue;
      delivered.add(socket.id);
      const viewerId = socket.data.userId;
      let personalized = byViewer.get(viewerId);
      if (personalized === undefined) {
        const thread = threadStatesByUser?.get(viewerId);
        personalized = {
          ...message,
          reactions:
            reactionUsersByEmoji === undefined
              ? message.reactions
              : message.reactions.map((reaction) => ({
                  ...reaction,
                  reactedByMe:
                    reactionUsersByEmoji.get(reaction.emoji)?.has(viewerId) ??
                    false,
                })),
          ...(threadStatesByUser === undefined
            ? {}
            : {
                threadSubscribed: thread?.subscribed ?? false,
                threadUnreadCount: thread?.unreadCount ?? 0,
              }),
        };
        byViewer.set(viewerId, personalized);
      }
      if (event === 'message:new') {
        socket.emit('message:new', personalized);
      } else {
        socket.emit('message:updated', personalized);
      }
    }
  }

  private logPersonalizedFailure(
    event: 'message:new' | 'message:updated',
    scope: 'local' | 'remote',
    err: unknown,
  ): void {
    // The mutation is already committed; a failed delivery is recovered by
    // `message:sync` on reconnect, so never turn it into an unhandled
    // rejection or fail the HTTP response.
    this.logger.warn(
      `${event} ${scope} delivery failed: ${err instanceof Error ? err.name : 'unknown'}`,
    );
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
