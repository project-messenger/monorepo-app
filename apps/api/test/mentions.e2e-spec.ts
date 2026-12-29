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
import { messageMentions } from './../src/conversations/conversations.table.js';
import type { Database } from './../src/database/database.js';
import { notifications as notificationsTable } from './../src/notifications/notifications.table.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Message mentions and mention notifications (KAN-154) end to end, on two
// backend instances with the Redis adapter: mentions on send/edit/delete,
// access validation, notifications, private-channel access loss, idempotency
// and realtime events. Needs PostgreSQL with migrations and Redis
// (`pnpm infra:up`, `pnpm --filter api db:migrate`).

const MISSING_USER_ID = '00000000-0000-4000-8000-000000000000';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  name: string;
  cookie: string;
}

interface MessageMentionBody {
  userId: string;
  name: string;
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
  mentions: MessageMentionBody[];
  savedFrom: { conversationId: string; messageId: string } | null;
  editedAt: string | null;
  deletedAt: string | null;
  parentId: string | null;
}

interface NotificationChangedBody {
  kind: 'created' | 'read' | 'removed';
  type: 'workspace_invitation' | 'mention';
  notificationId: string;
  conversationId?: string;
  messageId?: string;
  rootMessageId?: string | null;
  invitationId?: string;
}

interface NotificationBody {
  id: string;
  type: 'workspace_invitation' | 'mention';
  data: {
    conversationId?: string;
    messageId?: string;
    rootMessageId?: string | null;
    author?: { id: string; name: string };
  };
  createdAt: string;
  readAt: string | null;
}

