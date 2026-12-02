import { Logger, type OnModuleDestroy } from '@nestjs/common';
import { WsAuthenticator } from '@nestjs/authentication';
import {
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Subscription } from 'rxjs';
import { SessionEndings } from '../auth/session-endings.js';
import { sessionDeadline } from '../auth/session-lifetime.js';
import { DrizzleSessionStore } from '../auth/session.store.js';
import { sessionRoom, userRoom } from './rooms.js';
import { authenticateHandshake } from './socket-auth.js';
import type { AppServer, AppSocket } from './socket.types.js';

/** `setTimeout` fires at once for a delay above 2³¹ − 1 ms (~24.8 days). */
export const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;
/** The database did not answer a session check: try again after this. */
export const RETRY_CHECK_MS = 60_000;

/**
 * The socket.io server on the API's HTTP port, path `/socket.io`
 * (ADR-0018). It only knows who is connected and closes sockets whose
 * session ended; events come in later tasks (direct messages, KAN-96).
 *
 * Every socket belongs to a signed-in user: the handshake middleware refuses
 * anyone else, so handlers can rely on `socket.data`. The global
 * AuthenticationGuard additionally checks the session on every incoming
 * message.
 */
// Only the `websocket` transport: long-polling needs sticky sessions with
// several instances (https://socket.io/docs/v4/using-multiple-nodes/), so the
// client connects with `transports: ['websocket']` (ADR-0018).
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
  private subscription?: Subscription;

  constructor(
    private readonly wsAuth: WsAuthenticator,
    private readonly sessions: DrizzleSessionStore,
    private readonly endings: SessionEndings,
  ) {}

  afterInit(server: AppServer): void {
    // Middleware only finds out who the user is. Rooms are joined on
    // `connection`: until the middleware is done, the socket is not in
    // `namespace.sockets`, and `disconnectSockets()` would miss it (ADR-0011).
    server.use((socket, next) => {
      void authenticateHandshake(this.wsAuth, socket).then((result) => {
        if (result.ok) {
          socket.data = result.data;
          next();
        } else {
          next(new Error(result.error));
        }
      });
    });

    // A deleted session closes its sockets on every instance (the Redis
    // adapter carries `disconnectSockets()`). The store publishes after the
    // DELETE, so a client that reconnects at once no longer has a session.
    this.subscription = this.endings.ended$.subscribe((ended) => {
      const room =
        'sessionId' in ended
          ? sessionRoom(ended.sessionId)
          : userRoom(ended.userId);
      server.in(room).disconnectSockets(true);
    });
  }

  async handleConnection(socket: AppSocket): Promise<void> {
    const { userId, sessionId } = socket.data;
    await socket.join([userRoom(userId), sessionRoom(sessionId)]);
    // Checked again after joining: a sign-out between the handshake and the
    // join called `disconnectSockets()` before this socket was in the room
    // (ADR-0013, "WebSocket после выхода").
    await this.checkSession(socket);
  }

  handleDisconnect(socket: AppSocket): void {
    this.clearTimer(socket.id);
  }

  onModuleDestroy(): void {
    this.subscription?.unsubscribe();
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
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
    // It may have disconnected while the database answered.
    if (socket.connected) {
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
}
