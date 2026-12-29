import {
  SendMessagePayloadSchema,
  SyncMessagesPayloadSchema,
  TypingSetPayloadSchema,
  type SendMessageAck,
  type SyncMessagesAck,
} from '@app/shared';
import { MetricsService } from '../monitoring/metrics.service.js';
import { operations } from '../monitoring/request-context.js';
import { WebSocketMetricsInterceptor } from '../monitoring/websocket-monitoring.js';
import { UseInterceptors, Logger, type OnModuleDestroy } from '@nestjs/common';
import { WsAuthenticator } from '@nestjs/authentication';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Subscription } from 'rxjs';
import { SessionEndings } from '../auth/session-endings.js';
import { sessionDeadline } from '../auth/session-lifetime.js';
import { DrizzleSessionStore } from '../auth/session.store.js';
import { ChannelsService } from '../conversations/channels.service.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import {
  MessagesService,
  type SendMessageResult,
} from '../conversations/messages.service.js';
import { describeDatabaseError } from '../database/database-error.js';
import {
  PROJECT_ROOM_RECONCILE_RETRY_MS,
  ProjectRoomsService,
} from './project-rooms.js';
import { RealtimeRooms } from './realtime-rooms.js';
import { chatRoom, projectRoom, sessionRoom, userRoom } from './rooms.js';
import { authenticateHandshake } from './socket-auth.js';
import {
  MAX_TYPING_BUCKETS_PER_SOCKET,
  MESSAGE_SEND_RATE_LIMIT,
  TYPING_RATE_LIMIT,
  TokenBucket,
  monotonicNowMs,
  type TokenBucketResult,
} from './socket-rate-limit.js';
import type { AppServer, AppSocket } from './socket.types.js';

/** `setTimeout` fires at once for a delay above 2³¹ − 1 ms (~24.8 days). */
export const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
/** The database did not answer a session check: try again after this. */
export const RETRY_CHECK_MS = 60_000;

/**
 * The socket.io server on the API's HTTP port, path `/socket.io`
 * (ADR-0018). It closes sockets whose session ended and carries the
 * messages of conversations (KAN-96, ADR-0019).
 *
 * Every socket belongs to a signed-in user: the handshake middleware refuses
 * anyone else, so handlers can rely on `socket.data`. Incoming events are
 * also checked by the global guard (ADR-0013): after the session ends, an
 * event gets `exception` instead of its ack.
 */
