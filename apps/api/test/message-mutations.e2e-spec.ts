import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import { messages } from './../src/conversations/conversations.table.js';
import { MessagesService } from './../src/conversations/messages.service.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Message editing (KAN-148) and soft deletion (KAN-153) end to end, on two
// backend instances with the Redis adapter: HTTP mutations, access and
// author checks, tombstones, sync, realtime events and saved copies. Needs
// PostgreSQL with migrations and Redis (`pnpm infra:up`, `pnpm --filter api
// db:migrate`).

/** A UUID no conversation, project or user has. */
const MISSING_CONVERSATION_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
/** A message id (positive bigint) that no message has. */
const MISSING_MESSAGE_ID = '999999999';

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
  editedAt: string | null;
  deletedAt: string | null;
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

describe('Message edit and delete (e2e, PostgreSQL, Redis)', () => {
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
        email: `mutation-${randomUUID()}@example.test`,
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

  function send(
    socket: TestSocket,
    conversationId: string,
    options: { text?: string; parentId?: string } = {},
  ) {
    const payload: Record<string, unknown> = {
      conversationId,
      clientId: randomUUID(),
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

  /** Saves a copy of a message into the user's self chat. */
  async function copy(
    socket: TestSocket,
    selfId: string,
    sourceConversationId: string,
    sourceMessageId: string,
  ): Promise<MessageBody> {
    const ack = (await socket.emitWithAck('message:send', {
      conversationId: selfId,
      clientId: randomUUID(),
      text: 'ignored',
      savedFrom: {
        conversationId: sourceConversationId,
        messageId: sourceMessageId,
      },
    })) as { ok: boolean; message: MessageBody };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  function history(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/messages`);
  }

  function replies(user: TestUser, conversationId: string, messageId: string) {
    return http(user).get(
      `/api/conversations/${conversationId}/messages/${messageId}/replies`,
    );
  }

  function edit(
    user: TestUser,
    conversationId: string,
    messageId: string,
    text: unknown,
  ) {
    return http(user)
      .patch(`/api/conversations/${conversationId}/messages/${messageId}`)
      .send({ text });
  }

  function remove(user: TestUser, conversationId: string, messageId: string) {
    return http(user).delete(
      `/api/conversations/${conversationId}/messages/${messageId}`,
    );
  }

  /** Lets the events of the last change reach every socket. */
  function settle(ms = 200) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  describe('PATCH /api/conversations/:id/messages/:messageId', () => {
    it('edits the author’s message, emits to the room on every instance and syncs', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const annOtherTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob, second);
      const strangerTab = await socketOf(stranger);
      const original = await sent(annTab, dm.id, 'Original');
      expect(await bobTab.waitFor('message:new')).toEqual(original);
      expect(await annOtherTab.waitFor('message:new')).toEqual(original);

      const response = await edit(ann, dm.id, original.id, '  Edited  ').expect(
        200,
      );
      const updated = response.body as MessageBody;

      expect(updated).toMatchObject({
        id: original.id,
        conversationId: dm.id,
        seq: original.seq,
        clientId: original.clientId,
        kind: 'user',
        userId: ann.id,
        text: 'Edited',
        savedFrom: null,
        editedAt: expect.any(String),
        deletedAt: null,
        parentId: null,
        replyCount: 0,
        lastReplyAt: null,
        replyParticipantIds: [],
        createdAt: original.createdAt,
      });
      expect(BigInt(updated.changeSeq)).toBeGreaterThan(
        BigInt(original.changeSeq),
      );

      expect(await bobTab.waitFor('message:updated')).toEqual(updated);
      expect(await annOtherTab.waitFor('message:updated')).toEqual(updated);
      expect(await annTab.waitFor('message:updated')).toEqual(updated);
      await settle();
      expect(strangerTab.received('message:updated')).toEqual([]);

      const page = (await history(bob, dm.id).expect(200)).body as PageBody;
      expect(page).toEqual({
        messages: [updated],
        hasMore: false,
        lastChangeSeq: updated.changeSeq,
      });
      expect(
        await bobTab.emitWithAck('message:sync', {
          conversationId: dm.id,
          afterChangeSeq: original.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [updated],
        hasMore: false,
        lastChangeSeq: updated.changeSeq,
      });

      const again = await edit(ann, dm.id, original.id, 'Edited again').expect(
        200,
      );
      expect(again.body).toMatchObject({
        id: original.id,
        seq: original.seq,
        createdAt: original.createdAt,
        text: 'Edited again',
        editedAt: expect.any(String),
        deletedAt: null,
      });
      expect(BigInt(again.body.changeSeq)).toBeGreaterThan(
        BigInt(updated.changeSeq),
      );
    });

    it('keeps the thread summary, parentId and savedFrom when editing', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const root = await sent(annTab, dm.id, 'Root');
      expect(await bobTab.waitFor('message:new')).toEqual(root);
      const reply = await sent(bobTab, dm.id, 'Reply', root.id);
      expect(await annTab.waitFor('message:new')).toEqual(reply);

      const editedReply = (
        await edit(bob, dm.id, reply.id, 'Edited reply').expect(200)
      ).body as MessageBody;
      expect(editedReply).toMatchObject({
        id: reply.id,
        parentId: root.id,
        text: 'Edited reply',
        replyCount: 0,
        lastReplyAt: null,
        replyParticipantIds: [],
      });

      const editedRoot = (
        await edit(ann, dm.id, root.id, 'Edited root').expect(200)
      ).body as MessageBody;
      expect(editedRoot).toMatchObject({
        id: root.id,
        parentId: null,
        text: 'Edited root',
        replyCount: 1,
        lastReplyAt: reply.createdAt,
        replyParticipantIds: [bob.id],
      });
      const page = (await history(ann, dm.id).expect(200)).body as PageBody;
      expect(page.messages).toEqual([editedRoot]);

      const self = await openSelf(ann);
      const saved = await copy(annTab, self.id, dm.id, root.id);
      expect(saved.savedFrom).toEqual({
        conversationId: dm.id,
        messageId: root.id,
      });
      const editedCopy = (
        await edit(ann, self.id, saved.id, 'Edited copy').expect(200)
      ).body as MessageBody;
      expect(editedCopy).toMatchObject({
        text: 'Edited copy',
        savedFrom: { conversationId: dm.id, messageId: root.id },
      });
    });

    it('refuses non-authors, outsiders, foreign and deleted/system/integration messages', async () => {
      const dm = await openDm(ann, bob);
      const otherDm = await openDm(ann, owner);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const message = await sent(annTab, dm.id, 'Mine');
      const foreign = await sent(annTab, otherDm.id, 'Foreign');
      expect(await bobTab.waitFor('message:new')).toEqual(message);

      const nonAuthor = await edit(bob, dm.id, message.id, 'Hacked').expect(
        403,
      );
      expect(nonAuthor.body).toMatchObject({
        errorCode: 'message_not_author',
      });
      const strangerResponse = await edit(
        stranger,
        dm.id,
        message.id,
        'Hacked',
      ).expect(404);
      const ownerResponse = await edit(
        owner,
        dm.id,
        message.id,
        'Hacked',
      ).expect(404);
      expect(ownerResponse.body).toEqual(strangerResponse.body);
      await edit(ann, dm.id, foreign.id, 'Hacked').expect(404);
      await edit(ann, dm.id, MISSING_MESSAGE_ID, 'Hacked').expect(404);
      expect((await history(ann, dm.id).expect(200)).body.messages).toEqual([
        message,
      ]);

      await remove(ann, dm.id, message.id).expect(200);
      const deletedEdit = await edit(ann, dm.id, message.id, 'Too late').expect(
        409,
      );
      expect(deletedEdit.body).toMatchObject({
        errorCode: 'message_not_editable',
      });

      const group = await http(ann)
        .post(`/api/workspaces/${workspaceId}/groups`)
        .send({ participantIds: [] })
        .expect(201);
      const groupId = group.body.id as string;
      await http(ann)
        .post(`/api/workspaces/${workspaceId}/groups/${groupId}/members`)
        .send({ userId: bob.id })
        .expect(201);
      const groupMessages = (await history(ann, groupId).expect(200)).body
        .messages as MessageBody[];
      const system = groupMessages.find((item) => item.kind === 'system');
      expect(system).toBeDefined();
      const systemEdit = await edit(ann, groupId, system!.id, 'Changed').expect(
        409,
      );
      expect(systemEdit.body).toMatchObject({
        errorCode: 'message_not_editable',
      });
      await remove(ann, groupId, system!.id).expect(409);

      const { message: integration } = await db.transaction((tx) =>
        first.app
          .get(MessagesService)
          .addIntegrationMessage(tx, dm.id, 'PR opened'),
      );
      const integrationEdit = await edit(
        ann,
        dm.id,
        integration.id,
        'Changed',
      ).expect(409);
      expect(integrationEdit.body).toMatchObject({
        errorCode: 'message_not_editable',
      });
      const integrationDelete = await remove(ann, dm.id, integration.id).expect(
        409,
      );
      expect(integrationDelete.body).toMatchObject({
        errorCode: 'message_not_deletable',
      });
    });

    it('validates the text and ids', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, dm.id, 'Text');

      for (const text of ['', '   ', 'a'.repeat(4001), 'a\u0000b']) {
        const response = await edit(ann, dm.id, message.id, text).expect(400);
        expect(response.body).toMatchObject({
          errorCode: 'validation_failed',
        });
      }
      await edit(ann, dm.id, '0', 'Text').expect(400);
      await edit(ann, MISSING_CONVERSATION_ID, message.id, 'Text').expect(404);
    });

    it('allows the author to edit and delete in a read-only DM and in a closed channel', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, dm.id, 'Before');
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${bob.id}`)
        .expect(204);
      const edited = await edit(ann, dm.id, message.id, 'After').expect(200);
      expect(edited.body).toMatchObject({ text: 'After' });
      await remove(ann, dm.id, message.id).expect(200);

      const project = await http(owner)
        .post(`/api/workspaces/${workspaceId}/projects`)
        .send({
          key: 'CLOSED',
          name: 'Closed',
          members: [{ userId: ann.id, role: 'project_admin' }],
        })
        .expect(201);
      const channel = await http(ann)
        .post(
          `/api/workspaces/${workspaceId}/projects/${project.body.id}/channels`,
        )
        .send({ name: 'Secret', isPrivate: true })
        .expect(201);
      const channelId = channel.body.id as string;
      const closedTab = await socketOf(ann);
      const closed = await sent(closedTab, channelId, 'Closed text');

      await edit(owner, channelId, closed.id, 'Hacked').expect(404);
      const editedClosed = await edit(
        ann,
        channelId,
        closed.id,
        'Closed edit',
      ).expect(200);
      expect(editedClosed.body).toMatchObject({ text: 'Closed edit' });
      const deletedClosed = await remove(ann, channelId, closed.id).expect(200);
      expect(deletedClosed.body).toMatchObject({ text: '', parentId: null });
    });

    it('serializes concurrent edits without gaps or duplicates', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const original = await sent(annTab, dm.id, 'Start');

      const [firstEdit, secondEdit] = await Promise.all([
        edit(ann, dm.id, original.id, 'First').expect(200),
        edit(ann, dm.id, original.id, 'Second').expect(200),
      ]);
      const changes = [firstEdit.body, secondEdit.body] as MessageBody[];
      const changeSeqs = changes
        .map((change) => BigInt(change.changeSeq))
        .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      expect(changeSeqs).toEqual([
        BigInt(original.changeSeq) + 1n,
        BigInt(original.changeSeq) + 2n,
      ]);

      const latest = changes.reduce((left, right) =>
        BigInt(left.changeSeq) > BigInt(right.changeSeq) ? left : right,
      );
      const page = (await history(bob, dm.id).expect(200)).body as PageBody;
      expect(page).toMatchObject({
        hasMore: false,
        lastChangeSeq: latest.changeSeq,
      });
      expect(page.messages).toEqual([latest]);
    });
  });

  describe('DELETE /api/conversations/:id/messages/:messageId', () => {
    it('soft-deletes a root with replies into a tombstone everywhere', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const annOtherTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob, second);
      const strangerTab = await socketOf(stranger);
      const root = await sent(annTab, dm.id, 'Secret root');
      expect(await bobTab.waitFor('message:new')).toEqual(root);
      expect(await annOtherTab.waitFor('message:new')).toEqual(root);
      const reply = await sent(bobTab, dm.id, 'Reply', root.id);
      expect(await annTab.waitFor('message:new')).toEqual(reply);
      expect(await annOtherTab.waitFor('message:new', 2)).toEqual(reply);

      const response = await remove(ann, dm.id, root.id).expect(200);
      const tombstone = response.body as MessageBody;
      expect(tombstone).toMatchObject({
        id: root.id,
        conversationId: dm.id,
        seq: root.seq,
        clientId: root.clientId,
        kind: 'user',
        userId: ann.id,
        text: '',
        savedFrom: null,
        editedAt: null,
        deletedAt: expect.any(String),
        parentId: null,
        replyCount: 1,
        lastReplyAt: reply.createdAt,
        replyParticipantIds: [bob.id],
        createdAt: root.createdAt,
      });
      expect(BigInt(tombstone.changeSeq)).toBeGreaterThan(
        BigInt(reply.changeSeq),
      );

      expect(await bobTab.waitFor('message:updated')).toEqual(tombstone);
      expect(await annOtherTab.waitFor('message:updated')).toEqual(tombstone);
      expect(await annTab.waitFor('message:updated')).toEqual(tombstone);
      await settle();
      expect(strangerTab.received('message:updated')).toEqual([]);

      const [row] = await db
        .select({
          text: messages.text,
          seq: messages.seq,
          deletedAt: messages.deletedAt,
        })
        .from(messages)
        .where(eq(messages.id, root.id));
      expect(row).toMatchObject({ text: '', seq: root.seq });
      expect(row?.deletedAt).toBeInstanceOf(Date);

      const page = (await history(bob, dm.id).expect(200)).body as PageBody;
      expect(page).toEqual({
        messages: [tombstone],
        hasMore: false,
        lastChangeSeq: tombstone.changeSeq,
      });
      expect(JSON.stringify(page)).not.toContain('Secret root');
      const thread = (await replies(ann, dm.id, root.id).expect(200))
        .body as PageBody;
      expect(thread.messages).toEqual([reply]);
      expect(
        await bobTab.emitWithAck('message:sync', {
          conversationId: dm.id,
          afterChangeSeq: reply.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [tombstone],
        hasMore: false,
        lastChangeSeq: tombstone.changeSeq,
      });

      expect(
        await send(bobTab, dm.id, { text: 'Late reply', parentId: root.id }),
      ).toEqual({ ok: false, error: 'invalid_payload' });
      const editDeleted = await edit(ann, dm.id, root.id, 'Restore?').expect(
        409,
      );
      expect(editDeleted.body).toMatchObject({
        errorCode: 'message_not_editable',
      });

      const again = await remove(ann, dm.id, root.id).expect(200);
      expect(again.body).toEqual(tombstone);
      expect(await bobTab.waitFor('message:updated', 2)).toEqual(tombstone);
      expect(await annTab.waitFor('message:updated', 2)).toEqual(tombstone);
      expect(await annOtherTab.waitFor('message:updated', 2)).toEqual(
        tombstone,
      );
      await settle();
      expect(bobTab.received('message:updated')).toHaveLength(2);
      expect(annTab.received('message:updated')).toHaveLength(2);
      expect(annOtherTab.received('message:updated')).toHaveLength(2);
    });

    it('returns a deleted reply as a tombstone in its thread', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const root = await sent(annTab, dm.id, 'Root');
      expect(await bobTab.waitFor('message:new')).toEqual(root);
      const reply = await sent(bobTab, dm.id, 'Reply', root.id);
      expect(await annTab.waitFor('message:new')).toEqual(reply);

      const tombstone = (await remove(bob, dm.id, reply.id).expect(200))
        .body as MessageBody;
      expect(tombstone).toMatchObject({
        id: reply.id,
        seq: reply.seq,
        text: '',
        deletedAt: expect.any(String),
        parentId: root.id,
        replyCount: 0,
        lastReplyAt: null,
      });
      const thread = (await replies(ann, dm.id, root.id).expect(200))
        .body as PageBody;
      expect(thread.messages).toEqual([tombstone]);
      const roots = ((await history(ann, dm.id).expect(200)).body as PageBody)
        .messages;
      expect(roots).toHaveLength(1);
      expect(roots[0]).toMatchObject({
        id: root.id,
        text: 'Root',
        replyCount: 1,
        replyParticipantIds: [bob.id],
      });
    });

    it('refuses non-authors, outsiders, foreign and system messages', async () => {
      const dm = await openDm(ann, bob);
      const otherDm = await openDm(ann, owner);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const message = await sent(annTab, dm.id, 'Mine');
      const foreign = await sent(annTab, otherDm.id, 'Foreign');
      expect(await bobTab.waitFor('message:new')).toEqual(message);

      const nonAuthor = await remove(bob, dm.id, message.id).expect(403);
      expect(nonAuthor.body).toMatchObject({
        errorCode: 'message_not_author',
      });
      const strangerResponse = await remove(stranger, dm.id, message.id).expect(
        404,
      );
      const ownerResponse = await remove(owner, dm.id, message.id).expect(404);
      expect(ownerResponse.body).toEqual(strangerResponse.body);
      await remove(ann, dm.id, foreign.id).expect(404);
      await remove(ann, dm.id, MISSING_MESSAGE_ID).expect(404);
      const page = (await history(ann, dm.id).expect(200)).body as PageBody;
      expect(page.messages).toEqual([message]);

      const group = await http(ann)
        .post(`/api/workspaces/${workspaceId}/groups`)
        .send({ participantIds: [] })
        .expect(201);
      const groupId = group.body.id as string;
      await http(ann)
        .post(`/api/workspaces/${workspaceId}/groups/${groupId}/members`)
        .send({ userId: bob.id })
        .expect(201);
      const system = (
        (await history(ann, groupId).expect(200)).body.messages as MessageBody[]
      ).find((item) => item.kind === 'system');
      expect(system).toBeDefined();
      const systemDelete = await remove(ann, groupId, system!.id).expect(409);
      expect(systemDelete.body).toMatchObject({
        errorCode: 'message_not_deletable',
      });
    });

    it('serializes concurrent deletes: both return the same tombstone and republish it', async () => {
      const dm = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const message = await sent(annTab, dm.id, 'Once');
      expect(await bobTab.waitFor('message:new')).toEqual(message);

      const [firstDelete, secondDelete] = await Promise.all([
        remove(ann, dm.id, message.id).expect(200),
        remove(ann, dm.id, message.id).expect(200),
      ]);
      expect(secondDelete.body).toEqual(firstDelete.body);
      const tombstone = firstDelete.body as MessageBody;
      expect(BigInt(tombstone.changeSeq)).toBe(BigInt(message.changeSeq) + 1n);
      expect(await bobTab.waitFor('message:updated')).toEqual(tombstone);
      expect(await bobTab.waitFor('message:updated', 2)).toEqual(tombstone);
      await settle();
      expect(bobTab.received('message:updated')).toHaveLength(2);
    });
  });
});
