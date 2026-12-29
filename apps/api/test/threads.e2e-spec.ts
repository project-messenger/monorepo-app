import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import { MessagesService } from './../src/conversations/messages.service.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Reply threads end to end (KAN-123): root-only history, the replies
// endpoint, validation of parentId, thread summary, message:new in the
// conversation room and message:sync, in every conversation kind. Needs
// PostgreSQL with migrations and Redis (`pnpm infra:up`, `pnpm --filter api
// db:migrate`).

/** An id no conversation, project or user has. */
const MISSING_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  cookie: string;
}

interface MessageBody {
  id: string;
  conversationId: string;
  seq: string;
  changeSeq: string;
  clientId: string;
  kind: 'user' | 'system' | 'integration';
  userId: string | null;
  text: string;
  savedFrom: { conversationId: string; messageId: string } | null;
  parentId: string | null;
  replyCount: number;
  lastReplyAt: string | null;
  replyParticipantIds: string[];
  createdAt: string;
}

interface PageBody {
  messages: MessageBody[];
  hasMore: boolean;
  lastChangeSeq: string;
}

describe('Reply threads (e2e, PostgreSQL, Redis)', () => {
  // The frontend origin of e2e runs (vitest.config.e2e.ts).
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const openSockets: TestSocket[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  // A new team for every test: owner, ann and bob are members; stranger is not.
  let owner: TestUser;
  let ann: TestUser;
  let bob: TestUser;
  let stranger: TestUser;
  let workspaceId: string;

  async function startInstance(): Promise<Instance> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication<INestApplication<Server>>();
    try {
      setupApp(app);
      await connectWebSockets(app);
      await app.listen(0, '127.0.0.1');
    } catch (err) {
      await app.close();
      throw err;
    }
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
    workspaceId = response.body.id as string;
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
    try {
      // Conversations go with their workspace, the rest with the users.
      if (db && workspaceIds.length > 0) {
        await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
      }
      if (db && userIds.length > 0) {
        await db.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      await Promise.all(
        [first, second].filter(Boolean).map((instance) => instance.app.close()),
      );
    }
  });

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `threads-${randomUUID()}@example.test`,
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
    // Every event waits for the room joins (RealtimeGateway), so the ack of
    // this event means the socket is ready to receive `message:new`.
    await result.socket.emitWithAck('message:sync', {
      conversationId: randomUUID(),
      afterChangeSeq: null,
    });
    return result.socket;
  }

  async function openDm(
    user: TestUser,
    other: { id: string },
  ): Promise<{ id: string }> {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/direct-messages`)
      .send({ userId: other.id })
      .expect(200);
    return response.body as { id: string };
  }

  async function openSelf(user: TestUser): Promise<{ id: string }> {
    const response = await http(user)
      .get(`/api/workspaces/${workspaceId}/self-chat`)
      .expect(200);
    return response.body as { id: string };
  }

  async function createGroup(
    user: TestUser,
    participantIds: string[],
  ): Promise<{ id: string }> {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/groups`)
      .send({ participantIds })
      .expect(201);
    return response.body as { id: string };
  }

  async function openDefaultChannel(): Promise<string> {
    const project = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: 'SITE',
        name: 'Site',
        members: [
          { userId: ann.id, role: 'project_admin' },
          { userId: bob.id, role: 'developer' },
        ],
      })
      .expect(201);
    const response = await http(ann)
      .get(
        `/api/workspaces/${workspaceId}/projects/${project.body.id}/channels`,
      )
      .expect(200);
    const channel = (response.body as { id: string; name: string }[]).find(
      (item) => item.name === 'Обсуждения',
    );
    if (!channel) throw new Error('The default channel is missing');
    return channel.id;
  }

  function history(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/messages`);
  }

  function replies(user: TestUser, conversationId: string, messageId: string) {
    return http(user).get(
      `/api/conversations/${conversationId}/messages/${messageId}/replies`,
    );
  }

  function send(
    socket: TestSocket,
    conversationId: string,
    options: {
      text?: string;
      parentId?: unknown;
      clientId?: string;
    } = {},
  ) {
    const payload: Record<string, unknown> = {
      conversationId,
      clientId: options.clientId ?? randomUUID(),
      text: options.text ?? 'Hi',
    };
    if (options.parentId !== undefined) payload.parentId = options.parentId;
    return socket.emitWithAck('message:send', payload);
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text = 'Hi',
    parentId?: string,
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, { text, parentId })) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  /** Lets the events of the last change reach every socket. */
  function settle(ms = 250) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  describe('GET /api/conversations/:id/messages', () => {
    it('returns only roots and pages over roots, with the thread summary', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const root1 = await sent(annTab, dm.id, 'one');
      const reply1 = await sent(annTab, dm.id, 'reply one', root1.id);
      const root2 = await sent(annTab, dm.id, 'two');
      const reply2 = await sent(annTab, dm.id, 'reply two', root2.id);
      const root3 = await sent(annTab, dm.id, 'three');

      const latest = await history(bob, dm.id).query({ limit: 2 }).expect(200);
      const latestBody = latest.body as PageBody;
      expect(latestBody).toMatchObject({
        hasMore: true,
        lastChangeSeq: root3.seq,
      });
      expect(latestBody.messages.map((message) => message.id)).toEqual([
        root2.id,
        root3.id,
      ]);
      expect(latestBody.messages[0]).toMatchObject({
        id: root2.id,
        parentId: null,
        replyCount: 1,
        lastReplyAt: reply2.createdAt,
        replyParticipantIds: [ann.id],
      });
      expect(latestBody.messages[1]).toMatchObject({
        id: root3.id,
        parentId: null,
        replyCount: 0,
        lastReplyAt: null,
        replyParticipantIds: [],
      });

      const older = await history(bob, dm.id)
        .query({ limit: 2, beforeSeq: root2.seq })
        .expect(200);
      const olderBody = older.body as PageBody;
      expect(olderBody).toMatchObject({
        hasMore: false,
        lastChangeSeq: root3.seq,
      });
      expect(olderBody.messages.map((message) => message.id)).toEqual([
        root1.id,
      ]);
      expect(olderBody.messages[0]).toMatchObject({
        id: root1.id,
        parentId: null,
        replyCount: 1,
        lastReplyAt: reply1.createdAt,
        replyParticipantIds: [ann.id],
      });
    });
  });

  describe('GET /api/conversations/:id/messages/:messageId/replies', () => {
    it('pages replies and answers an empty thread', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const root = await sent(annTab, dm.id, 'root');
      const rootWithoutReplies = await sent(annTab, dm.id, 'no replies');

      const empty = await replies(bob, dm.id, rootWithoutReplies.id).expect(
        200,
      );
      expect(empty.body).toEqual({
        messages: [],
        hasMore: false,
        lastChangeSeq: rootWithoutReplies.seq,
      });

      const reply1 = await sent(bobTab, dm.id, 'r1', root.id);
      const reply2 = await sent(annTab, dm.id, 'r2', root.id);
      const reply3 = await sent(bobTab, dm.id, 'r3', root.id);

      const page = await replies(bob, dm.id, root.id)
        .query({ limit: 2 })
        .expect(200);
      const pageBody = page.body as PageBody;
      expect(pageBody).toMatchObject({
        hasMore: true,
        lastChangeSeq: reply3.seq,
      });
      expect(pageBody.messages.map((message) => message.id)).toEqual([
        reply2.id,
        reply3.id,
      ]);
      for (const message of pageBody.messages) {
        expect(message).toMatchObject({
          parentId: root.id,
          replyCount: 0,
          lastReplyAt: null,
          replyParticipantIds: [],
        });
      }

      const older = await replies(bob, dm.id, root.id)
        .query({ limit: 2, beforeSeq: reply2.seq })
        .expect(200);
      const olderBody = older.body as PageBody;
      expect(olderBody).toMatchObject({
        hasMore: false,
        lastChangeSeq: reply3.seq,
      });
      expect(olderBody.messages.map((message) => message.id)).toEqual([
        reply1.id,
      ]);
    });

    it('answers 404 for a reply, a foreign or missing message and an inaccessible conversation', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const root = await sent(annTab, dm.id, 'root');
      const reply = await sent(annTab, dm.id, 'reply', root.id);
      const self = await openSelf(ann);
      const foreign = await sent(annTab, self.id, 'foreign');

      for (const messageId of [reply.id, foreign.id, '999999999']) {
        const response = await replies(ann, dm.id, messageId).expect(404);
        expect(response.body).not.toHaveProperty('errorCode');
      }
      const outsider = await replies(stranger, dm.id, root.id).expect(404);
      expect(outsider.body).not.toHaveProperty('errorCode');
      const noConversation = await replies(ann, MISSING_ID, root.id).expect(
        404,
      );
      expect(noConversation.body).not.toHaveProperty('errorCode');

      await replies(ann, dm.id, 'abc').expect(400);
      await replies(ann, dm.id, root.id).query({ limit: 0 }).expect(400);
      await replies(ann, dm.id, root.id).query({ beforeSeq: '-1' }).expect(400);
    });
  });

  it('keeps a system root in history and refuses replies to it', async () => {
    const group = await createGroup(owner, [ann.id]);
    await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups/${group.id}/members`)
      .send({ userId: bob.id })
      .expect(201);
    const ownerTab = await socketOf(owner);

    const page = await history(owner, group.id).expect(200);
    const messages = (page.body as PageBody).messages;
    expect(messages).toHaveLength(1);
    const system = messages[0]!;
    expect(system).toMatchObject({
      kind: 'system',
      userId: null,
      parentId: null,
      replyCount: 0,
      lastReplyAt: null,
      replyParticipantIds: [],
    });

    expect(
      await send(ownerTab, group.id, {
        text: 'reply to system',
        parentId: system.id,
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });
    const response = await replies(owner, group.id, system.id).expect(404);
    expect(response.body).not.toHaveProperty('errorCode');
  });

  it('allows replies to an integration root and counts integration replies in the summary', async () => {
    const group = await createGroup(owner, [ann.id]);
    const messages = first.app.get(MessagesService);
    const { message: root } = await db.transaction((tx) =>
      messages.addIntegrationMessage(
        tx,
        group.id,
        'PR по задаче SITE-1 открыт.',
      ),
    );
    expect(root).toMatchObject({
      kind: 'integration',
      userId: null,
      parentId: null,
      text: 'PR по задаче SITE-1 открыт.',
    });
    const { message: integrationReply } = await db.transaction((tx) =>
      messages.addIntegrationMessage(
        tx,
        group.id,
        'Проверки PR по задаче SITE-1 завершены.',
        root.id,
      ),
    );
    expect(integrationReply.parentId).toBe(root.id);

    const annTab = await socketOf(ann);
    const reply = await sent(annTab, group.id, 'Посмотрю', root.id);
    expect(reply).toMatchObject({
      kind: 'user',
      userId: ann.id,
      parentId: root.id,
    });

    const page = await history(ann, group.id).expect(200);
    const roots = (page.body as PageBody).messages;
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({
      id: root.id,
      kind: 'integration',
      userId: null,
      replyCount: 2,
      lastReplyAt: reply.createdAt,
      replyParticipantIds: [ann.id],
    });
    const thread = await replies(ann, group.id, root.id).expect(200);
    expect((thread.body as PageBody).messages).toMatchObject([
      {
        id: integrationReply.id,
        kind: 'integration',
        userId: null,
        parentId: root.id,
      },
      {
        id: reply.id,
        kind: 'user',
        userId: ann.id,
        parentId: root.id,
      },
    ]);
  });

  describe('message:send with parentId', () => {
    it('saves a reply, delivers it to the room with parentId and returns it on a retry', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const root = await sent(annTab, dm.id, 'root');
      expect(await bobTab.waitFor('message:new')).toEqual(root);
      const clientId = randomUUID();

      const ack = await send(annTab, dm.id, {
        text: 'reply',
        parentId: root.id,
        clientId,
      });
      expect(ack).toMatchObject({
        ok: true,
        message: {
          conversationId: dm.id,
          parentId: root.id,
          clientId,
          text: 'reply',
          userId: ann.id,
          replyCount: 0,
          lastReplyAt: null,
          replyParticipantIds: [],
        },
      });
      const reply = (ack as { message: MessageBody }).message;
      expect(await bobTab.waitFor('message:new', 2)).toEqual(reply);
      await settle();
      expect(annTab.received('message:new')).toEqual([]);
      expect(bobTab.received('message:updated')).toEqual([]);

      const otherRoot = await sent(annTab, dm.id, 'other root');
      // The retry returns the saved reply with its own parentId even though
      // the payload names another one.
      const retry = await annTab.emitWithAck('message:send', {
        conversationId: dm.id,
        clientId,
        text: 'changed text',
        parentId: otherRoot.id,
      });
      expect(retry).toEqual(ack);

      const page = await history(bob, dm.id).expect(200);
      expect(
        (page.body as PageBody).messages.map((message) => message.id),
      ).toEqual([root.id, otherRoot.id]);
      const thread = await replies(bob, dm.id, root.id).expect(200);
      expect((thread.body as PageBody).messages).toHaveLength(1);
    });

    it('refuses a parentId of another conversation, a reply, a missing message or a bad value', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const self = await openSelf(ann);
      const foreignRoot = await sent(annTab, self.id, 'foreign');
      const root = await sent(annTab, dm.id, 'root');
      const reply = await sent(annTab, dm.id, 'reply', root.id);
      const lastChangeSeq = (await history(ann, dm.id).expect(200)).body
        .lastChangeSeq as string;

      for (const parentId of [
        reply.id,
        foreignRoot.id,
        '999999999',
        '0',
        'abc',
        null,
      ]) {
        expect(await send(annTab, dm.id, { text: 'bad', parentId })).toEqual({
          ok: false,
          error: 'invalid_payload',
        });
      }
      expect((await history(ann, dm.id).expect(200)).body.lastChangeSeq).toBe(
        lastChangeSeq,
      );

      const strangerTab = await socketOf(stranger);
      expect(
        await send(strangerTab, dm.id, {
          text: 'outsider reply',
          parentId: root.id,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
    });
  });

  it('maps thread summary with unique authors, latest first, in history, sync and retry', async () => {
    const group = await createGroup(owner, [ann.id, bob.id]);
    const ownerTab = await socketOf(owner);
    const annTab = await socketOf(ann, second);
    const bobTab = await socketOf(bob);
    const rootClientId = randomUUID();
    const rootAck = await send(ownerTab, group.id, {
      text: 'root',
      clientId: rootClientId,
    });
    const root = (rootAck as { message: MessageBody }).message;
    expect(await annTab.waitFor('message:new')).toEqual(root);
    expect(await bobTab.waitFor('message:new')).toEqual(root);

    const reply1 = await sent(annTab, group.id, 'r1', root.id);
    expect(await ownerTab.waitFor('message:new', 1)).toEqual(reply1);
    const reply2 = await sent(bobTab, group.id, 'r2', root.id);
    expect(await ownerTab.waitFor('message:new', 2)).toEqual(reply2);
    const reply3 = await sent(annTab, group.id, 'r3', root.id);
    expect(await ownerTab.waitFor('message:new', 3)).toEqual(reply3);

    const summary = {
      replyCount: 3,
      lastReplyAt: reply3.createdAt,
      replyParticipantIds: [ann.id, bob.id],
    };
    const page = await history(bob, group.id).expect(200);
    const roots = (page.body as PageBody).messages;
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ id: root.id, ...summary });

    const sync = (await ownerTab.emitWithAck('message:sync', {
      conversationId: group.id,
      afterChangeSeq: null,
    })) as PageBody & { ok: true };
    expect(sync).toMatchObject({
      ok: true,
      hasMore: false,
      lastChangeSeq: reply3.seq,
    });
    expect(sync.messages.map((message) => message.id)).toEqual([
      root.id,
      reply1.id,
      reply2.id,
      reply3.id,
    ]);
    expect(sync.messages[0]).toMatchObject({ id: root.id, ...summary });
    for (const reply of sync.messages.slice(1)) {
      expect(reply).toMatchObject({
        parentId: root.id,
        replyCount: 0,
        lastReplyAt: null,
        replyParticipantIds: [],
      });
    }
    const afterRoot = (await ownerTab.emitWithAck('message:sync', {
      conversationId: group.id,
      afterChangeSeq: root.changeSeq,
    })) as { messages: MessageBody[] };
    expect(afterRoot.messages.map((message) => message.id)).toEqual([
      reply1.id,
      reply2.id,
      reply3.id,
    ]);

    const retry = await ownerTab.emitWithAck('message:send', {
      conversationId: group.id,
      clientId: rootClientId,
      text: 'root retry',
    });
    expect(retry).toMatchObject({
      ok: true,
      message: { id: root.id, ...summary },
    });
  });

  it('supports replies in a project channel', async () => {
    const channelId = await openDefaultChannel();
    const annTab = await socketOf(ann);
    const bobTab = await socketOf(bob, second);
    const root = await sent(annTab, channelId, 'root');
    expect(await bobTab.waitFor('message:new')).toEqual(root);

    const reply = await sent(bobTab, channelId, 'reply', root.id);
    expect(reply.parentId).toBe(root.id);
    expect(await annTab.waitFor('message:new')).toEqual(reply);
    await settle();
    expect(bobTab.received('message:new')).toHaveLength(1);

    const page = await history(ann, channelId).expect(200);
    const roots = (page.body as PageBody).messages;
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({
      id: root.id,
      replyCount: 1,
      lastReplyAt: reply.createdAt,
      replyParticipantIds: [bob.id],
    });
    const thread = await replies(ann, channelId, root.id).expect(200);
    expect((thread.body as PageBody).messages).toEqual([reply]);
  });

  it('supports replies in the self chat and delivers them to the owner’s other tabs', async () => {
    const self = await openSelf(ann);
    const annTab = await socketOf(ann);
    const annOtherTab = await socketOf(ann, second);
    const root = await sent(annTab, self.id, 'note');
    expect(await annOtherTab.waitFor('message:new')).toEqual(root);

    const reply = await sent(annTab, self.id, 'reply', root.id);
    expect(await annOtherTab.waitFor('message:new', 2)).toEqual(reply);
    await settle();
    expect(annTab.received('message:new')).toEqual([]);

    const page = await history(ann, self.id).expect(200);
    const roots = (page.body as PageBody).messages;
    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({
      id: root.id,
      replyCount: 1,
      lastReplyAt: reply.createdAt,
      replyParticipantIds: [ann.id],
    });
    const thread = await replies(ann, self.id, root.id).expect(200);
    expect((thread.body as PageBody).messages).toEqual([reply]);
  });
});
