import { MetricsService } from '../monitoring/metrics.service.js';
import type { MockInstance } from 'vitest';
import { Logger } from '@nestjs/common';
import type { WsAuthenticator } from '@nestjs/authentication';
import { SessionEndings } from '../auth/session-endings.js';
import { SESSION_IDLE_TTL_MS } from '../auth/session-lifetime.js';
import type { DrizzleSessionStore } from '../auth/session.store.js';
import type { ChannelsService } from '../conversations/channels.service.js';
import type { ConversationsService } from '../conversations/conversations.service.js';
import type { MessagesService } from '../conversations/messages.service.js';
import type { ProjectRoomsService } from './project-rooms.js';
import { PROJECT_ROOM_RECONCILE_RETRY_MS } from './project-rooms.js';
import { RealtimeRooms } from './realtime-rooms.js';
import {
  MAX_TIMER_DELAY_MS,
  RealtimeGateway,
  RETRY_CHECK_MS,
} from './realtime.gateway.js';
import { MAX_TYPING_BUCKETS_PER_SOCKET } from './socket-rate-limit.js';
import type { AppServer, AppSocket } from './socket.types.js';

// socket.io, the package and the database are fakes: a real handshake,
// rooms and sign-out go through test/realtime.e2e-spec.ts. Here — the
// decisions: who gets in, which room is closed, when a session is checked.
describe('RealtimeGateway', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const HOUR = 60 * 60 * 1000;
  const getSession = vi.fn();
  const authenticateConnection = vi.fn();
  const accessibleIds = vi.fn();
  const projectAccessibleIds = vi.fn();
  const leaveProjectRooms = vi.fn();
  const leaveChannelRooms = vi.fn();
  const sendWithKind = vi.fn();
  const sync = vi.fn();
  const checkTypingAccess = vi.fn();
  let rooms: RealtimeRooms;
  let attach: MockInstance<RealtimeRooms['attach']>;
  let endings: SessionEndings;
  let gateway: RealtimeGateway;
  let metrics: MetricsService;
  let server: ReturnType<typeof fakeServer>;
  let warn: ReturnType<typeof vi.spyOn<Logger, 'warn'>>;

  type FakeMiddleware = (
    event: [string, ...unknown[]],
    next: (err?: Error) => void,
  ) => void;

  function fakeServer() {
    const disconnectSockets = vi.fn();
    const disconnectLocalSockets = vi.fn();
    const broadcast = {
      disconnectSockets,
      emit: vi.fn(),
      except: vi.fn(),
      fetchSockets: vi.fn(() => Promise.resolve([])),
    };
    broadcast.except.mockImplementation(() => broadcast);
    const fake = {
      middleware: undefined as
        ((socket: AppSocket, next: (err?: Error) => void) => void) | undefined,
      use: vi.fn((fn: typeof fake.middleware) => {
        fake.middleware = fn;
      }),
      in: vi.fn(() => broadcast),
      to: vi.fn(() => broadcast),
      /** This instance only, without Redis. */
      local: {
        in: vi.fn(() => ({ disconnectSockets: disconnectLocalSockets })),
      },
      disconnectSockets,
      disconnectLocalSockets,
      broadcast,
    };
    return fake;
  }

  function fakeSocket() {
    const emit = vi.fn();
    const socket = {
      id: 'socket-1',
      handshake: { headers: {} },
      data: { userId: 'user-1', sessionId: 'session-1' },
      connected: true,
      join: vi.fn(() => Promise.resolve()),
      leave: vi.fn(() => Promise.resolve()),
      disconnect: vi.fn(() => {
        socket.connected = false;
      }),
      use: vi.fn((_fn: FakeMiddleware) => undefined),
      /** `socket.to(room).emit()`: everyone in the room except this socket. */
      to: vi.fn(() => ({ emit })),
      emit,
    };
    return socket;
  }

  function runMiddleware(
    socket: ReturnType<typeof fakeSocket>,
    event: [string, ...unknown[]],
  ) {
    const middleware = socket.use.mock.calls[0]?.[0];
    if (!middleware) throw new Error('No socket middleware installed');
    const next = vi.fn<(err?: Error) => void>();
    middleware(event, next);
    return next;
  }

  async function deliverMessage(
    socket: ReturnType<typeof fakeSocket>,
    payload: unknown,
  ) {
    const ack = vi.fn<(answer: unknown) => void>();
    const next = runMiddleware(socket, ['message:send', payload, ack]);
    if (next.mock.calls.length > 0) {
      return gateway.sendMessage(socket as unknown as AppSocket, payload);
    }
    return ack.mock.calls[0]?.[0];
  }

  async function deliverTyping(
    socket: ReturnType<typeof fakeSocket>,
    payload: unknown,
  ): Promise<void> {
    const next = runMiddleware(socket, ['typing:set', payload]);
    if (next.mock.calls.length > 0) {
      await gateway.setTyping(socket as unknown as AppSocket, payload);
    }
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
    warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    accessibleIds.mockResolvedValue([]);
    projectAccessibleIds.mockResolvedValue([]);
    leaveProjectRooms.mockResolvedValue(undefined);
    leaveChannelRooms.mockResolvedValue(undefined);
    endings = new SessionEndings();
    rooms = new RealtimeRooms();
    metrics = new MetricsService();
    attach = vi.spyOn(rooms, 'attach');
    gateway = new RealtimeGateway(
      { authenticateConnection } as unknown as WsAuthenticator,
      { getSession } as unknown as DrizzleSessionStore,
      endings,
      rooms,
      {
        accessibleIds: projectAccessibleIds,
        leaveProjectRooms,
      } as unknown as ProjectRoomsService,
      { accessibleIds } as unknown as ConversationsService,
      { leaveChannelRooms } as unknown as ChannelsService,
      { sendWithKind, sync, checkTypingAccess } as unknown as MessagesService,
      metrics,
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

  it('gives RealtimeRooms the server', () => {
    expect(attach).toHaveBeenCalledWith(server);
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

    it('joins the rooms of the conversations the user may see', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      accessibleIds.mockResolvedValue(['c-1', 'c-2']);
      const socket = fakeSocket();

      await gateway.handleConnection(socket as unknown as AppSocket);

      expect(socket.join).toHaveBeenLastCalledWith(['chat:c-1', 'chat:c-2']);
      expect(socket.leave).not.toHaveBeenCalled();
    });

    it('reconciles a conversation the user lost while joining through the channel service', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      accessibleIds
        .mockResolvedValueOnce(['c-1', 'c-2'])
        .mockResolvedValueOnce(['c-2']);
      const socket = fakeSocket();

      await gateway.handleConnection(socket as unknown as AppSocket);

      expect(leaveChannelRooms).toHaveBeenCalledWith('user-1', ['c-1']);
      expect(leaveChannelRooms).toHaveBeenCalledTimes(1);
      expect(socket.leave).not.toHaveBeenCalled();
    });

    it('closes the socket when its conversations cannot be read', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      accessibleIds.mockRejectedValue(new Error('connection refused'));
      const socket = fakeSocket();

      await gateway.handleConnection(socket as unknown as AppSocket);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });

    it('closes the socket when the session ended before it joined the rooms', async () => {
      getSession.mockResolvedValue(undefined);
      const socket = fakeSocket();

      await gateway.handleConnection(socket as unknown as AppSocket);

      expect(socket.disconnect).toHaveBeenCalledWith(true);
    });
  });

  describe('project rooms', () => {
    async function connected(socket = fakeSocket()) {
      await gateway.handleConnection(socket as unknown as AppSocket);
      await vi.advanceTimersByTimeAsync(0);
      return socket;
    }

    it('joins the rooms of the projects the user belongs to and reconciles a lost project', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      projectAccessibleIds
        .mockResolvedValueOnce(['p-1', 'p-2'])
        .mockResolvedValueOnce(['p-2']);

      const socket = await connected();

      expect(socket.join).toHaveBeenCalledWith(['project:p-1', 'project:p-2']);
      expect(leaveProjectRooms).toHaveBeenCalledWith('user-1', ['p-1']);
    });

    it('does not hold chat readiness or session checks behind the project read', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      accessibleIds.mockResolvedValue(['c-1']);
      projectAccessibleIds.mockReturnValue(new Promise(() => undefined));
      sendWithKind.mockResolvedValue({
        ok: true,
        message: { id: '1' },
        conversationKind: 'dm',
      });
      const socket = fakeSocket();
      const payload = {
        conversationId: '2b0c9f3e-6a52-4a8e-9a43-2c1b0f8f7d11',
        clientId: '8c7e5a1d-3f2b-4c6d-9e8f-1a2b3c4d5e6f',
        text: 'Hello',
      };

      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );
      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );
      await connecting;

      expect(ack).toEqual({ ok: true, message: { id: '1' } });
      expect(sendWithKind).toHaveBeenCalledWith('user-1', payload);
      expect(getSession).toHaveBeenCalledTimes(1);
      expect(socket.disconnect).not.toHaveBeenCalled();
    });

    it('keeps chat connected and retries the project rooms after a database error', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      accessibleIds.mockResolvedValue(['c-1']);
      projectAccessibleIds
        .mockRejectedValueOnce(new Error('connection refused'))
        .mockResolvedValue(['p-1']);

      const socket = await connected();

      expect(socket.disconnect).not.toHaveBeenCalled();
      expect(socket.join).toHaveBeenCalledWith(['chat:c-1']);
      expect(projectAccessibleIds).toHaveBeenCalledTimes(1);
      const joinsBeforeRetry = socket.join.mock.calls.length;

      await vi.advanceTimersByTimeAsync(PROJECT_ROOM_RECONCILE_RETRY_MS);

      expect(socket.disconnect).not.toHaveBeenCalled();
      expect(socket.join).toHaveBeenCalledTimes(joinsBeforeRetry + 1);
      expect(socket.join).toHaveBeenLastCalledWith(['project:p-1']);
      expect(projectAccessibleIds).toHaveBeenCalledTimes(3);
    });

    it('leaves the joined project rooms and retries when the re-check fails', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      projectAccessibleIds
        .mockResolvedValueOnce(['p-1'])
        .mockRejectedValueOnce(new Error('connection refused'))
        .mockResolvedValue(['p-1']);

      const socket = await connected();

      expect(socket.disconnect).not.toHaveBeenCalled();
      expect(socket.join).toHaveBeenCalledWith(['project:p-1']);
      expect(socket.leave).toHaveBeenCalledWith('project:p-1');
      expect(socket.leave).toHaveBeenCalledTimes(1);
      const joinsBeforeRetry = socket.join.mock.calls.length;

      await vi.advanceTimersByTimeAsync(PROJECT_ROOM_RECONCILE_RETRY_MS);

      expect(socket.join).toHaveBeenCalledTimes(joinsBeforeRetry + 1);
      expect(socket.join).toHaveBeenLastCalledWith(['project:p-1']);
      expect(projectAccessibleIds).toHaveBeenCalledTimes(4);
      expect(socket.leave).toHaveBeenCalledTimes(1);
    });

    it('keeps retrying the project rooms while the database is down', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      projectAccessibleIds.mockRejectedValue(new Error('connection refused'));

      const socket = await connected();
      expect(projectAccessibleIds).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(PROJECT_ROOM_RECONCILE_RETRY_MS);
      expect(projectAccessibleIds).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(PROJECT_ROOM_RECONCILE_RETRY_MS);
      expect(projectAccessibleIds).toHaveBeenCalledTimes(3);
      expect(socket.disconnect).not.toHaveBeenCalled();
    });

    it('stops retrying the project rooms once the socket disconnected', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      projectAccessibleIds.mockRejectedValue(new Error('connection refused'));
      const socket = await connected();

      gateway.handleDisconnect(socket as unknown as AppSocket);
      await vi.advanceTimersByTimeAsync(2 * PROJECT_ROOM_RECONCILE_RETRY_MS);

      expect(projectAccessibleIds).toHaveBeenCalledTimes(1);
    });

    it('stops retrying the project rooms once the app shut down', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      projectAccessibleIds.mockRejectedValue(new Error('connection refused'));
      await connected();

      gateway.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(2 * PROJECT_ROOM_RECONCILE_RETRY_MS);

      expect(projectAccessibleIds).toHaveBeenCalledTimes(1);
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

  describe('message:send', () => {
    const payload = {
      conversationId: '2b0c9f3e-6a52-4a8e-9a43-2c1b0f8f7d11',
      clientId: '8c7e5a1d-3f2b-4c6d-9e8f-1a2b3c4d5e6f',
      text: 'Hello',
    };
    const message = {
      id: '1',
      ...payload,
      seq: '1',
      changeSeq: '1',
      userId: 'user-1',
      kind: 'user',
      savedFrom: null,
      editedAt: null,
      deletedAt: null,
      parentId: null,
      replyCount: 0,
      lastReplyAt: null,
      replyParticipantIds: [],
      createdAt: '2026-12-01T12:00:00.000Z',
    };

    async function connected() {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      const socket = fakeSocket();
      await gateway.handleConnection(socket as unknown as AppSocket);
      return socket;
    }

    it('saves the message, answers the ack and sends it to the room and the sender’s other tabs in a self chat', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'self',
      });

      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual({ ok: true, message });
      expect(sendWithKind).toHaveBeenCalledWith('user-1', payload);
      expect(sendWithKind).toHaveBeenCalledTimes(1);
      expect(server.to).toHaveBeenCalledWith([
        `chat:${payload.conversationId}`,
        'user:user-1',
      ]);
      expect(server.broadcast.except).toHaveBeenCalledWith(socket.id);
      expect(server.broadcast.emit).toHaveBeenCalledWith(
        'message:new',
        message,
      );
    });

    it('sends a reply in the same conversation room with its parentId', async () => {
      const socket = await connected();
      const replyPayload = { ...payload, parentId: '42' };
      const reply = { ...message, parentId: '42' };
      sendWithKind.mockResolvedValue({
        ok: true,
        message: reply,
        conversationKind: 'dm',
      });

      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        replyPayload,
      );

      expect(ack).toEqual({ ok: true, message: reply });
      expect(sendWithKind).toHaveBeenCalledWith('user-1', replyPayload);
      expect(server.to).toHaveBeenCalledWith([
        `chat:${payload.conversationId}`,
      ]);
      expect(server.broadcast.except).toHaveBeenCalledWith(socket.id);
      expect(server.broadcast.emit).toHaveBeenCalledWith('message:new', reply);
    });

    it('sends a message of another conversation kind only to the conversation room', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });

      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual({ ok: true, message });
      expect(server.to).toHaveBeenCalledWith([
        `chat:${payload.conversationId}`,
      ]);
      expect(server.broadcast.except).toHaveBeenCalledWith(socket.id);
      expect(server.broadcast.emit).toHaveBeenCalledWith(
        'message:new',
        message,
      );
    });

    it('uses the conversation room alone when the kind could not be read', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: null,
      });

      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual({ ok: true, message });
      expect(server.to).toHaveBeenCalledWith([
        `chat:${payload.conversationId}`,
      ]);
      expect(server.broadcast.except).toHaveBeenCalledWith(socket.id);
      expect(server.broadcast.emit).toHaveBeenCalledWith(
        'message:new',
        message,
      );
    });

    it('broadcasts a retried message with reaction userIds without per-recipient reaction data', async () => {
      const socket = await connected();
      const retried = {
        ...message,
        reactions: [{ emoji: '👍', userIds: ['user-2'] }],
      };
      sendWithKind.mockResolvedValue({
        ok: true,
        message: retried,
        conversationKind: 'dm',
      });
      const emitNewMessage = vi.spyOn(rooms, 'emitNewMessage');

      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual({ ok: true, message: retried });
      expect(emitNewMessage).toHaveBeenCalledWith(
        retried.conversationId,
        retried,
        {
          selfUserId: undefined,
          excludeSocketId: socket.id,
          threadStatesByUser: undefined,
        },
      );
      expect(server.to).toHaveBeenCalledWith([
        `chat:${retried.conversationId}`,
      ]);
      expect(server.broadcast.except).toHaveBeenCalledWith(socket.id);
      expect(server.broadcast.emit).toHaveBeenCalledWith(
        'message:new',
        retried,
      );
    });

    it('refuses a payload that does not match the schema', async () => {
      const socket = await connected();

      const ack = await gateway.sendMessage(socket as unknown as AppSocket, {
        ...payload,
        text: '   ',
      });

      expect(ack).toEqual({ ok: false, error: 'invalid_payload' });
      expect(sendWithKind).not.toHaveBeenCalled();
    });

    it('sends nothing to the room when the service refuses', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({ ok: false, error: 'read_only' });

      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual({ ok: false, error: 'read_only' });
      expect(socket.emit).not.toHaveBeenCalled();
    });

    it('answers `unavailable` when the database fails', async () => {
      const socket = await connected();
      sendWithKind.mockRejectedValue(new Error('connection refused'));

      const ack = await gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual({ ok: false, error: 'unavailable' });
    });

    it('waits until the socket is in the rooms of its conversations', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      let answer!: (ids: string[]) => void;
      accessibleIds.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });
      const socket = fakeSocket();
      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );

      const sending = gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(sendWithKind).not.toHaveBeenCalled();

      answer([payload.conversationId]);
      await connecting;
      expect(await sending).toEqual({ ok: true, message });
    });

    it('answers unavailable when the socket disconnects while waiting for readiness', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      let answer!: (ids: string[]) => void;
      accessibleIds.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });
      const socket = fakeSocket();
      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );

      const sending = gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );
      await vi.advanceTimersByTimeAsync(0);
      socket.connected = false;
      gateway.handleDisconnect(socket as unknown as AppSocket);
      answer([payload.conversationId]);
      await connecting;

      expect(await sending).toEqual({ ok: false, error: 'unavailable' });
      expect(sendWithKind).not.toHaveBeenCalled();
      const limits = gateway as unknown as {
        messageLimits: Map<string, unknown>;
      };
      expect(limits.messageLimits.size).toBe(0);
    });

    it('answers unavailable when the module is destroyed while waiting for readiness', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      let answer!: (ids: string[]) => void;
      accessibleIds.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });
      const socket = fakeSocket();
      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );

      const sending = gateway.sendMessage(
        socket as unknown as AppSocket,
        payload,
      );
      await vi.advanceTimersByTimeAsync(0);
      gateway.onModuleDestroy();
      answer([payload.conversationId]);
      await connecting;

      expect(await sending).toEqual({ ok: false, error: 'unavailable' });
      expect(sendWithKind).not.toHaveBeenCalled();
      const limits = gateway as unknown as {
        messageLimits: Map<string, unknown>;
      };
      expect(limits.messageLimits.size).toBe(0);
    });

    it('limits message:send to a burst of 10 per socket, then one per second in the event middleware', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });

      for (let i = 0; i < 10; i += 1) {
        expect(await deliverMessage(socket, payload)).toEqual({
          ok: true,
          message,
        });
      }
      expect(sendWithKind).toHaveBeenCalledTimes(10);

      expect(await deliverMessage(socket, payload)).toEqual({
        ok: false,
        error: 'rate_limited',
        retryAfterMs: 1_000,
      });
      expect(sendWithKind).toHaveBeenCalledTimes(10);
      expect(await metrics.registry.metrics()).toContain(
        'websocket_events_total{event="message:send",result="rejected"} 1',
      );

      await vi.advanceTimersByTimeAsync(1_000);
      expect(await deliverMessage(socket, payload)).toEqual({
        ok: true,
        message,
      });
      expect(sendWithKind).toHaveBeenCalledTimes(11);
    });

    it('does not spend the message limit on an invalid payload or another socket', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });
      for (let i = 0; i < 11; i += 1) {
        expect(
          await deliverMessage(socket, {
            ...payload,
            text: '   ',
          }),
        ).toEqual({ ok: false, error: 'invalid_payload' });
      }
      expect(sendWithKind).not.toHaveBeenCalled();

      for (let i = 0; i < 10; i += 1) {
        await deliverMessage(socket, payload);
      }
      expect(
        await deliverMessage(socket, {
          ...payload,
          text: '   ',
        }),
      ).toEqual({ ok: false, error: 'invalid_payload' });

      const other = fakeSocket();
      other.id = 'socket-2';
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      await gateway.handleConnection(other as unknown as AppSocket);
      expect(await deliverMessage(other, payload)).toEqual({
        ok: true,
        message,
      });
      expect(sendWithKind).toHaveBeenCalledTimes(11);
    });

    it('drops the message limit when the socket disconnects', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });
      for (let i = 0; i < 10; i += 1) {
        await deliverMessage(socket, payload);
      }
      expect(await deliverMessage(socket, payload)).toEqual({
        ok: false,
        error: 'rate_limited',
        retryAfterMs: 1_000,
      });

      gateway.handleDisconnect(socket as unknown as AppSocket);
      const limits = gateway as unknown as {
        messageLimits: Map<string, unknown>;
      };
      expect(limits.messageLimits.size).toBe(0);

      expect(await deliverMessage(socket, payload)).toEqual({
        ok: true,
        message,
      });
    });

    it('does not create buckets for events of a disconnected socket', async () => {
      const socket = await connected();
      gateway.handleDisconnect(socket as unknown as AppSocket);
      socket.connected = false;
      const limits = gateway as unknown as {
        messageLimits: Map<string, unknown>;
        typingLimits: Map<string, unknown>;
      };

      expect(await deliverMessage(socket, payload)).toEqual({
        ok: false,
        error: 'unavailable',
      });
      await deliverTyping(socket, {
        conversationId: payload.conversationId,
        isTyping: true,
      });

      expect(limits.messageLimits.size).toBe(0);
      expect(limits.typingLimits.size).toBe(0);
      expect(sendWithKind).not.toHaveBeenCalled();
      expect(checkTypingAccess).not.toHaveBeenCalled();
      expect(await metrics.registry.metrics()).toContain(
        'websocket_events_total{event="message:send",result="error"} 1',
      );
    });

    it('clears message limits and refuses sends when the module is destroyed', async () => {
      const socket = await connected();
      sendWithKind.mockResolvedValue({
        ok: true,
        message,
        conversationKind: 'dm',
      });
      for (let i = 0; i < 10; i += 1) {
        await deliverMessage(socket, payload);
      }
      expect(await deliverMessage(socket, payload)).toEqual({
        ok: false,
        error: 'rate_limited',
        retryAfterMs: 1_000,
      });

      gateway.onModuleDestroy();
      const limits = gateway as unknown as {
        messageLimits: Map<string, unknown>;
      };
      expect(limits.messageLimits.size).toBe(0);

      expect(await deliverMessage(socket, payload)).toEqual({
        ok: false,
        error: 'unavailable',
      });
      expect(
        await gateway.sendMessage(socket as unknown as AppSocket, payload),
      ).toEqual({ ok: false, error: 'unavailable' });
      expect(sendWithKind).toHaveBeenCalledTimes(10);
      expect(limits.messageLimits.size).toBe(0);
    });
  });

  describe('typing:set', () => {
    const payload = {
      conversationId: '2b0c9f3e-6a52-4a8e-9a43-2c1b0f8f7d11',
      isTyping: true,
    };

    async function connected() {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      const socket = fakeSocket();
      await gateway.handleConnection(socket as unknown as AppSocket);
      return socket;
    }

    it('checks access and broadcasts typing:changed to the room except the sender', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);

      await gateway.setTyping(socket as unknown as AppSocket, payload);

      expect(checkTypingAccess).toHaveBeenCalledWith(
        'user-1',
        payload.conversationId,
        null,
      );
      expect(socket.to).toHaveBeenCalledWith(`chat:${payload.conversationId}`);
      expect(socket.emit).toHaveBeenCalledWith('typing:changed', {
        conversationId: payload.conversationId,
        userId: 'user-1',
        isTyping: true,
        parentId: null,
      });
    });

    it('broadcasts thread typing with the root id and treats omitted parentId as the main feed', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);
      const rootId = '42';

      await gateway.setTyping(socket as unknown as AppSocket, {
        ...payload,
        parentId: rootId,
      });

      expect(checkTypingAccess).toHaveBeenCalledWith(
        'user-1',
        payload.conversationId,
        rootId,
      );
      expect(socket.emit).toHaveBeenCalledWith('typing:changed', {
        conversationId: payload.conversationId,
        userId: 'user-1',
        isTyping: true,
        parentId: rootId,
      });
    });

    it('broadcasts a stop typing event', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);

      await gateway.setTyping(socket as unknown as AppSocket, {
        ...payload,
        isTyping: false,
        parentId: null,
      });

      expect(socket.emit).toHaveBeenCalledWith('typing:changed', {
        conversationId: payload.conversationId,
        userId: 'user-1',
        isTyping: false,
        parentId: null,
      });
    });

    it('ignores a payload that does not match the schema', async () => {
      const socket = await connected();

      for (const invalid of [
        { ...payload, isTyping: 'yes' },
        { ...payload, parentId: '0' },
      ]) {
        await gateway.setTyping(socket as unknown as AppSocket, invalid);
      }

      expect(checkTypingAccess).not.toHaveBeenCalled();
      expect(socket.to).not.toHaveBeenCalled();
      expect(socket.emit).not.toHaveBeenCalled();
    });

    it('sends nothing to the room when the user has no access', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(false);

      await gateway.setTyping(socket as unknown as AppSocket, payload);

      expect(socket.to).not.toHaveBeenCalled();
      expect(socket.emit).not.toHaveBeenCalled();
    });

    it('sends nothing to the room in a read-only conversation', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(false);

      await gateway.setTyping(socket as unknown as AppSocket, payload);

      expect(socket.to).not.toHaveBeenCalled();
      expect(socket.emit).not.toHaveBeenCalled();
    });

    it('logs and sends nothing when the database fails', async () => {
      const socket = await connected();
      checkTypingAccess.mockRejectedValue(new Error('connection refused'));

      await gateway.setTyping(socket as unknown as AppSocket, payload);

      expect(socket.to).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith(
        'typing:set failed: connection refused',
      );
    });

    it('waits until the socket is in the rooms of its conversations', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      let answer!: (ids: string[]) => void;
      accessibleIds.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      checkTypingAccess.mockResolvedValue(true);
      const socket = fakeSocket();
      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );

      const setting = gateway.setTyping(
        socket as unknown as AppSocket,
        payload,
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(checkTypingAccess).not.toHaveBeenCalled();

      answer([payload.conversationId]);
      await connecting;
      await setting;
      expect(checkTypingAccess).toHaveBeenCalledTimes(1);
    });

    it('caps typing buckets per socket and drops new conversations beyond it', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);
      const conversationId = (index: number) =>
        `6f1c1c3e-0000-4000-8000-${String(index).padStart(12, '0')}`;

      for (let i = 0; i < MAX_TYPING_BUCKETS_PER_SOCKET; i += 1) {
        await deliverTyping(socket, {
          ...payload,
          conversationId: conversationId(i),
        });
      }
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET,
      );

      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(MAX_TYPING_BUCKETS_PER_SOCKET),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET,
      );
      const limits = gateway as unknown as {
        typingLimits: Map<string, Map<string, unknown>>;
      };
      expect(limits.typingLimits.get(socket.id)?.size).toBe(
        MAX_TYPING_BUCKETS_PER_SOCKET,
      );

      // Existing conversations keep their own limits.
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(0),
      });
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(0),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET + 1,
      );
    });

    it('evicts fully refilled typing buckets to admit new conversations', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);
      const conversationId = (index: number) =>
        `6f1c1c3e-0000-4000-8000-${String(index).padStart(12, '0')}`;
      const limits = gateway as unknown as {
        typingLimits: Map<string, Map<string, unknown>>;
      };

      for (let i = 0; i < MAX_TYPING_BUCKETS_PER_SOCKET; i += 1) {
        await deliverTyping(socket, {
          ...payload,
          conversationId: conversationId(i),
        });
      }

      // Active buckets still have tokens to refill: the cap keeps blocking.
      await vi.advanceTimersByTimeAsync(1_000);
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(MAX_TYPING_BUCKETS_PER_SOCKET),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET,
      );

      // Once the old buckets are full again, they can be dropped for a new one.
      await vi.advanceTimersByTimeAsync(1_000);
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(MAX_TYPING_BUCKETS_PER_SOCKET),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET + 1,
      );
      expect(limits.typingLimits.get(socket.id)?.size).toBe(1);
      expect(
        limits.typingLimits
          .get(socket.id)
          ?.has(conversationId(MAX_TYPING_BUCKETS_PER_SOCKET)),
      ).toBe(true);
    });

    it('keeps evicted typing limits on monotonic time after a system clock rollback', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);
      const conversationId = (index: number) =>
        `6f1c1c3e-0000-4000-8000-${String(index).padStart(12, '0')}`;
      const limits = gateway as unknown as {
        typingLimits: Map<string, Map<string, unknown>>;
      };

      for (let i = 0; i < MAX_TYPING_BUCKETS_PER_SOCKET; i += 1) {
        await deliverTyping(socket, {
          ...payload,
          conversationId: conversationId(i),
        });
      }
      await vi.advanceTimersByTimeAsync(2_000);
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(MAX_TYPING_BUCKETS_PER_SOCKET),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET + 1,
      );
      expect(limits.typingLimits.get(socket.id)?.size).toBe(1);

      // The map now holds only the new conversation. Roll the system clock
      // back before recreating an evicted conversation: it gets its normal
      // two-event burst, but no credit from the clock change.
      vi.setSystemTime(now);
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(0),
      });
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(0),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET + 3,
      );

      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(0),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET + 3,
      );

      // Jumping the wall clock forward does not refill the monotonic bucket.
      vi.setSystemTime(new Date(now.getTime() + 10_000));
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(0),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET + 3,
      );

      await vi.advanceTimersByTimeAsync(2_000);
      await deliverTyping(socket, {
        ...payload,
        conversationId: conversationId(0),
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(
        MAX_TYPING_BUCKETS_PER_SOCKET + 4,
      );
    });

    it('does not create typing buckets when the socket disconnects while waiting for readiness', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      let answer!: (ids: string[]) => void;
      accessibleIds.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      checkTypingAccess.mockResolvedValue(true);
      const socket = fakeSocket();
      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );

      const setting = deliverTyping(socket, payload);
      await vi.advanceTimersByTimeAsync(0);
      socket.connected = false;
      gateway.handleDisconnect(socket as unknown as AppSocket);
      answer([payload.conversationId]);
      await connecting;
      await setting;

      expect(checkTypingAccess).not.toHaveBeenCalled();
      const limits = gateway as unknown as {
        typingLimits: Map<string, unknown>;
      };
      expect(limits.typingLimits.size).toBe(0);
    });

    it('does not create typing buckets when the module is destroyed while waiting for readiness', async () => {
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      let answer!: (ids: string[]) => void;
      accessibleIds.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      checkTypingAccess.mockResolvedValue(true);
      const socket = fakeSocket();
      const connecting = gateway.handleConnection(
        socket as unknown as AppSocket,
      );

      const setting = deliverTyping(socket, payload);
      await vi.advanceTimersByTimeAsync(0);
      gateway.onModuleDestroy();
      answer([payload.conversationId]);
      await connecting;
      await setting;

      expect(checkTypingAccess).not.toHaveBeenCalled();
      const limits = gateway as unknown as {
        typingLimits: Map<string, unknown>;
      };
      expect(limits.typingLimits.size).toBe(0);
    });

    it('clears typing limits and stops handling typing:set when the module is destroyed', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);
      await deliverTyping(socket, payload);
      const limits = gateway as unknown as {
        typingLimits: Map<string, Map<string, unknown>>;
      };
      expect(limits.typingLimits.get(socket.id)?.size).toBe(1);

      gateway.onModuleDestroy();
      expect(limits.typingLimits.size).toBe(0);
      const next = runMiddleware(socket, ['typing:set', payload]);
      expect(next).not.toHaveBeenCalled();

      await gateway.setTyping(socket as unknown as AppSocket, payload);
      expect(checkTypingAccess).toHaveBeenCalledTimes(1);
      expect(socket.to).toHaveBeenCalledTimes(1);
      expect(limits.typingLimits.size).toBe(0);
      expect(await metrics.registry.metrics()).toContain(
        'websocket_events_total{event="typing:set",result="rejected"} 1',
      );
    });

    it('silently drops typing:set beyond a burst of 2 per socket and conversation', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);

      await deliverTyping(socket, payload);
      await deliverTyping(socket, payload);
      await deliverTyping(socket, payload);

      expect(checkTypingAccess).toHaveBeenCalledTimes(2);
      expect(socket.to).toHaveBeenCalledTimes(2);
      expect(socket.emit).toHaveBeenCalledTimes(2);
      expect(await metrics.registry.metrics()).toContain(
        'websocket_events_total{event="typing:set",result="rejected"} 1',
      );

      await vi.advanceTimersByTimeAsync(2_000);
      await deliverTyping(socket, payload);

      expect(checkTypingAccess).toHaveBeenCalledTimes(3);
      expect(socket.to).toHaveBeenCalledTimes(3);
      expect(socket.emit).toHaveBeenCalledTimes(3);
    });

    it('keeps typing limits separate per conversation and per socket', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);
      const otherConversation = '3c1d0a4f-7b63-4b9f-8a54-3d2c1a9e8e22';

      await deliverTyping(socket, payload);
      await deliverTyping(socket, payload);
      await deliverTyping(socket, payload);
      await deliverTyping(socket, {
        ...payload,
        conversationId: otherConversation,
      });
      expect(checkTypingAccess).toHaveBeenCalledTimes(3);

      const other = fakeSocket();
      other.id = 'socket-2';
      getSession.mockResolvedValue(sessionEndingIn(HOUR));
      await gateway.handleConnection(other as unknown as AppSocket);
      await deliverTyping(other, payload);
      expect(checkTypingAccess).toHaveBeenCalledTimes(4);
    });

    it('does not spend typing tokens on an invalid payload', async () => {
      const socket = await connected();
      checkTypingAccess.mockResolvedValue(true);

      for (let i = 0; i < 5; i += 1) {
        await deliverTyping(socket, {
          ...payload,
          isTyping: 'yes',
        });
      }
      await deliverTyping(socket, payload);
      await deliverTyping(socket, payload);
      await deliverTyping(socket, payload);

      expect(checkTypingAccess).toHaveBeenCalledTimes(2);
      expect(socket.to).toHaveBeenCalledTimes(2);
    });
  });

  describe('message:sync', () => {
    const payload = {
      conversationId: '2b0c9f3e-6a52-4a8e-9a43-2c1b0f8f7d11',
      afterChangeSeq: '5',
    };

    it('answers what the service found', async () => {
      const socket = fakeSocket();
      const answer = {
        ok: true,
        messages: [],
        hasMore: false,
        lastChangeSeq: '5',
      };
      sync.mockResolvedValue(answer);

      const ack = await gateway.syncMessages(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual(answer);
      expect(sync).toHaveBeenCalledWith('user-1', payload);
    });

    it('refuses a payload that does not match the schema', async () => {
      const socket = fakeSocket();

      const ack = await gateway.syncMessages(socket as unknown as AppSocket, {
        ...payload,
        afterChangeSeq: '-1',
      });

      expect(ack).toEqual({ ok: false, error: 'invalid_payload' });
      expect(sync).not.toHaveBeenCalled();
    });

    it('answers `unavailable` when the database fails', async () => {
      const socket = fakeSocket();
      sync.mockRejectedValue(new Error('connection refused'));

      const ack = await gateway.syncMessages(
        socket as unknown as AppSocket,
        payload,
      );

      expect(ack).toEqual({ ok: false, error: 'unavailable' });
    });
  });
});
