import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import {
  conversations,
  messagePins,
  messages,
} from './../src/conversations/conversations.table.js';
import { MessagesService } from './../src/conversations/messages.service.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Pinned messages (KAN-152) end to end, on two backend instances with the
// Redis adapter: list order, every conversation kind, access and private
// channel permissions, message kind/state checks, soft deletion, idempotency,
// the per-conversation limit, changeSeq/message:sync and realtime events.
// Needs PostgreSQL with migrations and Redis (`pnpm infra:up`,
// `pnpm --filter api db:migrate`).

const MISSING_CONVERSATION_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const MISSING_MESSAGE_ID = '999999999';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  name: string;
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
  mentions: { userId: string; name: string }[];
  reactions: { emoji: string; count: number; reactedByMe: boolean }[];
  savedFrom: { conversationId: string; messageId: string } | null;
  editedAt: string | null;
  deletedAt: string | null;
  parentId: string | null;
  createdAt: string;
}

interface PinnedMessageBody {
  message: MessageBody;
  pinnedBy: string;
  pinnedAt: string;
}

interface PinnedEvent {
  conversationId: string;
  messageId: string;
  pinnedBy: string;
  pinnedAt: string;
}

interface UnpinnedEvent {
  conversationId: string;
  messageId: string;
}

describe('Pinned messages (e2e, PostgreSQL, Redis)', () => {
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
      .send({ name: 'Pins team' })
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
        email: `pins-${randomUUID()}@example.test`,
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

  function httpOn(instance: Instance, user: TestUser) {
    return request
      .agent(instance.app.getHttpServer())
      .set('Cookie', user.cookie);
  }

  function http(user: TestUser) {
    return httpOn(first, user);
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

  async function openDm(user: TestUser, other: TestUser): Promise<string> {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/direct-messages`)
      .send({ userId: other.id })
      .expect(200);
    return response.body.id as string;
  }

  async function createGroup(participantIds: string[]): Promise<string> {
    const response = await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups`)
      .send({ participantIds })
      .expect(201);
    return response.body.id as string;
  }

  async function createProject(): Promise<string> {
    nextProjectKey += 1;
    const project = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: `P${nextProjectKey}`,
        name: `Pins ${nextProjectKey}`,
        members: [
          { userId: ann.id, role: 'developer' },
          { userId: bob.id, role: 'developer' },
        ],
      })
      .expect(201);
    return project.body.id as string;
  }

  async function createChannel(
    projectId: string,
    name: string,
    isPrivate: boolean,
  ): Promise<string> {
    const response = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/channels`)
      .send({ name, isPrivate })
      .expect(201);
    return response.body.id as string;
  }

  async function createPrivateChannel(): Promise<{
    projectId: string;
    channelId: string;
  }> {
    const projectId = await createProject();
    const channelId = await createChannel(projectId, 'Secret', true);
    const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
    await http(owner)
      .post(`${channelsPath}/${channelId}/members`)
      .send({ userId: ann.id })
      .expect(201);
    return { projectId, channelId };
  }

  function send(socket: TestSocket, conversationId: string, text: string) {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: randomUUID(),
      text,
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text: string,
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, text)) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  function pins(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/pins`);
  }

  function pinOn(
    instance: Instance,
    user: TestUser,
    conversationId: string,
    messageId: string,
  ) {
    return httpOn(instance, user).put(
      `/api/conversations/${conversationId}/messages/${messageId}/pin`,
    );
  }

  function pin(user: TestUser, conversationId: string, messageId: string) {
    return pinOn(first, user, conversationId, messageId);
  }

  function unpin(user: TestUser, conversationId: string, messageId: string) {
    return http(user).delete(
      `/api/conversations/${conversationId}/messages/${messageId}/pin`,
    );
  }

  function remove(user: TestUser, conversationId: string, messageId: string) {
    return http(user).delete(
      `/api/conversations/${conversationId}/messages/${messageId}`,
    );
  }

  function settle(ms = 200) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /**
   * Waits until `count` backends are blocked (directly or through other
   * waiting backends) by the transaction of `pid`.
   */
  async function waitForBlockedBy(pid: number, count = 1): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const rows = (await db.execute(
        sql`
          select pid, pg_blocking_pids(pid) as blockers
          from pg_stat_activity
          where datname = current_database()
            and pid <> pg_backend_pid()
            and cardinality(pg_blocking_pids(pid)) > 0
        `,
        'objects',
      )) as { pid: number; blockers: number[] }[];
      const blocked = new Set<number>([pid]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const row of rows) {
          if (
            !blocked.has(row.pid) &&
            row.blockers.some((blocker) => blocked.has(blocker))
          ) {
            blocked.add(row.pid);
            grew = true;
          }
        }
      }
      if (blocked.size - 1 >= count) return;
      await settle(20);
    }
    throw new Error(
      `Fewer than ${count} backends wait for the transaction ${pid}`,
    );
  }

  /**
   * Holds the conversation row lock (`FOR UPDATE`) until `release()`, so pin
   * and unpin requests wait on it like they wait for another mutation of the
   * same conversation.
   */
  async function holdConversation(conversationId: string) {
    let locked!: (pid: number) => void;
    let allowCommit!: () => void;
    const ready = new Promise<number>((resolve) => {
      locked = resolve;
    });
    const mayCommit = new Promise<void>((resolve) => {
      allowCommit = resolve;
    });
    const transaction = db.transaction(async (tx) => {
      const rows = (await tx.execute(
        sql`select pg_backend_pid() as pid`,
        'objects',
      )) as { pid: number }[];
      await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .for('update');
      locked(rows[0].pid);
      await mayCommit;
    });
    const pid = await ready;
    let released = false;
    return {
      pid,
      async release() {
        if (released) return;
        released = true;
        allowCommit();
        await transaction;
      },
    };
  }

  describe('conversation kinds, permissions and list order', () => {
    it('pins and unpins in a DM: any participant may pin, list is newest first', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob);
      const firstMessage = await sent(annTab, dmId, 'First');
      expect(await bobTab.waitFor('message:new')).toEqual(firstMessage);
      const secondMessage = await sent(annTab, dmId, 'Second');
      expect(await bobTab.waitFor('message:new', 2)).toEqual(secondMessage);

      const bobPinsFirst = (await pin(bob, dmId, firstMessage.id).expect(200))
        .body as MessageBody;
      expect(BigInt(bobPinsFirst.changeSeq)).toBeGreaterThan(
        BigInt(firstMessage.changeSeq),
      );
      expect(await annTab.waitFor('message:pinned')).toMatchObject({
        conversationId: dmId,
        messageId: firstMessage.id,
        pinnedBy: bob.id,
      });
      await settle(20);

      const annPinsSecond = (await pin(ann, dmId, secondMessage.id).expect(200))
        .body as MessageBody;
      expect(BigInt(annPinsSecond.changeSeq)).toBeGreaterThan(
        BigInt(secondMessage.changeSeq),
      );

      const fromAnn = (await pins(ann, dmId).expect(200))
        .body as PinnedMessageBody[];
      const fromBob = (await pins(bob, dmId).expect(200))
        .body as PinnedMessageBody[];
      expect(fromAnn).toHaveLength(2);
      expect(fromAnn).toEqual(fromBob);
      expect(fromAnn.map((item) => item.message.id)).toEqual([
        secondMessage.id,
        firstMessage.id,
      ]);
      expect(fromAnn[0]).toMatchObject({
        pinnedBy: ann.id,
        message: { id: secondMessage.id, text: 'Second' },
      });
      expect(fromAnn[1]).toMatchObject({
        pinnedBy: bob.id,
        message: { id: firstMessage.id, text: 'First' },
      });
      expect(Date.parse(fromAnn[0].pinnedAt)).toBeGreaterThan(
        Date.parse(fromAnn[1].pinnedAt),
      );

      // The list is a snapshot of the current messages: editing a pinned
      // message changes what the list returns.
      await http(ann)
        .patch(`/api/conversations/${dmId}/messages/${secondMessage.id}`)
        .send({ text: 'Second edited' })
        .expect(200);
      const edited = (await pins(bob, dmId).expect(200))
        .body as PinnedMessageBody[];
      expect(edited[0].message.text).toBe('Second edited');

      await unpin(bob, dmId, firstMessage.id).expect(200);
      const remaining = (await pins(ann, dmId).expect(200))
        .body as PinnedMessageBody[];
      expect(remaining.map((item) => item.message.id)).toEqual([
        secondMessage.id,
      ]);
    });

    it('allows project members to pin in an open channel', async () => {
      const projectId = await createProject();
      const channelId = await createChannel(projectId, 'General', false);
      const ownerTab = await socketOf(owner);
      const bobTab = await socketOf(bob);
      const message = await sent(ownerTab, channelId, 'Hello channel');
      expect(await bobTab.waitFor('message:new')).toEqual(message);

      const pinned = (await pin(bob, channelId, message.id).expect(200))
        .body as MessageBody;
      expect(BigInt(pinned.changeSeq)).toBeGreaterThan(
        BigInt(message.changeSeq),
      );
      const list = (await pins(ann, channelId).expect(200))
        .body as PinnedMessageBody[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        message: { id: message.id, text: 'Hello channel' },
        pinnedBy: bob.id,
      });
      await unpin(ann, channelId, message.id).expect(200);
      expect((await pins(owner, channelId).expect(200)).body).toEqual([]);
    });

    it('pins and unpins in a group by any participant', async () => {
      const groupId = await createGroup([ann.id, bob.id]);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, groupId, 'Group message');

      await pin(bob, groupId, message.id).expect(200);
      const list = (await pins(owner, groupId).expect(200))
        .body as PinnedMessageBody[];
      expect(list).toMatchObject([
        {
          message: { id: message.id, text: 'Group message' },
          pinnedBy: bob.id,
        },
      ]);
      await unpin(owner, groupId, message.id).expect(200);
      expect((await pins(bob, groupId).expect(200)).body).toEqual([]);
    });

    it('protects a closed channel: non-members get 404, members pin, lost access hides pins', async () => {
      const { projectId, channelId } = await createPrivateChannel();
      const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
      const ownerTab = await socketOf(owner);
      const secret = await sent(ownerTab, channelId, 'Secret');

      // Bob is a project member but not a member of the closed channel; a
      // stranger is outside the workspace. Both get the same 404.
      await pins(bob, channelId).expect(404);
      await pin(bob, channelId, secret.id).expect(404);
      await unpin(bob, channelId, secret.id).expect(404);
      await pins(stranger, channelId).expect(404);
      await pin(stranger, channelId, secret.id).expect(404);
      await unpin(stranger, channelId, secret.id).expect(404);

      await pin(ann, channelId, secret.id).expect(200);
      const annList = (await pins(ann, channelId).expect(200))
        .body as PinnedMessageBody[];
      expect(annList).toMatchObject([
        {
          message: { id: secret.id, text: 'Secret' },
          pinnedBy: ann.id,
        },
      ]);
      expect((await pins(owner, channelId).expect(200)).body).toHaveLength(1);

      await http(owner)
        .delete(`${channelsPath}/${channelId}/members/${ann.id}`)
        .expect(204);
      await pins(ann, channelId).expect(404);
      await pin(ann, channelId, secret.id).expect(404);
      await unpin(ann, channelId, secret.id).expect(404);

      await http(owner)
        .post(`${channelsPath}/${channelId}/members`)
        .send({ userId: ann.id })
        .expect(201);
      const restored = (await pins(ann, channelId).expect(200))
        .body as PinnedMessageBody[];
      expect(restored).toMatchObject([
        { message: { id: secret.id }, pinnedBy: ann.id },
      ]);
      await unpin(ann, channelId, secret.id).expect(200);
      expect((await pins(owner, channelId).expect(200)).body).toEqual([]);
    });

    it('refuses pins in a self chat with 409 pins_not_supported and hides another user’s self chat', async () => {
      const selfChat = await http(ann).get(
        `/api/workspaces/${workspaceId}/self-chat`,
      );
      const selfChatId = (selfChat.body as { id: string }).id;
      const annTab = await socketOf(ann);
      const message = await sent(annTab, selfChatId, 'Saved note');

      for (const response of [
        await pins(ann, selfChatId).expect(409),
        await pin(ann, selfChatId, message.id).expect(409),
        await unpin(ann, selfChatId, message.id).expect(409),
      ]) {
        expect(response.body).toMatchObject({
          errorCode: 'pins_not_supported',
        });
      }
      await pins(bob, selfChatId).expect(404);
      await pin(bob, selfChatId, message.id).expect(404);
    });

    it('returns 404 for a foreign conversation, a missing conversation, a missing message or another conversation’s message', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, dmId, 'Private');

      await pins(stranger, dmId).expect(404);
      await pin(stranger, dmId, message.id).expect(404);
      await unpin(stranger, dmId, message.id).expect(404);
      await pins(ann, MISSING_CONVERSATION_ID).expect(404);
      await pin(ann, MISSING_CONVERSATION_ID, message.id).expect(404);
      await pin(ann, dmId, MISSING_MESSAGE_ID).expect(404);
      await unpin(ann, dmId, MISSING_MESSAGE_ID).expect(404);

      const foreignDm = await openDm(ann, owner);
      await pin(ann, foreignDm, message.id).expect(404);
      await unpin(ann, foreignDm, message.id).expect(404);
    });

    it('answers 404 and keeps the pin when access is revoked while unpin waits for the conversation lock', async () => {
      const dmId = await openDm(ann, bob);
      const bobTab = await socketOf(bob);
      const message = await sent(bobTab, dmId, 'Keep pinned');
      await pin(bob, dmId, message.id).expect(200);

      const holder = await holdConversation(dmId);
      let pending: Promise<number> | undefined;
      try {
        pending = unpin(ann, dmId, message.id).then(
          (response) => response.status,
        );
        // The request started while Ann was still a member and now waits for
        // the conversation lock. The removal commits before the lock is
        // released, so the fresh access check must see it.
        await waitForBlockedBy(holder.pid);
        await http(owner)
          .delete(`/api/workspaces/${workspaceId}/members/${ann.id}`)
          .expect(204);
        await holder.release();
        expect(await pending).toBe(404);
      } finally {
        await holder.release();
        await pending?.catch(() => undefined);
      }

      const list = (await pins(bob, dmId).expect(200))
        .body as PinnedMessageBody[];
      expect(list).toMatchObject([
        {
          message: { id: message.id, text: 'Keep pinned' },
          pinnedBy: bob.id,
        },
      ]);
    });
  });

  describe('message kinds, deletion and cascades', () => {
    it('allows integration messages, refuses system messages and refuses deleted messages', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, dmId, 'Hello');
      const { message: integration } = await db.transaction((tx) =>
        first.app
          .get(MessagesService)
          .addIntegrationMessage(tx, dmId, 'PR opened'),
      );

      const pinnedIntegration = (
        await pin(ann, dmId, integration.id).expect(200)
      ).body as MessageBody;
      expect(pinnedIntegration).toMatchObject({
        id: integration.id,
        kind: 'integration',
      });
      expect(BigInt(pinnedIntegration.changeSeq)).toBeGreaterThan(
        BigInt(integration.changeSeq),
      );
      const list = (await pins(ann, dmId).expect(200))
        .body as PinnedMessageBody[];
      expect(list).toMatchObject([
        {
          message: { id: integration.id, kind: 'integration' },
          pinnedBy: ann.id,
        },
      ]);

      const groupId = await createGroup([ann.id]);
      await http(owner)
        .post(`/api/workspaces/${workspaceId}/groups/${groupId}/members`)
        .send({ userId: bob.id })
        .expect(201);
      const groupHistory = (
        (
          await http(ann)
            .get(`/api/conversations/${groupId}/messages`)
            .expect(200)
        ).body as { messages: MessageBody[] }
      ).messages;
      const system = groupHistory.find((item) => item.kind === 'system');
      expect(system).toBeDefined();
      expect(
        (await pin(ann, groupId, system!.id).expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_pinnable' });
      expect(
        (await unpin(ann, groupId, system!.id).expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_pinnable' });

      await pin(bob, dmId, message.id).expect(200);
      await remove(ann, dmId, message.id).expect(200);
      expect((await pin(ann, dmId, message.id).expect(409)).body).toMatchObject(
        { errorCode: 'message_not_pinnable' },
      );
      expect(
        (await unpin(ann, dmId, message.id).expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_pinnable' });
      const afterDelete = (await pins(ann, dmId).expect(200))
        .body as PinnedMessageBody[];
      expect(afterDelete.map((item) => item.message.id)).toEqual([
        integration.id,
      ]);
    });

    it('soft delete removes the pin and emits message:unpinned after message:updated', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann, second);
      const annOtherTab = await socketOf(ann);
      const bobTab = await socketOf(bob);
      const strangerTab = await socketOf(stranger);
      const message = await sent(annTab, dmId, 'Delete me');

      await pin(ann, dmId, message.id).expect(200);
      const pinnedEvent = (await bobTab.waitFor(
        'message:pinned',
      )) as PinnedEvent;
      expect(pinnedEvent).toMatchObject({
        conversationId: dmId,
        messageId: message.id,
        pinnedBy: ann.id,
      });
      expect(await annTab.waitFor('message:pinned')).toEqual(pinnedEvent);
      expect(await annOtherTab.waitFor('message:pinned')).toEqual(pinnedEvent);

      const deleted = (await remove(ann, dmId, message.id).expect(200))
        .body as MessageBody;
      expect(deleted).toMatchObject({
        id: message.id,
        text: '',
        deletedAt: expect.any(String),
      });
      expect(await bobTab.waitFor('message:updated')).toEqual(
        expect.objectContaining({
          id: message.id,
          deletedAt: deleted.deletedAt,
        }),
      );
      const unpinned = (await bobTab.waitFor(
        'message:unpinned',
      )) as UnpinnedEvent;
      expect(unpinned).toEqual({ conversationId: dmId, messageId: message.id });
      expect(await annTab.waitFor('message:unpinned', 1, 3000)).toEqual(
        unpinned,
      );
      expect(await annOtherTab.waitFor('message:unpinned')).toEqual(unpinned);

      expect((await pins(ann, dmId).expect(200)).body).toEqual([]);
      expect(
        await db
          .select()
          .from(messagePins)
          .where(eq(messagePins.messageId, message.id)),
      ).toEqual([]);

      // Repeating the delete returns the tombstone and emits no second
      // unpinned event (there is nothing left to unpin).
      await remove(ann, dmId, message.id).expect(200);
      await settle();
      expect(bobTab.received('message:unpinned')).toHaveLength(1);
      expect(strangerTab.received('message:pinned')).toEqual([]);
      expect(strangerTab.received('message:unpinned')).toEqual([]);
    });

    it('cascades pins when the message, conversation or pinner is physically deleted', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, dmId, 'Cascade');
      await pin(bob, dmId, message.id).expect(200);
      expect(
        await db
          .select()
          .from(messagePins)
          .where(eq(messagePins.messageId, message.id)),
      ).toHaveLength(1);

      // Deleting the conversation physically cascades messages and pins.
      await db.delete(conversations).where(eq(conversations.id, dmId));
      expect(
        await db
          .select()
          .from(messagePins)
          .where(eq(messagePins.messageId, message.id)),
      ).toEqual([]);

      // Deleting the pinner removes their pin while the message stays.
      const groupId = await createGroup([ann.id]);
      const ownerTab = await socketOf(owner);
      const groupMessage = await sent(ownerTab, groupId, 'Owned by owner');
      await pin(ann, groupId, groupMessage.id).expect(200);
      expect(
        await db
          .select()
          .from(messagePins)
          .where(eq(messagePins.messageId, groupMessage.id)),
      ).toHaveLength(1);

      await db.delete(users).where(eq(users.id, ann.id));
      expect(
        await db
          .select()
          .from(messagePins)
          .where(eq(messagePins.messageId, groupMessage.id)),
      ).toEqual([]);
      expect(
        await db
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.id, groupMessage.id)),
      ).toHaveLength(1);
    });
  });

  describe('idempotency, changeSeq and limit', () => {
    it('repeats pin and unpin idempotently, re-emits events and bumps changeSeq only on a real change', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob);
      const message = await sent(annTab, dmId, 'Idempotent');
      expect(await bobTab.waitFor('message:new')).toEqual(message);

      const firstPin = (await pin(ann, dmId, message.id).expect(200))
        .body as MessageBody;
      expect(BigInt(firstPin.changeSeq)).toBe(BigInt(message.changeSeq) + 1n);
      const firstEvent = (await bobTab.waitFor(
        'message:pinned',
      )) as PinnedEvent;
      expect(firstEvent).toMatchObject({
        conversationId: dmId,
        messageId: message.id,
        pinnedBy: ann.id,
      });
      expect(await annTab.waitFor('message:pinned')).toEqual(firstEvent);

      // A retry by another participant keeps the original pinner and time.
      const repeatedPin = (await pin(bob, dmId, message.id).expect(200))
        .body as MessageBody;
      expect(repeatedPin).toEqual(firstPin);
      expect(await bobTab.waitFor('message:pinned', 2)).toEqual(firstEvent);
      expect(await annTab.waitFor('message:pinned', 2)).toEqual(firstEvent);
      const list = (await pins(bob, dmId).expect(200))
        .body as PinnedMessageBody[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        pinnedBy: ann.id,
        pinnedAt: firstEvent.pinnedAt,
      });

      // The pin changed changeSeq, so message:sync catches it up.
      expect(
        await bobTab.emitWithAck('message:sync', {
          conversationId: dmId,
          afterChangeSeq: message.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [firstPin],
        hasMore: false,
        lastChangeSeq: firstPin.changeSeq,
      });

      const firstUnpin = (await unpin(bob, dmId, message.id).expect(200))
        .body as MessageBody;
      expect(BigInt(firstUnpin.changeSeq)).toBe(
        BigInt(firstPin.changeSeq) + 1n,
      );
      expect(firstUnpin).toMatchObject({
        id: message.id,
        seq: message.seq,
        text: 'Idempotent',
      });
      expect(await bobTab.waitFor('message:unpinned')).toEqual({
        conversationId: dmId,
        messageId: message.id,
      });
      const repeatedUnpin = (await unpin(ann, dmId, message.id).expect(200))
        .body as MessageBody;
      expect(repeatedUnpin).toEqual(firstUnpin);
      expect(await bobTab.waitFor('message:unpinned', 2)).toEqual({
        conversationId: dmId,
        messageId: message.id,
      });
      expect((await pins(ann, dmId).expect(200)).body).toEqual([]);

      expect(
        await bobTab.emitWithAck('message:sync', {
          conversationId: dmId,
          afterChangeSeq: firstPin.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [firstUnpin],
        hasMore: false,
        lastChangeSeq: firstUnpin.changeSeq,
      });
    });

    it('serializes two pin requests for the last free slot: one 200, one 409 message_pin_limit', async () => {
      const dmId = await openDm(ann, bob);
      const created = await db
        .insert(messages)
        .values(
          Array.from({ length: 101 }, (_, index) => ({
            conversationId: dmId,
            userId: ann.id,
            clientId: randomUUID(),
            seq: String(index + 1),
            changeSeq: String(index + 1),
            text: `Message ${index + 1}`,
          })),
        )
        .returning({ id: messages.id, seq: messages.seq });
      await db
        .update(conversations)
        .set({ lastSeq: '101' })
        .where(eq(conversations.id, dmId));
      const pinned = created.slice(0, 99);
      const candidates = created.slice(99, 101);
      await db.insert(messagePins).values(
        pinned.map((message, index) => ({
          conversationId: dmId,
          messageId: message.id,
          pinnedBy: ann.id,
          pinnedAt: new Date(Date.UTC(2026, 0, 1, 0, index)),
        })),
      );

      // Hold the conversation row so both requests queue on its lock before
      // either counts the pins. Releasing it lets exactly one create the
      // 100th pin through the API; the other must see the full limit.
      const holder = await holdConversation(dmId);
      let firstResponse: Promise<{ status: number; body: unknown }> | undefined;
      let secondResponse:
        Promise<{ status: number; body: unknown }> | undefined;
      try {
        firstResponse = pinOn(first, ann, dmId, candidates[0].id).then(
          (response) => ({ status: response.status, body: response.body }),
        );
        secondResponse = pinOn(second, bob, dmId, candidates[1].id).then(
          (response) => ({ status: response.status, body: response.body }),
        );
        await waitForBlockedBy(holder.pid, 2);
        await holder.release();
        const responses = await Promise.all([firstResponse, secondResponse]);
        expect(
          responses.map((response) => response.status).sort((a, b) => a - b),
        ).toEqual([200, 409]);
        const winnerIndex = responses.findIndex(
          (response) => response.status === 200,
        );
        const failed = responses[1 - winnerIndex];
        expect(failed.body).toMatchObject({ errorCode: 'message_pin_limit' });
        const winnerId = candidates[winnerIndex].id;
        const loserId = candidates[1 - winnerIndex].id;

        expect(
          await db
            .select()
            .from(messagePins)
            .where(eq(messagePins.conversationId, dmId)),
        ).toHaveLength(100);
        const list = (await pins(ann, dmId).expect(200))
          .body as PinnedMessageBody[];
        expect(list).toHaveLength(100);
        expect(list.some((item) => item.message.id === winnerId)).toBe(true);
        expect(list.some((item) => item.message.id === loserId)).toBe(false);

        // Repeating an existing pin is idempotent even at the limit.
        const repeated = (await pin(bob, dmId, pinned[0].id).expect(200))
          .body as MessageBody;
        expect(repeated.changeSeq).toBe(pinned[0].seq);
        expect((await pin(ann, dmId, loserId).expect(409)).body).toMatchObject({
          errorCode: 'message_pin_limit',
        });
      } finally {
        await holder.release();
        await firstResponse?.catch(() => undefined);
        await secondResponse?.catch(() => undefined);
      }
    });
  });

  describe('realtime across instances and private channels', () => {
    it('broadcasts pin events to all tabs and instances, never to a stranger', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann, second);
      const annOtherTab = await socketOf(ann);
      const bobTab = await socketOf(bob);
      const strangerTab = await socketOf(stranger);
      const message = await sent(annTab, dmId, 'Live');

      await pin(ann, dmId, message.id).expect(200);
      const event = (await bobTab.waitFor('message:pinned')) as PinnedEvent;
      expect(event).toMatchObject({
        conversationId: dmId,
        messageId: message.id,
        pinnedBy: ann.id,
      });
      expect(await annTab.waitFor('message:pinned')).toEqual(event);
      expect(await annOtherTab.waitFor('message:pinned')).toEqual(event);

      await unpin(ann, dmId, message.id).expect(200);
      const unpinned = { conversationId: dmId, messageId: message.id };
      expect(await bobTab.waitFor('message:unpinned')).toEqual(unpinned);
      expect(await annTab.waitFor('message:unpinned')).toEqual(unpinned);
      expect(await annOtherTab.waitFor('message:unpinned')).toEqual(unpinned);

      await settle();
      expect(strangerTab.received('message:pinned')).toEqual([]);
      expect(strangerTab.received('message:unpinned')).toEqual([]);
      expect(bobTab.received('message:pinned')).toHaveLength(1);
      expect(bobTab.received('message:unpinned')).toHaveLength(1);
    });

    it('does not leak private channel pin events to project members outside the channel', async () => {
      const { projectId, channelId } = await createPrivateChannel();
      const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob);
      const secret = await sent(ownerTab, channelId, 'Secret');

      await pin(ann, channelId, secret.id).expect(200);
      const event = (await ownerTab.waitFor('message:pinned')) as PinnedEvent;
      expect(event).toMatchObject({
        conversationId: channelId,
        messageId: secret.id,
        pinnedBy: ann.id,
      });
      expect(await annTab.waitFor('message:pinned')).toEqual(event);
      await settle();
      expect(bobTab.received('message:pinned')).toEqual([]);
      expect(bobTab.received('message:unpinned')).toEqual([]);

      // After joining the closed channel Bob can pin and unpin; members
      // receive the live events.
      await http(owner)
        .post(`${channelsPath}/${channelId}/members`)
        .send({ userId: bob.id })
        .expect(201);
      await pin(bob, channelId, secret.id).expect(200);
      await unpin(bob, channelId, secret.id).expect(200);
      await settle();
      expect(ownerTab.received('message:unpinned')).toHaveLength(1);
      expect(annTab.received('message:unpinned')).toHaveLength(1);
    });
  });
});
