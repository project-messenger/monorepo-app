import { Logger } from '@nestjs/common';
import type { WsAuthenticator } from '@nestjs/authentication';
import { SessionEndings } from '../auth/session-endings.js';
import { SESSION_IDLE_TTL_MS } from '../auth/session-lifetime.js';
import type { DrizzleSessionStore } from '../auth/session.store.js';
import {
  MAX_TIMER_DELAY_MS,
  RealtimeGateway,
  RETRY_CHECK_MS,
} from './realtime.gateway.js';
import type { AppServer, AppSocket } from './socket.types.js';

// socket.io, the package and the database are fakes: a real handshake,
// rooms and sign-out go through test/realtime.e2e-spec.ts. Here — the
// decisions: who gets in, which room is closed, when a session is checked.
describe('RealtimeGateway', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const HOUR = 60 * 60 * 1000;
  const getSession = vi.fn();
  const authenticateConnection = vi.fn();
  let endings: SessionEndings;
  let gateway: RealtimeGateway;
  let server: ReturnType<typeof fakeServer>;

  function fakeServer() {
    const disconnectSockets = vi.fn();
    const disconnectLocalSockets = vi.fn();
    const fake = {
      middleware: undefined as
        ((socket: AppSocket, next: (err?: Error) => void) => void) | undefined,
      use: vi.fn((fn: typeof fake.middleware) => {
        fake.middleware = fn;
      }),
      in: vi.fn(() => ({ disconnectSockets })),
      /** This instance only, without Redis. */
      local: {
        in: vi.fn(() => ({ disconnectSockets: disconnectLocalSockets })),
      },
      disconnectSockets,
      disconnectLocalSockets,
    };
    return fake;
  }

  function fakeSocket() {
    const socket = {
      id: 'socket-1',
      handshake: { headers: {} },
      data: { userId: 'user-1', sessionId: 'session-1' },
      connected: true,
      join: vi.fn(() => Promise.resolve()),
      disconnect: vi.fn(() => {
        socket.connected = false;
      }),
    };
    return socket;
  }

  /** A session that runs out (idle timeout) `ms` from now. */
  function sessionEndingIn(ms: number) {
    return {
      id: 'session-1',
      userId: 'user-1',
      expiresAt: new Date(now.getTime() + 30 * 24 * HOUR),
      lastActiveAt: new Date(now.getTime() + ms - SESSION_IDLE_TTL_MS),
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now });
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    endings = new SessionEndings();
    gateway = new RealtimeGateway(
      { authenticateConnection } as unknown as WsAuthenticator,
      { getSession } as unknown as DrizzleSessionStore,
      endings,
    );
    server = fakeServer();
    gateway.afterInit(server as unknown as AppServer);
  });

  afterEach(() => {
    gateway.onModuleDestroy();
    vi.useRealTimers();
  });

  describe('handshake middleware', () => {
    async function runMiddleware(socket: ReturnType<typeof fakeSocket>) {
      const next = vi.fn();
      server.middleware?.(socket as unknown as AppSocket, next);
      await vi.waitFor(() => expect(next).toHaveBeenCalled());
      return next;
    }

    it('lets a signed-in user in and keeps who it is on socket.data', async () => {
      authenticateConnection.mockResolvedValue({
        user: {},
        session: { id: 'session-2', userId: 'user-2' },
      });
      const socket = fakeSocket();

      const next = await runMiddleware(socket);

      expect(next).toHaveBeenCalledWith();
      expect(socket.data).toStrictEqual({
        userId: 'user-2',
        sessionId: 'session-2',
      });
    });

    it('refuses a socket without a session with `unauthorized`', async () => {
      authenticateConnection.mockImplementation(
        (client: { close: (code: number) => void }) => {
          client.close(1008);
          return Promise.resolve(null);
        },
      );

      const next = await runMiddleware(fakeSocket());

      expect(next).toHaveBeenCalledWith(new Error('unauthorized'));
    });
  });

  describe('connection', () => {
    it('joins the user and session rooms', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      const socket = fakeSocket();

      await gateway.handleConnection(socket as unknown as AppSocket);

      expect(socket.join).toHaveBeenCalledWith([
        'user:user-1',
        'session:session-1',
      ]);
      expect(socket.disconnect).not.toHaveBeenCalled();
    });

    it('closes the socket when the session ended before it joined the rooms', async () => {
      getSession.mockResolvedValue(undefined);
      const socket = fakeSocket();

      await gateway.handleConnection(socket as unknown as AppSocket);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });
  });

  describe('session expiry', () => {
    it('closes the socket when its session runs out', async () => {
      getSession.mockResolvedValueOnce(sessionEndingIn(HOUR));
      const socket = fakeSocket();
      await gateway.handleConnection(socket as unknown as AppSocket);
      // At the deadline nothing extended the session: it is read again
      // and is past its deadline now.
      getSession.mockResolvedValueOnce(sessionEndingIn(HOUR));

      await vi.advanceTimersByTimeAsync(HOUR - 1);
      expect(socket.disconnect).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      expect(getSession).toHaveBeenCalledTimes(2);
      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('keeps the socket when a request extended the session meanwhile', async () => {
      getSession.mockResolvedValueOnce(sessionEndingIn(HOUR));
      const socket = fakeSocket();
      await gateway.handleConnection(socket as unknown as AppSocket);
      getSession.mockResolvedValueOnce(sessionEndingIn(3 * HOUR));

      await vi.advanceTimersByTimeAsync(HOUR);

      expect(socket.disconnect).not.toHaveBeenCalled();
      getSession.mockResolvedValueOnce(sessionEndingIn(3 * HOUR));
      await vi.advanceTimersByTimeAsync(2 * HOUR);
      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('waits at most the longest timer delay', async () => {
      getSession.mockResolvedValue(sessionEndingIn(30 * 24 * HOUR));
      const socket = fakeSocket();
      await gateway.handleConnection(socket as unknown as AppSocket);

      await vi.advanceTimersByTimeAsync(MAX_TIMER_DELAY_MS);

      expect(getSession).toHaveBeenCalledTimes(2);
      expect(socket.disconnect).not.toHaveBeenCalled();
    });

    it('retries later when the database does not answer', async () => {
      getSession.mockRejectedValueOnce(new Error('connection refused'));
      const socket = fakeSocket();
      await gateway.handleConnection(socket as unknown as AppSocket);
      getSession.mockResolvedValueOnce(undefined);

      expect(socket.disconnect).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(RETRY_CHECK_MS);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('stops checking a socket once it disconnected', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      const socket = fakeSocket();
      await gateway.handleConnection(socket as unknown as AppSocket);

      gateway.handleDisconnect(socket as unknown as AppSocket);
      await vi.advanceTimersByTimeAsync(2 * HOUR);

      expect(getSession).toHaveBeenCalledTimes(1);
    });

    it('schedules nothing when the app shut down during a check', async () => {
      let answer!: (session: unknown) => void;
      getSession.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      const socket = fakeSocket();
      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );

      gateway.onModuleDestroy();
      await vi.waitFor(() => expect(getSession).toHaveBeenCalled());
      answer(sessionEndingIn(HOUR));
      await connecting;

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('ended sessions', () => {
    it('closes the sockets of a deleted session, here and on other instances', () => {
      endings.publish({ sessionId: 'session-1' });

      expect(server.in).toHaveBeenCalledWith('session:session-1');
      expect(server.disconnectSockets).toHaveBeenCalledWith(true);
      // Directly too: through Redis alone they would stay open while it is down.
      expect(server.local.in).toHaveBeenCalledWith('session:session-1');
      expect(server.disconnectLocalSockets).toHaveBeenCalledWith(true);
    });

    it('closes every socket of a user whose sessions were all deleted', () => {
      endings.publish({ userId: 'user-1' });

      expect(server.in).toHaveBeenCalledWith('user:user-1');
      expect(server.disconnectSockets).toHaveBeenCalledWith(true);
      expect(server.local.in).toHaveBeenCalledWith('user:user-1');
      expect(server.disconnectLocalSockets).toHaveBeenCalledWith(true);
    });
  });
});
