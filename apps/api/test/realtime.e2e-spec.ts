import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { type IssuedSession, SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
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

  describe('handshake', () => {
    it('lets in a socket with a live session cookie', async () => {
      const { socket } = await signedInSocket();

      expect(socket.isClosed()).toBe(false);
    });

    it('refuses a socket without a cookie with `unauthorized`', async () => {
      await expect(
        connectSocket(first.port, { origin }),
      ).resolves.toStrictEqual({ connected: false, error: 'unauthorized' });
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
