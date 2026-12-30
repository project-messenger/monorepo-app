import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { type IssuedSession, SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { MessagesService } from '../src/conversations/messages.service.js';
import { ApplicationLogger } from '../src/monitoring/application-logger.js';
import { MetricsService } from '../src/monitoring/metrics.service.js';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import { sessions } from './../src/auth/sessions.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import {
  connectSocket,
  expectClosed,
  type SocketHeaders,
  type TestSocket,
} from './socket-client.js';

// The WebSocket server end to end: a real socket.io handshake with the
// session cookie, rooms, and the Redis adapter between two app instances,
// as in production (ADR-0018). Needs PostgreSQL with migrations and Redis
// (`pnpm infra:up`, `pnpm --filter api db:migrate`). Sessions are made with
// SessionService directly, as in test/auth-session.e2e-spec.ts.
describe('WebSocket (e2e, PostgreSQL, Redis)', () => {
  // The frontend origin of e2e runs (vitest.config.e2e.ts).
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  const openSockets: TestSocket[] = [];
  const createdUserIds: string[] = [];

  interface Instance {
    app: INestApplication<Server>;
    port: number;
    sessions: SessionService;
  }

  /** One backend instance, started like main.ts does, on a free port. */
  async function startInstance(): Promise<Instance> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication<INestApplication<Server>>();
    setupApp(app);
    await connectWebSockets(app);
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    return { app, port, sessions: app.get(SessionService) };
  }

  beforeAll(async () => {
    first = await startInstance();
    second = await startInstance();
  });

  afterEach(() => {
    for (const socket of openSockets.splice(0)) {
      socket.close();
    }
  });

  afterAll(async () => {
    const db = first.app.get<Database>(getDrizzleToken());
    if (createdUserIds.length > 0) {
      await db.delete(users).where(inArray(users.id, createdUserIds));
    }
    await Promise.all([first.app.close(), second.app.close()]);
  });

  async function createUser(): Promise<string> {
    const db = first.app.get<Database>(getDrizzleToken());
    const [user] = await db
      .insert(users)
      .values({
        email: `socket-${randomUUID()}@example.test`,
        name: 'Socket Test',
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    createdUserIds.push(user.id);
    return user.id;
  }

  /** `name=value` for the Cookie header, from the Set-Cookie value. */
  function cookieHeader(issued: IssuedSession): string {
    return issued.cookie.split(';')[0];
  }

  /** Connects and fails the test unless the server let the socket in. */
  async function connected(
    instance: Instance,
    headers: SocketHeaders,
  ): Promise<TestSocket> {
    const result = await connectSocket(instance.port, headers);
    if (!result.connected) {
      throw new Error(`Expected a connection, got "${result.error}"`);
    }
    openSockets.push(result.socket);
    return result.socket;
  }

  async function signedInSocket(instance = first) {
    const userId = await createUser();
    const issued = await instance.sessions.create(userId);
    const socket = await connected(instance, {
      cookie: cookieHeader(issued),
      origin,
    });
    return { userId, issued, socket };
  }

  it('counts incoming events with and without ack on the serving instance', async () => {
    const metrics = first.app.get(MetricsService);
    const { socket } = await signedInSocket();
    expect((await metrics.sockets.get()).values[0].value).toBe(1);
    await socket.emitWithAck('message:send', { text: 'private-value' });
    socket.emit('typing:set', {});
    await vi.waitFor(async () => {
      const text = await metrics.registry.metrics();
      expect(text).toContain(
        'websocket_events_total{event="message:send",result="rejected"} 1',
      );
      expect(text).toContain(
        'websocket_events_total{event="typing:set",result="rejected"} 1',
      );
      expect(text).toContain(
        'websocket_event_duration_seconds_count{event="typing:set"} 1',
      );
      expect(text).not.toContain('private-value');
    });
    socket.close();
    await vi.waitFor(async () => {
      expect((await metrics.sockets.get()).values[0].value).toBe(0);
      expect((await metrics.disconnections.get()).values[0].value).toBe(1);
    });
    expect(
      (await second.app.get(MetricsService).connections.get()).values[0].value,
    ).toBe(0);
  });

  it('links a caught failure without ack to the event and keeps private data out', async () => {
    const { socket } = await signedInSocket();
    const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    first.app.useLogger(new ApplicationLogger());
    const check = vi
      .spyOn(first.app.get(MessagesService), 'checkTypingAccess')
      .mockRejectedValueOnce(new Error('private data'));
    try {
      socket.emit('typing:set', {
        conversationId: randomUUID(),
        isTyping: true,
      });
      await vi.waitFor(async () => {
        expect(
          await first.app.get(MetricsService).registry.metrics(),
        ).toContain(
          'websocket_events_total{event="typing:set",result="error"} 1',
        );
      });
      const lines = output.mock.calls
        .map(([line]) => String(line))
        .filter((line) => line.includes('"operation":"typing:set"'));
      expect(lines).toHaveLength(2);
      expect(lines.join('')).not.toContain('private data');
      const [warning, completion] = lines.map(
        (line) => JSON.parse(line) as { requestId: string },
      );
      expect(warning.requestId).toMatch(/^[a-f0-9]{32}$/);
      expect(completion.requestId).toBe(warning.requestId);
    } finally {
      check.mockRestore();
      output.mockRestore();
      first.app.useLogger(false);
    }
  });

  describe('handshake', () => {
    it('lets in a socket with a live session cookie', async () => {
      const { socket } = await signedInSocket();

      expect(socket.isClosed()).toBe(false);
    });

    it('refuses a socket without a cookie with `unauthorized`', async () => {
      await expect(
        connectSocket(first.port, { origin }),
      ).resolves.toStrictEqual({ connected: false, error: 'unauthorized' });
      expect(await first.app.get(MetricsService).registry.metrics()).toContain(
        'websocket_handshake_errors_total{reason="unauthorized"} 1',
      );
    });

    it('refuses a cookie sent from another origin (ADR-0013)', async () => {
      const issued = await first.sessions.create(await createUser());

      await expect(
        connectSocket(first.port, {
          cookie: cookieHeader(issued),
          origin: 'https://evil.example',
        }),
      ).resolves.toStrictEqual({ connected: false, error: 'unauthorized' });
    });

    it('refuses a session past its idle timeout', async () => {
      const issued = await first.sessions.create(await createUser());
      const db = first.app.get<Database>(getDrizzleToken());
      await db
        .update(sessions)
        .set({ lastActiveAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) })
        .where(eq(sessions.id, issued.session.id));

      await expect(
        connectSocket(first.port, { cookie: cookieHeader(issued), origin }),
      ).resolves.toStrictEqual({ connected: false, error: 'unauthorized' });
    });
  });

  describe('a session that ends closes its sockets', () => {
    it('on logout', async () => {
      const { issued, socket } = await signedInSocket();

      await request(first.app.getHttpServer())
        .post('/api/auth/logout')
        .set('Cookie', cookieHeader(issued))
        .set('Origin', origin)
        .expect(204);

      await expectClosed(socket);
    });

    it('on a sign-in that replaces the session in the same browser', async () => {
      const { userId, issued, socket } = await signedInSocket();

      await first.sessions.create(userId, { replacing: issued.token });

      await expectClosed(socket);
    });

    it('on sign-out everywhere, every session of the user', async () => {
      const { userId, socket } = await signedInSocket();
      const other = await first.sessions.create(userId);
      const otherSocket = await connected(first, {
        cookie: cookieHeader(other),
        origin,
      });

      await first.sessions.revokeAll(userId);

      await expectClosed(socket);
      await expectClosed(otherSocket);
    });

    it('and only its own: another session of the user stays connected', async () => {
      const { userId, issued, socket } = await signedInSocket();
      const other = await first.sessions.create(userId);
      const otherSocket = await connected(first, {
        cookie: cookieHeader(other),
        origin,
      });

      await first.sessions.revoke(issued.session.id, { userId });

      await expectClosed(socket);
      // The close above went through Redis too, so a wrong close of the
      // other socket would have arrived by now.
      expect(otherSocket.isClosed()).toBe(false);
    });

    it('on another backend instance, through Redis', async () => {
      const { userId, issued, socket } = await signedInSocket(second);

      await first.sessions.revoke(issued.session.id, { userId });

      await expectClosed(socket);
    });
  });
});