describe('Message mentions and mention notifications (e2e, PostgreSQL, Redis)', () => {
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const openSockets: TestSocket[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  let owner: TestUser;
  let ann: TestUser;
  let bob: TestUser;
  let stranger: TestUser;
  let workspaceId: string;
  let nextProjectKey = 0;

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
      ['Olga Owner', 'Ann Member', 'Bob Member', 'Sergey Stranger'].map(
        createUser,
      ),
    );
    const response = await http(owner)
      .post('/api/workspaces')
      .send({ name: 'Mentions team' })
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
        email: `mentions-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await first.app.get(SessionService).create(user.id);
    return {
      id: user.id,
      name,
      cookie: issued.cookie.split(';')[0],
    };
  }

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

  async function createGroup(participantIds: string[]): Promise<string> {
    const response = await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups`)
      .send({ participantIds })
      .expect(201);
    return response.body.id as string;
  }

  async function openDm(other: TestUser): Promise<string> {
    const response = await http(owner)
      .post(`/api/workspaces/${workspaceId}/direct-messages`)
      .send({ userId: other.id })
      .expect(200);
    return response.body.id as string;
  }

  async function createPrivateChannelWithAnn(): Promise<{
    projectId: string;
    channelId: string;
  }> {
    nextProjectKey += 1;
    const project = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: `M${nextProjectKey}`,
        name: `Mentions ${nextProjectKey}`,
        members: [{ userId: ann.id, role: 'developer' }],
      })
      .expect(201);
    const projectId = project.body.id as string;
    const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
    const channel = await http(owner)
      .post(channelsPath)
      .send({ name: 'Secret', isPrivate: true })
      .expect(201);
    const channelId = channel.body.id as string;
    await http(owner)
      .post(`${channelsPath}/${channelId}/members`)
      .send({ userId: ann.id })
      .expect(201);
    return { projectId, channelId };
  }

  function send(
    socket: TestSocket,
    conversationId: string,
    text: string,
    clientId = randomUUID(),
  ) {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId,
      text,
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text: string,
    clientId = randomUUID(),
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, text, clientId)) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  function edit(
    user: TestUser,
    conversationId: string,
    messageId: string,
    text: string,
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

  function history(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/messages`);
  }

  function notifications(user: TestUser) {
    return http(user).get('/api/notifications');
  }

  function mention(id: string) {
    return `<@${id}>`;
  }

  function settle(ms = 250) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  describe('sending mentions', () => {
    it('stores one and several mentions, collapses duplicates, skips self notifications and returns them in history and sync', async () => {
      const groupId = await createGroup([ann.id, bob.id]);
      const ownerTab = await socketOf(owner, second);
      const ownerOtherTab = await socketOf(owner);
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob);
      const strangerTab = await socketOf(stranger);

      const text = `Hi ${mention(ann.id)} ${mention(bob.id)} ${mention(ann.id)} and ${mention(owner.id)}`;
      const message = await sent(ownerTab, groupId, text);

      expect(message.mentions).toEqual([
        { userId: ann.id, name: 'Ann Member' },
        { userId: bob.id, name: 'Bob Member' },
        { userId: owner.id, name: 'Olga Owner' },
      ]);
      expect(await ownerOtherTab.waitFor('message:new')).toEqual(message);
      expect(await annTab.waitFor('message:new')).toEqual(message);
      expect(await bobTab.waitFor('message:new')).toEqual(message);

      const annCreated = (await annTab.waitFor(
        'notification:changed',
      )) as NotificationChangedBody;
      const bobCreated = (await bobTab.waitFor(
        'notification:changed',
      )) as NotificationChangedBody;
      expect(annCreated).toEqual({
        kind: 'created',
        type: 'mention',
        notificationId: expect.any(String),
        conversationId: groupId,
        messageId: message.id,
        rootMessageId: null,
      });
      expect(bobCreated).toEqual({
        kind: 'created',
        type: 'mention',
        notificationId: expect.any(String),
        conversationId: groupId,
        messageId: message.id,
        rootMessageId: null,
      });
      expect(annCreated.notificationId).not.toBe(bobCreated.notificationId);
      await settle();
      expect(ownerOtherTab.received('notification:changed')).toEqual([]);
      expect(strangerTab.received('notification:changed')).toEqual([]);
      expect(strangerTab.received('message:new')).toEqual([]);

      const annNotifications = (await notifications(ann).expect(200))
        .body as NotificationBody[];
      expect(annNotifications).toEqual([
        {
          id: annCreated.notificationId,
          type: 'mention',
          data: {
            conversationId: groupId,
            messageId: message.id,
            rootMessageId: null,
            author: { id: owner.id, name: 'Olga Owner' },
          },
          createdAt: expect.any(String),
          readAt: null,
        },
      ]);
      await notifications(owner).expect(200, []);
      expect((await notifications(bob).expect(200)).body).toEqual([
        expect.objectContaining({
          id: bobCreated.notificationId,
          type: 'mention',
        }),
      ]);

      const page = (await history(bob, groupId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(page.messages.at(-1)).toEqual(message);

      const previousSeq = (BigInt(message.changeSeq) - 1n).toString();
      expect(
        await annTab.emitWithAck('message:sync', {
          conversationId: groupId,
          afterChangeSeq: previousSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [message],
        hasMore: false,
        lastChangeSeq: message.changeSeq,
      });
    });

    it('rejects unknown, non-participant and out-of-workspace mentions without writing', async () => {
      await createGroup([bob.id]);
      const dmId = await openDm(ann);
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann, second);

      for (const invalidText of [
        `Hi ${mention(bob.id)}`, // in the workspace and another group, not this DM
        `Hi ${mention(stranger.id)}`, // outside the workspace
        `Hi ${mention(MISSING_USER_ID)}`, // no such user
      ]) {
        expect(await send(ownerTab, dmId, invalidText)).toEqual({
          ok: false,
          error: 'invalid_payload',
        });
      }
      await settle();
      expect(annTab.received('message:new')).toEqual([]);
      expect((await history(owner, dmId).expect(200)).body).toMatchObject({
        messages: [],
        lastChangeSeq: '0',
      });

      const valid = await sent(
        ownerTab,
        dmId,
        `Hi ${mention(ann.id)} and ${mention(ann.id)}`,
      );
      expect(valid.mentions).toEqual([{ userId: ann.id, name: 'Ann Member' }]);
      expect(await annTab.waitFor('message:new')).toEqual(valid);
    });

    it('answers read_only before mention validation in a read-only DM', async () => {
      const dmId = await openDm(ann);
      const ownerTab = await socketOf(owner);
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${ann.id}`)
        .expect(204);

      expect(await send(ownerTab, dmId, `Hi ${mention(ann.id)}`)).toEqual({
        ok: false,
        error: 'read_only',
      });
      expect((await history(owner, dmId).expect(200)).body).toMatchObject({
        messages: [],
        lastChangeSeq: '0',
      });
      await notifications(ann).expect(200, []);
    });
  });

  describe('editing, deleting and idempotency', () => {
    it('diffs mentions and notifications on edits, removes them on soft delete and emits typed events', async () => {
      const groupId = await createGroup([ann.id, bob.id]);
      const ownerTab = await socketOf(owner, second);
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob);

      const message = await sent(ownerTab, groupId, 'Hi');
      expect(await annTab.waitFor('message:new')).toEqual(message);
      expect(await bobTab.waitFor('message:new')).toEqual(message);

      const addedAnn = await edit(
        owner,
        groupId,
        message.id,
        `Hi ${mention(ann.id)}`,
      ).expect(200);
      expect(addedAnn.body).toMatchObject({
        text: `Hi ${mention(ann.id)}`,
        mentions: [{ userId: ann.id, name: 'Ann Member' }],
      });
      expect(await annTab.waitFor('message:updated')).toEqual(addedAnn.body);
      expect(await bobTab.waitFor('message:updated')).toEqual(addedAnn.body);
      const annCreated = (await annTab.waitFor(
        'notification:changed',
      )) as NotificationChangedBody;
      expect(annCreated).toEqual({
        kind: 'created',
        type: 'mention',
        notificationId: expect.any(String),
        conversationId: groupId,
        messageId: message.id,
        rootMessageId: null,
      });
      await settle();
      expect(bobTab.received('notification:changed')).toEqual([]);

      const addedBob = await edit(
        owner,
        groupId,
        message.id,
        `Hi ${mention(ann.id)} ${mention(bob.id)}`,
      ).expect(200);
      expect(addedBob.body).toMatchObject({
        mentions: [
          { userId: ann.id, name: 'Ann Member' },
          { userId: bob.id, name: 'Bob Member' },
        ],
      });
      expect(await bobTab.waitFor('message:updated', 2)).toEqual(addedBob.body);
      const bobCreated = (await bobTab.waitFor(
        'notification:changed',
      )) as NotificationChangedBody;
      expect(bobCreated).toEqual({
        kind: 'created',
        type: 'mention',
        notificationId: expect.any(String),
        conversationId: groupId,
        messageId: message.id,
        rootMessageId: null,
      });
      await settle();
      expect(annTab.received('notification:changed')).toHaveLength(1);

      const removedAnn = await edit(
        owner,
        groupId,
        message.id,
        `Hi ${mention(bob.id)}`,
      ).expect(200);
      expect(removedAnn.body).toMatchObject({
        mentions: [{ userId: bob.id, name: 'Bob Member' }],
      });
      expect(await bobTab.waitFor('message:updated', 3)).toEqual(
        removedAnn.body,
      );
      expect(await annTab.waitFor('notification:changed', 2)).toEqual({
        kind: 'removed',
        type: 'mention',
        notificationId: annCreated.notificationId,
        conversationId: groupId,
        messageId: message.id,
        rootMessageId: null,
      });
      await notifications(ann).expect(200, []);
      expect((await notifications(bob).expect(200)).body).toEqual([
        expect.objectContaining({ id: bobCreated.notificationId }),
      ]);

      const unchangedBob = await edit(
        owner,
        groupId,
        message.id,
        `Still ${mention(bob.id)}`,
      ).expect(200);
      expect(unchangedBob.body).toMatchObject({
        mentions: [{ userId: bob.id, name: 'Bob Member' }],
      });
      expect(await bobTab.waitFor('message:updated', 4)).toEqual(
        unchangedBob.body,
      );
      await settle();
      expect(bobTab.received('notification:changed')).toHaveLength(1);

      const deleted = await remove(owner, groupId, message.id).expect(200);
      expect(deleted.body).toMatchObject({
        id: message.id,
        text: '',
        mentions: [],
        deletedAt: expect.any(String),
      });
      expect(await bobTab.waitFor('message:updated', 5)).toEqual(deleted.body);
      expect(await bobTab.waitFor('notification:changed', 2)).toEqual({
        kind: 'removed',
        type: 'mention',
        notificationId: bobCreated.notificationId,
        conversationId: groupId,
        messageId: message.id,
        rootMessageId: null,
      });
      await notifications(bob).expect(200, []);
      expect((await history(owner, groupId).expect(200)).body).toMatchObject({
        messages: [deleted.body],
      });

      const repeated = await remove(owner, groupId, message.id).expect(200);
      expect(repeated.body).toEqual(deleted.body);
      expect(await bobTab.waitFor('message:updated', 6)).toEqual(deleted.body);
      await settle();
      expect(bobTab.received('notification:changed')).toHaveLength(2);
    });

    it('stores mention rows on edit for a legacy message that had none', async () => {
      const groupId = await createGroup([ann.id]);
      const ownerTab = await socketOf(owner);
      const message = await sent(ownerTab, groupId, `Hi ${mention(ann.id)}`);
      await db
        .delete(messageMentions)
        .where(eq(messageMentions.messageId, message.id));
      await db
        .delete(notificationsTable)
        .where(
          and(
            eq(notificationsTable.type, 'mention'),
            eq(notificationsTable.messageId, message.id),
          ),
        );

      const updated = await edit(
        owner,
        groupId,
        message.id,
        `Hello ${mention(ann.id)}`,
      ).expect(200);
      expect(updated.body.mentions).toEqual([
        { userId: ann.id, name: 'Ann Member' },
      ]);
      const list = await history(owner, groupId).expect(200);
      expect(
        (list.body as { messages: MessageBody[] }).messages[0]?.mentions,
      ).toEqual([{ userId: ann.id, name: 'Ann Member' }]);
      expect(
        await db
          .select({ userId: messageMentions.userId })
          .from(messageMentions)
          .where(eq(messageMentions.messageId, message.id)),
      ).toEqual([{ userId: ann.id }]);
      expect((await notifications(ann).expect(200)).body).toHaveLength(1);
    });

    it('copies a legacy source without inventing mentions for tokens that had no rows', async () => {
      const groupId = await createGroup([ann.id]);
      const ownerTab = await socketOf(owner);
      const original = await sent(ownerTab, groupId, `Hi ${mention(ann.id)}`);
      await db
        .delete(messageMentions)
        .where(eq(messageMentions.messageId, original.id));
      await db
        .delete(notificationsTable)
        .where(
          and(
            eq(notificationsTable.type, 'mention'),
            eq(notificationsTable.messageId, original.id),
          ),
        );
      const self = await http(owner)
        .get(`/api/workspaces/${workspaceId}/self-chat`)
        .expect(200);
      const selfId = self.body.id as string;

      const ack = (await ownerTab.emitWithAck('message:send', {
        conversationId: selfId,
        clientId: randomUUID(),
        text: 'Ignored client copy',
        savedFrom: { conversationId: groupId, messageId: original.id },
      })) as { ok: boolean; message: MessageBody };
      expect(ack.ok).toBe(true);
      expect(ack.message).toMatchObject({
        text: `Hi ${mention(ann.id)}`,
        mentions: [],
        savedFrom: { conversationId: groupId, messageId: original.id },
      });
      expect(
        await db
          .select({ userId: messageMentions.userId })
          .from(messageMentions)
          .where(eq(messageMentions.messageId, ack.message.id)),
      ).toEqual([]);
      expect((await notifications(ann).expect(200)).body).toEqual([]);

      // The legacy token is not a stored mention of the copy: an edit keeps it
      // as literal text without turning it into a mention or revealing a name.
      const updated = await edit(
        owner,
        selfId,
        ack.message.id,
        `Hello ${mention(ann.id)}`,
      ).expect(200);
      expect(updated.body).toMatchObject({
        text: `Hello ${mention(ann.id)}`,
        mentions: [],
      });
      expect(
        await db
          .select({ userId: messageMentions.userId })
          .from(messageMentions)
          .where(eq(messageMentions.messageId, ack.message.id)),
      ).toEqual([]);
      expect((await notifications(ann).expect(200)).body).toEqual([]);
      const rejected = await edit(
        owner,
        selfId,
        ack.message.id,
        `Hello ${mention(bob.id)}`,
      ).expect(400);
      expect(rejected.body).toMatchObject({ errorCode: 'validation_failed' });
      const list = await history(owner, selfId).expect(200);
      expect(
        (list.body as { messages: MessageBody[] }).messages[0],
      ).toMatchObject({
        id: ack.message.id,
        text: `Hello ${mention(ann.id)}`,
        mentions: [],
      });
    });

    it('keeps copied mentions on a saved-copy edit after the source message is deleted', async () => {
      const groupId = await createGroup([ann.id]);
      const ownerTab = await socketOf(owner);
      const original = await sent(ownerTab, groupId, `Hi ${mention(ann.id)}`);
      const self = await http(owner)
        .get(`/api/workspaces/${workspaceId}/self-chat`)
        .expect(200);
      const selfId = self.body.id as string;
      const ack = (await ownerTab.emitWithAck('message:send', {
        conversationId: selfId,
        clientId: randomUUID(),
        text: 'Ignored client copy',
        savedFrom: { conversationId: groupId, messageId: original.id },
      })) as { ok: boolean; message: MessageBody };
      expect(ack.ok).toBe(true);
      const copy = ack.message;
      expect(copy).toMatchObject({
        text: `Hi ${mention(ann.id)}`,
        mentions: [{ userId: ann.id, name: 'Ann Member' }],
        savedFrom: { conversationId: groupId, messageId: original.id },
      });

      await remove(owner, groupId, original.id).expect(200);
      const list = await history(owner, selfId).expect(200);
      expect(
        (list.body as { messages: MessageBody[] }).messages[0],
      ).toMatchObject({
        id: copy.id,
        savedFrom: null,
        mentions: [{ userId: ann.id, name: 'Ann Member' }],
      });

      const updated = await edit(
        owner,
        selfId,
        copy.id,
        `Updated ${mention(ann.id)}`,
      ).expect(200);
      expect(updated.body.mentions).toEqual([
        { userId: ann.id, name: 'Ann Member' },
      ]);
      const rejected = await edit(
        owner,
        selfId,
        copy.id,
        `Updated ${mention(ann.id)} ${mention(bob.id)}`,
      ).expect(400);
      expect(rejected.body).toMatchObject({ errorCode: 'validation_failed' });
      expect((await notifications(ann).expect(200)).body).toEqual([]);
    });

    it('rejects an edit that mentions an inaccessible user and leaves the message unchanged', async () => {
      const dmId = await openDm(ann);
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann);
      const message = await sent(ownerTab, dmId, 'Hi');
      expect(await annTab.waitFor('message:new')).toEqual(message);

      const response = await edit(
        owner,
        dmId,
        message.id,
        `Hi ${mention(bob.id)}`,
      ).expect(400);
      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'text' }],
      });
      expect((await history(ann, dmId).expect(200)).body).toMatchObject({
        messages: [message],
      });
      await notifications(bob).expect(200, []);
    });

    it('returns the same message on a clientId retry without duplicating notifications or events', async () => {
      const dmId = await openDm(ann);
      const ownerTab = await socketOf(owner, second);
      const annTab = await socketOf(ann);
      const clientId = randomUUID();
      const text = `Hi ${mention(ann.id)}`;

      const firstAck = await sent(ownerTab, dmId, text, clientId);
      const retryAck = await sent(ownerTab, dmId, text, clientId);

      expect(retryAck).toEqual(firstAck);
      expect(await annTab.waitFor('message:new')).toEqual(firstAck);
      expect(await annTab.waitFor('notification:changed')).toEqual({
        kind: 'created',
        type: 'mention',
        notificationId: expect.any(String),
        conversationId: dmId,
        messageId: firstAck.id,
        rootMessageId: null,
      });
      await settle();
      expect(annTab.received('notification:changed')).toHaveLength(1);
      expect((await notifications(ann).expect(200)).body).toHaveLength(1);
      expect(
        (
          (await history(ann, dmId).expect(200)).body as {
            messages: MessageBody[];
          }
        ).messages,
      ).toEqual([firstAck]);
    });
  });

  describe('notifications and private channel access', () => {
    it('marks a mention notification read with a typed event and does not repeat the read event', async () => {
      const dmId = await openDm(ann);
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann, second);
      const annOtherTab = await socketOf(ann);
      const bobTab = await socketOf(bob);

      const message = await sent(ownerTab, dmId, `Hi ${mention(ann.id)}`);
      const created = (await annTab.waitFor(
        'notification:changed',
      )) as NotificationChangedBody;
      expect(await annOtherTab.waitFor('notification:changed')).toEqual(
        created,
      );
      const [notification] = (await notifications(ann).expect(200))
        .body as NotificationBody[];
      expect(notification.type).toBe('mention');
      expect(notification.readAt).toBeNull();

      await http(bob)
        .patch(`/api/notifications/${notification.id}/read`)
        .expect(404);
      const read = await http(ann)
        .patch(`/api/notifications/${notification.id}/read`)
        .expect(200);
      expect(read.body).toEqual({
        id: notification.id,
        readAt: expect.any(String),
      });
      for (const tab of [annTab, annOtherTab]) {
        expect(await tab.waitFor('notification:changed', 2)).toEqual({
          kind: 'read',
          type: 'mention',
          notificationId: notification.id,
          conversationId: dmId,
          messageId: message.id,
          rootMessageId: null,
        });
      }
      await settle();
      expect(bobTab.received('notification:changed')).toEqual([]);

      const repeated = await http(ann)
        .patch(`/api/notifications/${notification.id}/read`)
        .expect(200);
      expect(repeated.body).toEqual(read.body);
      await settle();
      expect(annTab.received('notification:changed')).toHaveLength(2);
      expect((await notifications(ann).expect(200)).body).toEqual([
        { ...notification, readAt: read.body.readAt },
      ]);
    });

    it('hides a mention notification and rejects new mentions after losing access to a private channel', async () => {
      const { projectId, channelId } = await createPrivateChannelWithAnn();
      const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
      const ownerTab = await socketOf(owner, second);
      const annTab = await socketOf(ann);

      const message = await sent(
        ownerTab,
        channelId,
        `Secret ${mention(ann.id)}`,
      );
      expect(message.mentions).toEqual([
        { userId: ann.id, name: 'Ann Member' },
      ]);
      expect(await annTab.waitFor('message:new')).toEqual(message);
      expect(await annTab.waitFor('notification:changed')).toEqual({
        kind: 'created',
        type: 'mention',
        notificationId: expect.any(String),
        conversationId: channelId,
        messageId: message.id,
        rootMessageId: null,
      });
      expect((await notifications(ann).expect(200)).body).toHaveLength(1);

      await http(owner)
        .delete(`${channelsPath}/${channelId}/members/${ann.id}`)
        .expect(204);

      await history(ann, channelId).expect(404);
      expect((await notifications(ann).expect(200)).body).toEqual([]);
      const editResponse = await edit(
        owner,
        channelId,
        message.id,
        `Secret ${mention(ann.id)} again`,
      ).expect(400);
      expect(editResponse.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'text' }],
      });
      expect(await send(ownerTab, channelId, `New ${mention(ann.id)}`)).toEqual(
        { ok: false, error: 'invalid_payload' },
      );

      await http(owner)
        .post(`${channelsPath}/${channelId}/members`)
        .send({ userId: ann.id })
        .expect(201);
      expect((await notifications(ann).expect(200)).body).toEqual([
        expect.objectContaining({
          type: 'mention',
          data: {
            conversationId: channelId,
            messageId: message.id,
            rootMessageId: null,
            author: { id: owner.id, name: 'Olga Owner' },
          },
        }),
      ]);

      // Leaving the workspace takes all access too, even if a conversation
      // membership row would still exist: the mention notification hides.
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${ann.id}`)
        .expect(204);
      expect((await notifications(ann).expect(200)).body).toEqual([]);
      await history(ann, channelId).expect(404);

      // A removed mention must not tell the excluded recipient about later
      // activity in the closed channel: edit the message to drop the mention
      // and check no `removed` event reaches Ann's open tab.
      const eventsBefore = annTab.received('notification:changed').length;
      await edit(owner, channelId, message.id, 'Secret solved').expect(200);
      await settle();
      expect(annTab.received('notification:changed')).toHaveLength(
        eventsBefore,
      );
    });
  });
});