// Only the `websocket` transport: long-polling needs sticky sessions with
// several instances (https://socket.io/docs/v4/using-multiple-nodes/), so the
// client connects with `transports: ['websocket']` (ADR-0018).
@UseInterceptors(WebSocketMetricsInterceptor)
@WebSocketGateway({ transports: ['websocket'] })
export class RealtimeGateway
  implements
    OnGatewayInit<AppServer>,
    OnGatewayConnection<AppSocket>,
    OnGatewayDisconnect<AppSocket>,
    OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  /** The next session check of each socket on this instance, by socket id. */
  private readonly timers = new Map<string, NodeJS.Timeout>();
  /** Sockets waiting to retry their project rooms after a database error. */
  private readonly projectRoomTimers = new Map<string, NodeJS.Timeout>();
  /** `message:send` token buckets, one per socket on this instance (KAN-172). */
  private readonly messageLimits = new Map<string, TokenBucket>();
  /** `typing:set` token buckets, per socket and conversation (KAN-172). */
  private readonly typingLimits = new Map<string, Map<string, TokenBucket>>();
  private subscription?: Subscription;
  /**
   * Resolves when the socket is in the rooms of its conversations, by socket
   * id. Nest takes events as soon as `handleConnection()` starts, so every
   * handler waits for it: a message sent before would miss the answers to it
   * from the other tabs.
   */
  private readonly ready = new Map<string, Promise<void>>();
  /** Set on shutdown: a check that finishes later schedules nothing. */
  private destroyed = false;

  constructor(
    private readonly wsAuth: WsAuthenticator,
    private readonly sessions: DrizzleSessionStore,
    private readonly endings: SessionEndings,
    private readonly rooms: RealtimeRooms,
    private readonly projectRooms: ProjectRoomsService,
    private readonly conversations: ConversationsService,
    private readonly channels: ChannelsService,
    private readonly messages: MessagesService,
    private readonly metrics: MetricsService,
  ) {}

  afterInit(server: AppServer): void {
    this.rooms.attach(server);

    // Middleware only finds out who the user is. Rooms are joined on
    // `connection`: until the middleware is done, the socket is not in
    // `namespace.sockets`, and `disconnectSockets()` would miss it (ADR-0011).
    server.use((socket, next) => {
      void authenticateHandshake(this.wsAuth, socket).then((result) => {
        if (result.ok) {
          socket.data = result.data;
          next();
        } else {
          this.metrics.handshakeErrors.inc({ reason: result.error });
          next(new Error(result.error));
        }
      });
    });

    // A deleted session closes its sockets on every instance. The store
    // publishes after the DELETE, so a client that reconnects at once no
    // longer has a session.
    this.subscription = this.endings.ended$.subscribe((ended) => {
      const room =
        'sessionId' in ended
          ? sessionRoom(ended.sessionId)
          : userRoom(ended.userId);
      // The Redis adapter only publishes `disconnectSockets()`, even for
      // this instance's sockets, which close when the message comes back.
      // So the sockets here are closed directly first: while Redis is
      // down, a sign-out still closes them.
      server.local.in(room).disconnectSockets(true);
      server.in(room).disconnectSockets(true);
    });
  }

  async handleConnection(socket: AppSocket): Promise<void> {
    this.metrics.connections.inc();
    this.metrics.sockets.inc();
    // Before the first `await` and before Nest binds the event handlers:
    // an over-limit event must be refused before the global guard reads the
    // session and user from the database.
    this.installRateLimitMiddleware(socket);
    // Set before the first `await`: events may come right after this call.
    const ready = this.joinRooms(socket);
    this.ready.set(socket.id, ready);
    await ready;
    // Project rooms are not part of chat readiness: a slow membership read
    // must not hold up message handlers or the session check. The join
    // schedules its own retry when the database is unavailable.
    void this.joinProjectRooms(socket);
    // Checked again after joining: a sign-out between the handshake and the
    // join called `disconnectSockets()` before this socket was in the room
    // (ADR-0013, "WebSocket после выхода").
    await this.checkSession(socket);
  }

  handleDisconnect(socket: AppSocket): void {
    this.clearTimer(socket.id);
    this.clearProjectRoomTimer(socket.id);
    this.ready.delete(socket.id);
    this.messageLimits.delete(socket.id);
    this.typingLimits.delete(socket.id);
    this.metrics.disconnections.inc();
    this.metrics.sockets.dec();
  }

  /**
   * Saves the message and sends it as `message:new` to the conversation's
   * room, except this socket: it gets the ack. A retry with the same
   * `clientId` sends the saved message again: the first try may have failed
   * before its broadcast (ADR-0011). One socket's sends are handled one at a
   * time, in order (`IO_ADAPTER_OPTIONS` in redis-io.adapter.ts).
   *
   * Each socket has an in-memory token bucket (10 in a burst, then 1/sec,
   * KAN-172), enforced by the per-socket middleware before Nest's global
   * guard and this handler. A refused send reads no database rows and saves
   * and broadcasts nothing. A retry with the same `clientId` after
   * `retryAfterMs` goes through the same idempotency as any other retry.
   */
  @SubscribeMessage('message:send')
  async sendMessage(
    @ConnectedSocket() socket: AppSocket,
    @MessageBody() body: unknown,
  ): Promise<SendMessageAck> {
    await this.ready.get(socket.id);
    if (!socket.connected || this.destroyed) {
      return { ok: false, error: 'unavailable' };
    }
    const payload = SendMessagePayloadSchema.safeParse(body);
    if (!payload.success) return { ok: false, error: 'invalid_payload' };
    let result: SendMessageResult;
    try {
      result = await this.messages.sendWithKind(
        socket.data.userId,
        payload.data,
      );
    } catch (err) {
      this.logger.warn(`message:send failed: ${describeDatabaseError(err)}`);
      return { ok: false, error: 'unavailable' };
    }
    if (!result.ok) return result;
    // In a self chat (“Избранное”, KAN-108) the sender is the only recipient,
    // so the sender’s own room covers their other tabs even if the chat room
    // subscription was lost or a delayed leave arrived. Only the conversation
    // room is used for other kinds: a socket removed from the room meanwhile
    // must not get the event through its user room. The kind comes from the
    // save itself, so delivery never waits for another database read. The
    // sending socket is excluded: it gets the message in the ack. RealtimeRooms
    // also personalizes a retried message with reactions and thread state per
    // recipient.
    this.rooms.emitNewMessage(result.message.conversationId, result.message, {
      selfUserId:
        result.conversationKind === 'self' ? socket.data.userId : undefined,
      excludeSocketId: socket.id,
      reactionUsersByEmoji: result.reactionUsersByEmoji,
      threadStatesByUser: result.threadStatesByUser,
    });
    return { ok: true, message: result.message };
  }

  /** What changed in a conversation since the client's number (ADR-0011). */
  @SubscribeMessage('message:sync')
  async syncMessages(
    @ConnectedSocket() socket: AppSocket,
    @MessageBody() body: unknown,
  ): Promise<SyncMessagesAck> {
    await this.ready.get(socket.id);
    const payload = SyncMessagesPayloadSchema.safeParse(body);
    if (!payload.success) return { ok: false, error: 'invalid_payload' };
    try {
      return await this.messages.sync(socket.data.userId, payload.data);
    } catch (err) {
      this.logger.warn(`message:sync failed: ${describeDatabaseError(err)}`);
      return { ok: false, error: 'unavailable' };
    }
  }

  /**
   * Announces whether the user is typing in a conversation or in one of its
   * threads (KAN-142, KAN-157). Fire-and-forget: no ack, accepted or
   * rejected. Ephemeral: no database write, no counters, not in
   * `message:sync`. Access and the optional thread root are checked in the
   * database like `message:send`; only after they pass does `typing:changed`
   * go to the other sockets in the conversation room (broadcast by the Redis
   * adapter to every instance) with the same `parentId` — `null` for the main
   * feed, a root message id for a thread. There is no separate thread room:
   * clients filter the event by the thread they show.
   *
   * Throttled per socket and conversation (2 in a burst, then 1 per 2 sec,
   * KAN-172) by the per-socket middleware before the global guard and access
   * check: excess events are dropped silently without database reads.
   */
  @SubscribeMessage('typing:set')
  async setTyping(
    @ConnectedSocket() socket: AppSocket,
    @MessageBody() body: unknown,
  ): Promise<void> {
    await this.ready.get(socket.id);
    if (!socket.connected || this.destroyed) return;
    const payload = TypingSetPayloadSchema.safeParse(body);
    // No ack: record the outcome in the current event's context.
    const operation = operations.getStore();
    if (!payload.success) {
      if (operation) operation.result = 'rejected';
      return;
    }
    const parentId = payload.data.parentId ?? null;
    let allowed: boolean;
    try {
      allowed = await this.messages.checkTypingAccess(
        socket.data.userId,
        payload.data.conversationId,
        parentId,
      );
    } catch (err) {
      if (operation) operation.result = 'error';
      this.logger.warn(`typing:set failed: ${describeDatabaseError(err)}`);
      return;
    }
    if (!allowed) {
      if (operation) operation.result = 'rejected';
      return;
    }
    socket.to(chatRoom(payload.data.conversationId)).emit('typing:changed', {
      conversationId: payload.data.conversationId,
      userId: socket.data.userId,
      isTyping: payload.data.isTyping,
      parentId,
    });
  }

  onModuleDestroy(): void {
    this.destroyed = true;
    this.subscription?.unsubscribe();
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
    for (const timer of this.projectRoomTimers.values()) {
      clearTimeout(timer);
    }
    this.projectRoomTimers.clear();
    this.messageLimits.clear();
    this.typingLimits.clear();
  }

  /**
   * Socket.IO runs per-socket middleware before Nest's global guard and
   * handler; there is no earlier hook in Nest itself for WebSocket events.
   * Only valid payloads spend tokens, and allowed events still go through
   * the global guard (session and user are read in the database per event).
   * Refused events are not passed to Nest and are counted here because the
   * handler interceptor will not see them.
   */
  private installRateLimitMiddleware(socket: AppSocket): void {
    socket.use((event, next) => {
      const [eventName, ...args] = event;
      if (eventName !== 'message:send' && eventName !== 'typing:set') {
        next();
        return;
      }
      const last = args.at(-1);
      const ack =
        typeof last === 'function'
          ? (last as (response: unknown) => void)
          : undefined;
      const payloadArgs = ack ? args.slice(0, -1) : args;
      const body = payloadArgs.length === 1 ? payloadArgs[0] : payloadArgs;

      // Socket.IO runs middleware for an EVENT packet that follows a
      // DISCONNECT packet too: `connected` is already false and
      // `handleDisconnect()` has already removed the buckets. Refuse such
      // events before they can create entries nobody will clean up.
      if (this.destroyed || !socket.connected) {
        this.metrics.events.inc({
          event: eventName,
          result: eventName === 'message:send' ? 'error' : 'rejected',
        });
        if (eventName === 'message:send') {
          ack?.({ ok: false, error: 'unavailable' });
        }
        return;
      }

      if (eventName === 'message:send') {
        if (!SendMessagePayloadSchema.safeParse(body).success) {
          next();
          return;
        }
        const limit = this.takeMessageLimit(socket.id);
        if (!limit.allowed) {
          this.metrics.events.inc({ event: eventName, result: 'rejected' });
          ack?.({
            ok: false,
            error: 'rate_limited',
            retryAfterMs: limit.retryAfterMs,
          });
          return;
        }
        next();
        return;
      }

      const payload = TypingSetPayloadSchema.safeParse(body);
      if (!payload.success) {
        next();
        return;
      }
      if (
        !this.takeTypingLimit(socket.id, payload.data.conversationId)?.allowed
      ) {
        this.metrics.events.inc({ event: eventName, result: 'rejected' });
        return;
      }
      next();
    });
  }

  private takeMessageLimit(socketId: string): TokenBucketResult {
    const now = monotonicNowMs();
    let bucket = this.messageLimits.get(socketId);
    if (!bucket) {
      bucket = new TokenBucket(MESSAGE_SEND_RATE_LIMIT, now);
      this.messageLimits.set(socketId, bucket);
    }
    return bucket.take(now);
  }

  private takeTypingLimit(
    socketId: string,
    conversationId: string,
  ): TokenBucketResult | null {
    const now = monotonicNowMs();
    let buckets = this.typingLimits.get(socketId);
    if (!buckets) {
      buckets = new Map();
      this.typingLimits.set(socketId, buckets);
    }
    let bucket = buckets.get(conversationId);
    if (!bucket) {
      if (buckets.size >= MAX_TYPING_BUCKETS_PER_SOCKET) {
        for (const [id, candidate] of buckets) {
          if (candidate.isFull(now)) {
            buckets.delete(id);
          }
        }
        if (buckets.size >= MAX_TYPING_BUCKETS_PER_SOCKET) {
          return null;
        }
      }
      bucket = new TokenBucket(TYPING_RATE_LIMIT, now);
      buckets.set(conversationId, bucket);
    }
    return bucket.take(now);
  }

  /**
   * Joins the user's rooms and the rooms of their conversations. Never
   * rejects; closes the socket when the conversations cannot be read, so the
   * client reconnects instead of missing messages. Project rooms are joined
   * separately in `handleConnection()`: a database problem there leaves the
   * chat connected and retries the project rooms after a pause, without
   * holding up chat readiness or the session check.
   *
   * The conversations are read after joining `user:<id>`, and read again
   * after joining their rooms, because services move sockets through that
   * room: a conversation opened meanwhile is either in the first read or
   * joined through `user:<id>`; one the user lost meanwhile (left the
   * workspace) is left again here (ADR-0011, "Комнаты").
   */
  private async joinRooms(socket: AppSocket): Promise<void> {
    const { userId, sessionId } = socket.data;
    await socket.join([userRoom(userId), sessionRoom(sessionId)]);
    try {
      const ids = await this.conversations.accessibleIds(userId);
      await socket.join(ids.map(chatRoom));
      const still = new Set(await this.conversations.accessibleIds(userId));
      const lost = ids.filter((id) => !still.has(id));
      // Reconciled through the channel service: it leaves the rooms and
      // re-checks access again, so a membership restored meanwhile does not
      // lose its room to this stale leave (ADR-0020).
      if (lost.length > 0) {
        await this.channels.leaveChannelRooms(userId, lost);
      }
    } catch (err) {
      this.logger.warn(
        `Could not read the conversations of a new socket, closing it: ${describeDatabaseError(err)}`,
      );
      socket.disconnect(true);
    }
  }

  /**
   * Joins the project rooms the user belongs to, re-checking membership
   * after the join (ADR-0020). A failed read leaves this socket out of the
   * project rooms and schedules another check instead of closing the socket,
   * so chat keeps working while the project rooms wait for the database.
   */
  private async joinProjectRooms(socket: AppSocket): Promise<void> {
    if (!socket.connected || this.destroyed) return;
    const { userId } = socket.data;
    let joined: string[] = [];
    try {
      const projectIds = await this.projectRooms.accessibleIds(userId);
      if (!socket.connected || this.destroyed) return;
      joined = projectIds;
      if (projectIds.length > 0) {
        await socket.join(projectIds.map(projectRoom));
      }
      const stillProjects = new Set(
        await this.projectRooms.accessibleIds(userId),
      );
      const lostProjects = projectIds.filter((id) => !stillProjects.has(id));
      if (lostProjects.length > 0) {
        await this.projectRooms.leaveProjectRooms(userId, lostProjects);
      }
    } catch (err) {
      await Promise.allSettled(
        joined.map(async (projectId) => {
          await Promise.resolve(socket.leave(projectRoom(projectId)));
        }),
      );
      this.logger.warn(
        `Could not read the projects of a new socket, retrying in ${PROJECT_ROOM_RECONCILE_RETRY_MS / 1000} s: ${describeDatabaseError(err)}`,
      );
      this.scheduleProjectRoomRetry(socket);
    }
  }

  private scheduleProjectRoomRetry(socket: AppSocket): void {
    if (
      !socket.connected ||
      this.destroyed ||
      this.projectRoomTimers.has(socket.id)
    ) {
      return;
    }
    const timer = setTimeout(() => {
      this.projectRoomTimers.delete(socket.id);
      if (!socket.connected || this.destroyed) return;
      void this.joinProjectRooms(socket);
    }, PROJECT_ROOM_RECONCILE_RETRY_MS);
    timer.unref();
    this.projectRoomTimers.set(socket.id, timer);
  }

  /**
   * Closes the socket when its session is gone or ran out, otherwise checks
   * again when it is due to run out. Expiry has no event, and without this
   * an open socket would get broadcasts for as long as it stays connected
   * (ADR-0013). Requests may extend the idle timeout meanwhile, so at the
   * deadline the session is read again instead of closing the socket. Never
   * rejects: Nest does not handle a rejection from `handleConnection()`.
   */
  private async checkSession(socket: AppSocket): Promise<void> {
    this.clearTimer(socket.id);
    let delay: number;
    try {
      const session = await this.sessions.getSession(socket.data.sessionId);
      const deadline = session ? sessionDeadline(session).getTime() : 0;
      delay = deadline - Date.now();
      if (delay <= 0) {
        socket.disconnect(true);
        return;
      }
    } catch (err) {
      this.logger.warn(
        `Could not check the session of a socket, retrying in ${RETRY_CHECK_MS / 1000} s: ` +
          (err instanceof Error ? err.message : String(err)),
      );
      delay = RETRY_CHECK_MS;
    }
    // It may have disconnected, or the app shut down, while the database
    // answered.
    if (socket.connected && !this.destroyed) {
      const timer = setTimeout(
        () => void this.checkSession(socket),
        Math.min(delay, MAX_TIMER_DELAY_MS),
      );
      this.timers.set(socket.id, timer);
    }
  }

  private clearTimer(socketId: string): void {
    clearTimeout(this.timers.get(socketId));
    this.timers.delete(socketId);
  }

  private clearProjectRoomTimer(socketId: string): void {
    clearTimeout(this.projectRoomTimers.get(socketId));
    this.projectRoomTimers.delete(socketId);
  }
}
