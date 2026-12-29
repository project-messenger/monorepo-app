import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import { sessions } from './../src/auth/sessions.table.js';
import { messages } from './../src/conversations/conversations.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import { UsersService } from './../src/users/users.service.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Direct messages end to end (KAN-96, ADR-0019): HTTP to open a
// conversation and read history, WebSocket to send and receive, on two
// backend instances with the Redis adapter, as in production. Needs
// PostgreSQL with migrations and Redis (`pnpm infra:up`,
// `pnpm --filter api db:migrate`).

/** An id no conversation and no user have. */
const MISSING_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

interface DirectMessageBody {
  id: string;
  otherUser: { id: string; name: string; isMember: boolean };
  lastChangeSeq: string;
}

interface MessageBody {
  id: string;
  seq: string;
  changeSeq: string;
  clientId: string;
  userId: string;
  text: string;
}

describe('Direct messages (e2e, PostgreSQL, Redis)', () => {
  // The frontend origin of e2e runs (vitest.config.e2e.ts).
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const openSockets: TestSocket[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  // A new team for every test.
  let owner: TestUser;
  let ann: TestUser;
  let bob: TestUser;
  // Not in the workspace.
  let stranger: TestUser;
  let workspaceId: string;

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
    return { app, port };
  }

  beforeAll(async () => {
    first = await startInstance();
    second = await startInstance();
    db = first.app.get<Database>(getDrizzleToken());
  });

  beforeEach(async () => {
    [owner, ann, bob, stranger] = await Promise.all(
      ['Olga Owner', 'Ann', 'Bob', 'Sergey Stranger'].map(createUser),
    );
    const response = await http(owner)
      .post('/api/workspaces')
      .send({ name: 'Dev team' })
      .expect(201);
    workspaceId = response.body.id;
    workspaceIds.push(workspaceId);
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: ann.id, role: 'member' },
      { workspaceId, userId: bob.id, role: 'member' },
    ]);
  });

  afterEach(() => {
    for (const socket of openSockets.splice(0)) socket.close();
  });

  afterAll(async () => {
    // Conversations go with their workspace, the rest with the users.
    if (workspaceIds.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
    }
    await db.delete(users).where(inArray(users.id, userIds));
    await Promise.all([first.app.close(), second.app.close()]);
  });

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `dm-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await first.app.get(SessionService).create(user.id);
    return { id: user.id, cookie: issued.cookie.split(';')[0] };
  }

  /** HTTP requests with the session cookie of `user`. */
  function http(user: TestUser) {
    return request.agent(first.app.getHttpServer()).set('Cookie', user.cookie);
  }

  async function socketOf(
    user: TestUser,
    instance: Instance = first,
  ): Promise<TestSocket> {
    const result = await connectSocket(instance.port, {
      cookie: user.cookie,
      origin,
    });
    if (!result.connected) {
      throw new Error(`Expected a connection, got "${result.error}"`);
    }
    openSockets.push(result.socket);
    // `connect` comes before the socket has joined its rooms. Every event
    // waits for the joins (RealtimeGateway), so the ack of any event means
    // the socket is ready to receive `message:new`.
    await result.socket.emitWithAck('message:sync', {
      conversationId: randomUUID(),
      afterChangeSeq: null,
    });
    return result.socket;
  }

  async function openDm(
    user: TestUser,
    other: { id: string },
  ): Promise<DirectMessageBody> {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/direct-messages`)
      .send({ userId: other.id })
      .expect(200);
    return response.body as DirectMessageBody;
  }

  function send(socket: TestSocket, conversationId: string, text = 'Hi') {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: randomUUID(),
      text,
    });
  }

  /** Sends and fails the test unless the server saved the message. */
  async function sent(
    socket: TestSocket,
    conversationId: string,
    text = 'Hi',
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, text)) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  /** Lets the events of the last change reach every socket. */
  function settle(ms = 200) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  describe('POST /workspaces/:id/direct-messages', () => {
    it('opens the conversation once, for both people', async () => {
      const opened = await openDm(ann, bob);
      const again = await openDm(ann, bob);
      const fromBob = await openDm(bob, ann);

      expect(opened).toMatchObject({
        workspaceId,
        otherUser: { id: bob.id, name: 'Bob', isMember: true },
        lastChangeSeq: '0',
        lastMessageAt: null,
      });
      expect(again.id).toBe(opened.id);
      expect(fromBob.id).toBe(opened.id);
      expect(fromBob.otherUser.id).toBe(ann.id);
    });

    it('opens one conversation when both open it at the same moment', async () => {
      const [a, b] = await Promise.all([openDm(ann, bob), openDm(bob, ann)]);

      expect(a.id).toBe(b.id);
    });

    it('answers 400 for the current user', async () => {
      const response = await http(ann)
        .post(`/api/workspaces/${workspaceId}/direct-messages`)
        .send({ userId: ann.id.toUpperCase() })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'userId' }],
      });
    });

    it('answers 404 for someone outside the workspace', async () => {
      await http(ann)
        .post(`/api/workspaces/${workspaceId}/direct-messages`)
        .send({ userId: stranger.id })
        .expect(404);
    });

    it('answers 404 to a caller outside the workspace', async () => {
      await http(stranger)
        .post(`/api/workspaces/${workspaceId}/direct-messages`)
        .send({ userId: ann.id })
        .expect(404);
    });
  });

  describe('GET /workspaces/:id/direct-messages', () => {
    it('lists the caller’s conversations, the latest message first', async () => {
      const withBob = await openDm(ann, bob);
      const withOwner = await openDm(ann, owner);
      const socket = await socketOf(ann);
      await sent(socket, withBob.id);

      const response = await http(ann)
        .get(`/api/workspaces/${workspaceId}/direct-messages`)
        .expect(200);

      expect(
        (response.body as DirectMessageBody[]).map((dm) => [
          dm.id,
          dm.otherUser.id,
          dm.lastChangeSeq,
        ]),
      ).toEqual([
        [withBob.id, bob.id, '1'],
        [withOwner.id, owner.id, '0'],
      ]);
    });

    it('does not show other people’s conversations', async () => {
      await openDm(ann, bob);

      const response = await http(owner)
        .get(`/api/workspaces/${workspaceId}/direct-messages`)
        .expect(200);

      expect(response.body).toEqual([]);
    });

    it('answers 404 to a non-member', async () => {
      await http(stranger)
        .get(`/api/workspaces/${workspaceId}/direct-messages`)
        .expect(404);
    });
  });

  describe('GET /conversations/:id/messages', () => {
    it('pages the history back from the latest message', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(ann);
      for (const text of ['one', 'two', 'three']) {
        await sent(socket, dm.id, text);
      }

      const latest = await http(bob)
        .get(`/api/conversations/${dm.id}/messages?limit=2`)
        .expect(200);
      const older = await http(bob)
        .get(`/api/conversations/${dm.id}/messages?limit=2&beforeSeq=2`)
        .expect(200);

      expect(latest.body).toMatchObject({ hasMore: true, lastChangeSeq: '3' });
      expect(
        (latest.body.messages as MessageBody[]).map((m) => [m.seq, m.text]),
      ).toEqual([
        ['2', 'two'],
        ['3', 'three'],
      ]);
      expect(older.body).toMatchObject({ hasMore: false });
      expect((older.body.messages as MessageBody[]).map((m) => m.text)).toEqual(
        ['one'],
      );
    });

    it('answers 404 to someone who is not in the conversation', async () => {
      const dm = await openDm(ann, bob);

      await http(owner).get(`/api/conversations/${dm.id}/messages`).expect(404);
      await http(ann)
        .get(`/api/conversations/${MISSING_ID}/messages`)
        .expect(404);
    });

    it('answers 400 to a bad limit or beforeSeq', async () => {
      const dm = await openDm(ann, bob);

      await http(ann)
        .get(`/api/conversations/${dm.id}/messages?limit=101`)
        .expect(400);
      await http(ann)
        .get(`/api/conversations/${dm.id}/messages?beforeSeq=-1`)
        .expect(400);
    });
  });

  describe('message:send', () => {
    it('saves the message and sends it to the others, also on another instance', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const annOtherTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob, second);

      const message = await sent(annTab, dm.id, '  Hello, Bob  ');

      expect(message).toMatchObject({
        conversationId: dm.id,
        seq: '1',
        changeSeq: '1',
        userId: ann.id,
        text: 'Hello, Bob',
      });
      expect(await bobTab.waitFor('message:new')).toEqual(message);
      expect(await annOtherTab.waitFor('message:new')).toEqual(message);
      // The sender's own socket has the ack instead.
      await settle();
      expect(annTab.received('message:new')).toEqual([]);
    });

    it('reaches sockets that connected before the conversation was opened', async () => {
      const bobTab = await socketOf(bob, second);
      const annTab = await socketOf(ann);
      const dm = await openDm(ann, bob);

      const message = await sent(annTab, dm.id);

      expect(await bobTab.waitFor('message:new')).toEqual(message);
    });

    it('does not reach people outside the conversation', async () => {
      const dm = await openDm(ann, bob);
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann);

      await sent(annTab, dm.id);

      await settle();
      expect(ownerTab.received('message:new')).toEqual([]);
    });

    it('saves a retry with the same clientId once', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(ann);
      const payload = {
        conversationId: dm.id,
        clientId: randomUUID(),
        text: 'Hi',
      };

      const [a, b] = await Promise.all([
        socket.emitWithAck('message:send', payload),
        socket.emitWithAck('message:send', payload),
      ]);
      const c = await socket.emitWithAck('message:send', payload);

      // Equal acks alone would also pass if all three were errors.
      expect(a).toMatchObject({
        ok: true,
        message: { clientId: payload.clientId, text: 'Hi' },
      });
      expect(b).toEqual(a);
      expect(c).toEqual(a);
      const rows = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, dm.id));
      expect(rows).toHaveLength(1);
    });

    it('numbers one socket’s messages in the order they were sent', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(ann);
      const texts = ['1', '2', '3', '4', '5'];

      const acks = (await Promise.all(
        texts.map((text) => send(socket, dm.id, text)),
      )) as { message: MessageBody }[];

      expect(acks.map((ack) => [ack.message.seq, ack.message.text])).toEqual(
        texts.map((text) => [text, text]),
      );
    });

    it('allows a burst of 10 messages per socket, then answers rate_limited without saving or reading the database', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(ann);
      const validateSession = vi.spyOn(
        first.app.get(SessionService),
        'validate',
      );
      const findUser = vi.spyOn(first.app.get(UsersService), 'findById');
      const monotonicNow = vi.spyOn(performance, 'now').mockReturnValue(10_000);
      const acks: unknown[] = [];

      try {
        for (let i = 0; i < 10; i += 1) {
          acks.push(await send(socket, dm.id, `Message ${i}`));
        }
        // The allowed events go through the global guard. Freeze the bucket
        // time so a slow CI run cannot refill a token during the burst.
        validateSession.mockClear();
        findUser.mockClear();
        acks.push(await send(socket, dm.id, 'Message 10'));
      } finally {
        monotonicNow.mockRestore();
      }

      expect(validateSession).not.toHaveBeenCalled();
      expect(findUser).not.toHaveBeenCalled();
      expect(acks.slice(0, 10)).toEqual(
        Array.from({ length: 10 }, (_, i) =>
          expect.objectContaining({
            ok: true,
            message: expect.objectContaining({ text: `Message ${i}` }),
          }),
        ),
      );
      const limited = acks[10] as {
        ok: boolean;
        error: string;
        retryAfterMs: number;
      };
      expect(limited).toMatchObject({ ok: false, error: 'rate_limited' });
      expect(Number.isInteger(limited.retryAfterMs)).toBe(true);
      expect(limited.retryAfterMs).toBeGreaterThan(0);
      expect(limited.retryAfterMs).toBeLessThanOrEqual(1000);
      const rows = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, dm.id));
      expect(rows).toHaveLength(10);
    });

    it('answers invalid_payload to a payload that fails the schema', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(ann);

      for (const payload of [
        {
          conversationId: dm.id,
          clientId: randomUUID(),
          text: 'a'.repeat(4001),
        },
        { conversationId: dm.id, clientId: 'tmp-1', text: 'Hi' },
        { conversationId: dm.id, clientId: randomUUID(), text: 'a\u0000' },
        'not an object',
      ]) {
        expect(await socket.emitWithAck('message:send', payload)).toEqual({
          ok: false,
          error: 'invalid_payload',
        });
      }
    });

    it('answers not_found for a conversation the user is not in', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(owner);

      expect(await send(socket, dm.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await send(socket, MISSING_ID)).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('answers `exception` instead of an ack once the session is gone', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(ann);
      // Deleted behind the store's back, so the socket stays open and the
      // global guard (ADR-0013) is what refuses the event.
      await db.delete(sessions).where(eq(sessions.userId, ann.id));

      const ack = send(socket, dm.id).catch((err: unknown) => err);

      expect(await socket.waitFor('exception')).toMatchObject({
        status: 'error',
        statusCode: 401,
      });
      expect(await ack).toBeInstanceOf(Error);
      const rows = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, dm.id));
      expect(rows).toEqual([]);
    });
  });

  describe('message:sync', () => {
    it('gives what changed after the client’s number', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      for (const text of ['one', 'two', 'three']) {
        await sent(annTab, dm.id, text);
      }
      const bobTab = await socketOf(bob, second);

      const ack = (await bobTab.emitWithAck('message:sync', {
        conversationId: dm.id,
        afterChangeSeq: '1',
      })) as { ok: true; messages: MessageBody[]; lastChangeSeq: string };
      const all = (await bobTab.emitWithAck('message:sync', {
        conversationId: dm.id,
        afterChangeSeq: null,
      })) as { messages: MessageBody[] };

      expect(ack).toMatchObject({
        ok: true,
        hasMore: false,
        lastChangeSeq: '3',
      });
      expect(ack.messages.map((m) => m.text)).toEqual(['two', 'three']);
      expect(all.messages).toHaveLength(3);
    });

    it('answers not_found for a conversation the user is not in', async () => {
      const dm = await openDm(ann, bob);
      const socket = await socketOf(owner);

      expect(
        await socket.emitWithAck('message:sync', {
          conversationId: dm.id,
          afterChangeSeq: null,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
    });
  });

  describe('when a member leaves the workspace', () => {
    async function removeBob() {
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${bob.id}`)
        .expect(204);
    }

    it('makes their conversations read-only, still readable for the other one', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      await sent(annTab, dm.id);

      await removeBob();

      expect(await send(annTab, dm.id)).toEqual({
        ok: false,
        error: 'read_only',
      });
      const list = await http(ann)
        .get(`/api/workspaces/${workspaceId}/direct-messages`)
        .expect(200);
      expect(list.body).toMatchObject([
        { id: dm.id, otherUser: { id: bob.id, isMember: false } },
      ]);
      await http(ann).get(`/api/conversations/${dm.id}/messages`).expect(200);
    });

    it('closes the conversation to them: no history, no sending', async () => {
      const dm = await openDm(ann, bob);
      const bobTab = await socketOf(bob, second);

      await removeBob();

      await http(bob).get(`/api/conversations/${dm.id}/messages`).expect(404);
      expect(await send(bobTab, dm.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('takes their open sockets out of the conversation rooms', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);

      await removeBob();
      // Back in the workspace straight in the database, not through an
      // invitation: nothing puts their old socket back, a new one joins.
      await db
        .insert(workspaceMembers)
        .values({ workspaceId, userId: bob.id, role: 'member' });
      const bobNewTab = await socketOf(bob, second);
      const message = await sent(annTab, dm.id);

      expect(await bobNewTab.waitFor('message:new')).toEqual(message);
      await settle();
      expect(bobTab.received('message:new')).toEqual([]);
      const [membership] = await db
        .select()
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, bob.id),
          ),
        );
      expect(membership).toBeDefined();
    });

    it('puts their open sockets back when they accept a new invitation', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      await removeBob();
      const [{ email }] = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, bob.id));
      const invitation = await http(owner)
        .post(`/api/workspaces/${workspaceId}/invitations`)
        .send({ email, role: 'member' })
        .expect(201);

      await http(bob)
        .post(`/api/invitations/${invitation.body.id}/accept`)
        .expect(200);
      const message = await sent(annTab, dm.id);

      // The socket opened before the removal, on the other instance.
      expect(await bobTab.waitFor('message:new')).toEqual(message);
    });
  });
});
