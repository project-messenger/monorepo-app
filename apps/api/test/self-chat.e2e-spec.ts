import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import {
  conversationMembers,
  conversations,
  messages,
} from './../src/conversations/conversations.table.js';
import { MessagesService } from './../src/conversations/messages.service.js';
import type { Database } from './../src/database/database.js';
import { RealtimeRooms } from './../src/realtime/realtime-rooms.js';
import { chatRoom } from './../src/realtime/rooms.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Personal self conversations / "Избранное" end to end (KAN-108): lazy
// creation over HTTP, messages and rooms over WebSocket on two backend
// instances with the Redis adapter, saved-from references, workspace
// membership. Needs PostgreSQL with migrations and Redis (`pnpm infra:up`,
// `pnpm --filter api db:migrate`).

const MISSING_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  email: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

interface SelfChatBody {
  id: string;
  workspaceId: string;
  lastChangeSeq: string;
  lastMessageAt: string | null;
  createdAt: string;
}

interface MessageBody {
  id: string;
  conversationId: string;
  seq: string;
  changeSeq: string;
  clientId: string;
  userId: string;
  text: string;
  savedFrom: { conversationId: string; messageId: string } | null;
  editedAt: string | null;
  deletedAt: string | null;
}

interface SavedFrom {
  conversationId: string;
  messageId: string;
}

describe('Self chat (e2e, PostgreSQL, Redis)', () => {
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const openSockets: TestSocket[] = [];
  const apps: INestApplication<Server>[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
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
    apps.push(app);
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
      if (!db) return;
      if (workspaceIds.length > 0) {
        await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
      }
      await db.delete(users).where(inArray(users.id, userIds));
    } finally {
      await Promise.all(apps.map((app) => app.close()));
    }
  });

  async function createUser(name: string): Promise<TestUser> {
    const email = `self-${randomUUID()}@example.test`;
    const [user] = await db
      .insert(users)
      .values({
        email,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await first.app.get(SessionService).create(user.id);
    return { id: user.id, email, cookie: issued.cookie.split(';')[0] };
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

  async function openSelf(
    user: TestUser,
    workspace: string = workspaceId,
  ): Promise<SelfChatBody> {
    const response = await http(user)
      .get(`/api/workspaces/${workspace}/self-chat`)
      .expect(200);
    return response.body as SelfChatBody;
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

  async function deadlockCount(): Promise<number> {
    const rows = (await db.execute(
      sql`
        select deadlocks::int as count
        from pg_stat_database
        where datname = current_database()
      `,
      'objects',
    )) as { count: number }[];
    return rows[0]?.count ?? 0;
  }

  /**
   * Holds a row lock on a conversation until `release()`, for making two
   * real transactions overlap in a chosen order.
   */
  async function lockConversation(conversationId: string) {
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

  function send(
    socket: TestSocket,
    conversationId: string,
    text: string,
    savedFrom?: SavedFrom,
  ) {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: randomUUID(),
      text,
      ...(savedFrom ? { savedFrom } : {}),
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text: string,
    savedFrom?: SavedFrom,
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, text, savedFrom)) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  function settle(ms = 200) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function ignoreFailure(request: Promise<unknown> | undefined) {
    if (request) await request.catch(() => undefined);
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

  async function selfChatRows(userId: string) {
    return db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.workspaceId, workspaceId),
          eq(conversations.kind, 'self'),
          eq(conversations.ownerId, userId),
        ),
      );
  }

  describe('GET /workspaces/:id/self-chat', () => {
    it('creates the self chat once and returns the same conversation again', async () => {
      const created = await openSelf(ann);
      const again = await openSelf(ann);

      expect(created).toMatchObject({
        workspaceId,
        lastChangeSeq: '0',
        lastMessageAt: null,
      });
      expect(again.id).toBe(created.id);
      const rows = await selfChatRows(ann.id);
      expect(rows).toHaveLength(1);
      const members = await db
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, created.id));
      expect(members).toEqual([{ userId: ann.id }]);
      const direct = await http(ann)
        .get(`/api/workspaces/${workspaceId}/direct-messages`)
        .expect(200);
      expect(direct.body).toEqual([]);
    });

    it('creates one conversation when the same user asks at the same moment', async () => {
      const [a, b] = await Promise.all([openSelf(ann), openSelf(ann)]);

      expect(a.id).toBe(b.id);
      expect(await selfChatRows(ann.id)).toHaveLength(1);
    });

    it('gives every member their own self chat', async () => {
      const annChat = await openSelf(ann);
      const bobChat = await openSelf(bob);
      const ownerChat = await openSelf(owner);

      expect(new Set([annChat.id, bobChat.id, ownerChat.id]).size).toBe(3);
      expect(await selfChatRows(ann.id)).toHaveLength(1);
      expect(await selfChatRows(bob.id)).toHaveLength(1);
      expect(await selfChatRows(owner.id)).toHaveLength(1);
    });

    it('answers 404 to a non-member and creates nothing', async () => {
      await http(stranger)
        .get(`/api/workspaces/${workspaceId}/self-chat`)
        .expect(404);
      await http(ann)
        .get(`/api/workspaces/${MISSING_ID}/self-chat`)
        .expect(404);

      expect(await selfChatRows(stranger.id)).toHaveLength(0);
    });
  });

  describe('messages and rooms', () => {
    it('sends, pages history and syncs, reaching the owner’s other tabs on another instance', async () => {
      const annTab = await socketOf(ann);
      const annSecondTab = await socketOf(ann, second);
      const ownerTab = await socketOf(owner, second);
      const self = await openSelf(ann);

      const message = await sent(annTab, self.id, '  my note  ');

      expect(message).toMatchObject({
        conversationId: self.id,
        seq: '1',
        changeSeq: '1',
        userId: ann.id,
        text: 'my note',
        savedFrom: null,
      });
      expect(await annSecondTab.waitFor('message:new')).toEqual(message);
      await settle();
      expect(annTab.received('message:new')).toEqual([]);
      expect(ownerTab.received('message:new')).toEqual([]);

      const history = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      expect(history.body).toMatchObject({
        hasMore: false,
        lastChangeSeq: '1',
        messages: [message],
      });
      expect(
        await annTab.emitWithAck('message:sync', {
          conversationId: self.id,
          afterChangeSeq: null,
        }),
      ).toEqual({
        ok: true,
        messages: [message],
        hasMore: false,
        lastChangeSeq: '1',
      });
    });

    it('keeps the owner in the self chat room when a new socket connects', async () => {
      const self = await openSelf(ann);
      const senderTab = await socketOf(ann);
      const newTab = await socketOf(ann, second);

      const message = await sent(senderTab, self.id, 'from a new tab');

      expect(await newTab.waitFor('message:new')).toEqual(message);
    });

    it('delivers a self-chat message to the owner’s tab even after it lost the chat room', async () => {
      const self = await openSelf(ann);
      const senderTab = await socketOf(ann);
      const receiverTab = await socketOf(ann, second);
      // Simulate a room subscription that was lost or a delayed leave from
      // another instance: the owner’s socket is no longer in chat:<self>.
      second.app.get(RealtimeRooms).leave(ann.id, [chatRoom(self.id)]);
      await settle();

      const message = await sent(senderTab, self.id, 'still delivered');

      expect(await receiverTab.waitFor('message:new')).toEqual(message);
    });

    it('keeps the self chat closed to other members of the workspace', async () => {
      const self = await openSelf(ann);
      const annTab = await socketOf(ann);
      const ownerTab = await socketOf(owner);
      const bobTab = await socketOf(bob, second);
      await sent(annTab, self.id, 'private');
      await settle();
      expect(ownerTab.received('message:new')).toEqual([]);
      expect(bobTab.received('message:new')).toEqual([]);

      await http(owner)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(404);
      await http(bob).get(`/api/conversations/${self.id}/messages`).expect(404);
      expect(await send(ownerTab, self.id, 'not mine')).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await send(bobTab, self.id, 'not mine')).toEqual({
        ok: false,
        error: 'not_found',
      });
      for (const tab of [ownerTab, bobTab]) {
        expect(
          await tab.emitWithAck('message:sync', {
            conversationId: self.id,
            afterChangeSeq: null,
          }),
        ).toEqual({ ok: false, error: 'not_found' });
      }
    });
  });

  describe('savedFrom', () => {
    it('stores the source of a saved copy and returns it in the ack, history and sync', async () => {
      const dm = await openDm(ann, bob);
      const bobTab = await socketOf(bob, second);
      const original = await sent(bobTab, dm.id, 'Original text');
      const self = await openSelf(ann);
      const annTab = await socketOf(ann);
      const savedFrom = { conversationId: dm.id, messageId: original.id };

      const saved = await sent(
        annTab,
        self.id,
        'Client text is ignored',
        savedFrom,
      );

      expect(saved).toMatchObject({
        conversationId: self.id,
        text: 'Original text',
        savedFrom,
      });
      const [row] = await db
        .select({
          savedFromConversationId: messages.savedFromConversationId,
          savedFromMessageId: messages.savedFromMessageId,
        })
        .from(messages)
        .where(eq(messages.id, saved.id));
      expect(row).toEqual({
        savedFromConversationId: dm.id,
        savedFromMessageId: original.id,
      });
      const history = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      expect(history.body.messages).toEqual([saved]);
      expect(
        await annTab.emitWithAck('message:sync', {
          conversationId: self.id,
          afterChangeSeq: null,
        }),
      ).toMatchObject({ ok: true, messages: [saved] });
    });

    it('keeps the saved text when access to the source group is lost', async () => {
      const group = await createGroup(owner, [ann.id]);
      const ownerTab = await socketOf(owner);
      const original = await sent(ownerTab, group.id, 'From the group');
      const self = await openSelf(ann);
      const annTab = await socketOf(ann);
      const savedFrom = { conversationId: group.id, messageId: original.id };
      const saved = await sent(
        annTab,
        self.id,
        'Ignored client copy',
        savedFrom,
      );

      await http(owner)
        .delete(
          `/api/workspaces/${workspaceId}/groups/${group.id}/members/${ann.id}`,
        )
        .expect(204);

      await http(ann)
        .get(`/api/conversations/${group.id}/messages`)
        .expect(404);
      const history = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      expect(history.body.messages).toEqual([saved]);
      expect((history.body.messages as MessageBody[])[0]).toMatchObject({
        id: saved.id,
        text: 'From the group',
        savedFrom,
      });
      // A new copy from the same source is refused now that access is gone.
      expect(
        await send(annTab, self.id, 'Ignored client copy', savedFrom),
      ).toEqual({ ok: false, error: 'not_found' });
    });

    it('keeps the copy and clears the link when the source group is deleted', async () => {
      const group = await createGroup(ann, []);
      const annTab = await socketOf(ann);
      const original = await sent(annTab, group.id, 'Only in the group');
      const self = await openSelf(ann);
      const saved = await sent(annTab, self.id, 'Ignored client copy', {
        conversationId: group.id,
        messageId: original.id,
      });
      expect(saved.savedFrom).toEqual({
        conversationId: group.id,
        messageId: original.id,
      });

      await http(ann)
        .post(`/api/workspaces/${workspaceId}/groups/${group.id}/leave`)
        .expect(204);

      const history = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      const [copy] = history.body.messages as MessageBody[];
      expect(copy).toMatchObject({
        id: saved.id,
        text: 'Only in the group',
        savedFrom: null,
      });
      // The cleared link is an edit of the copy: sync from the old number
      // returns the copy with its new state.
      expect(BigInt(copy.changeSeq)).toBeGreaterThan(BigInt(saved.changeSeq));
      expect(
        await annTab.emitWithAck('message:sync', {
          conversationId: self.id,
          afterChangeSeq: saved.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [copy],
        hasMore: false,
        lastChangeSeq: copy.changeSeq,
      });
    });

    it('keeps the copy and clears the link when the source message is soft-deleted', async () => {
      const dm = await openDm(bob, ann);
      const bobTab = await socketOf(bob, second);
      const original = await sent(bobTab, dm.id, 'Original text');
      const self = await openSelf(ann);
      const annTab = await socketOf(ann);
      const copy = await sent(annTab, self.id, 'Ignored client copy', {
        conversationId: dm.id,
        messageId: original.id,
      });

      const deleted = await http(bob)
        .delete(`/api/conversations/${dm.id}/messages/${original.id}`)
        .expect(200);
      expect(deleted.body).toMatchObject({
        id: original.id,
        text: '',
        deletedAt: expect.any(String),
      });

      const history = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      const [cleared] = history.body.messages as MessageBody[];
      expect(cleared).toMatchObject({
        id: copy.id,
        text: 'Original text',
        savedFrom: null,
        editedAt: null,
        deletedAt: null,
      });
      expect(BigInt(cleared.changeSeq)).toBeGreaterThan(BigInt(copy.changeSeq));
      expect(
        await annTab.emitWithAck('message:sync', {
          conversationId: self.id,
          afterChangeSeq: copy.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [cleared],
        hasMore: false,
        lastChangeSeq: cleared.changeSeq,
      });
      // A new copy from the deleted source is refused.
      expect(
        await send(annTab, self.id, 'Ignored client copy', {
          conversationId: dm.id,
          messageId: original.id,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
    });

    it('does not copy a source that is soft-deleted concurrently', async () => {
      const group = await createGroup(owner, [ann.id]);
      const ownerTab = await socketOf(owner);
      const original = await sent(ownerTab, group.id, 'Source');
      const self = await openSelf(ann);
      const annTab = await socketOf(ann);

      let sourceLocked!: (pid: number) => void;
      let allowDelete!: () => void;
      const locked = new Promise<number>((resolve) => {
        sourceLocked = resolve;
      });
      const mayDelete = new Promise<void>((resolve) => {
        allowDelete = resolve;
      });
      const deleting = db.transaction(async (tx) => {
        const rows = (await tx.execute(
          sql`select pg_backend_pid() as pid`,
          'objects',
        )) as { pid: number }[];
        await tx
          .update(messages)
          .set({ text: '', deletedAt: sql`clock_timestamp()` })
          .where(eq(messages.id, original.id));
        sourceLocked(rows[0].pid);
        await mayDelete;
      });
      const pid = await locked;

      const sending = annTab.emitWithAck('message:send', {
        conversationId: self.id,
        clientId: randomUUID(),
        text: 'Ignored client copy',
        savedFrom: { conversationId: group.id, messageId: original.id },
      });
      try {
        // FOR SHARE makes the copy wait for the soft delete to finish.
        await waitForBlockedBy(pid);
      } finally {
        allowDelete();
      }
      const [ack] = await Promise.all([sending, deleting]);
      expect(ack).toEqual({ ok: false, error: 'not_found' });
      const copies = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, self.id));
      expect(copies).toEqual([]);
    });

    it('waits for a concurrent source deletion instead of deadlocking', async () => {
      const group = await createGroup(owner, [ann.id]);
      const ownerTab = await socketOf(owner);
      const original = await sent(ownerTab, group.id, 'Source');
      const self = await openSelf(ann);
      const annTab = await socketOf(ann);
      const savedFrom = { conversationId: group.id, messageId: original.id };
      await sent(annTab, self.id, 'First copy', savedFrom);

      let sourceLocked!: (pid: number) => void;
      let allowDelete!: () => void;
      const locked = new Promise<number>((resolve) => {
        sourceLocked = resolve;
      });
      const mayDelete = new Promise<void>((resolve) => {
        allowDelete = resolve;
      });
      const deleting = db.transaction(async (tx) => {
        const rows = (await tx.execute(
          sql`select pg_backend_pid() as pid`,
          'objects',
        )) as { pid: number }[];
        await tx
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.id, original.id))
          .for('update');
        sourceLocked(rows[0].pid);
        await mayDelete;
        await tx.delete(messages).where(eq(messages.id, original.id));
      });
      const pid = await locked;

      const sending = first.app.get(MessagesService).send(ann.id, {
        conversationId: self.id,
        clientId: randomUUID(),
        text: 'Second copy',
        savedFrom,
      });
      try {
        // The send must wait for the deletion while holding no lock of the
        // self chat: otherwise the deletion's trigger update of the self chat
        // waits for the send and PostgreSQL aborts one of them.
        await waitForBlockedBy(pid);
      } finally {
        allowDelete();
      }
      const [ack] = await Promise.all([sending, deleting]);

      expect(ack).toEqual({ ok: false, error: 'not_found' });
      const copies = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, self.id));
      expect(copies).toHaveLength(1);
    });

    it('retries a deadlock between a copy send and workspace deletion', async () => {
      const annTab = await socketOf(ann);
      const self = await openSelf(ann);
      const original = await sent(annTab, self.id, 'Source');
      const locked = await lockConversation(self.id);
      const deadlocksBefore = await deadlockCount();
      let deleting: Promise<{ status: number }> | undefined;
      let sending: Promise<unknown> | undefined;
      try {
        // The delete locks the workspace's conversations and waits on the
        // locked self chat before deleting messages. The send takes the
        // source message FOR KEY SHARE and then waits on the same self chat:
        // releasing the row lock lets the delete and the send close a cycle.
        deleting = http(owner)
          .delete(`/api/workspaces/${workspaceId}`)
          .then((response) => response);
        await waitForBlockedBy(locked.pid);
        sending = first.app.get(MessagesService).send(ann.id, {
          conversationId: self.id,
          clientId: randomUUID(),
          text: 'Copy',
          savedFrom: { conversationId: self.id, messageId: original.id },
        });
        await waitForBlockedBy(locked.pid, 2);
        await locked.release();
        const [deleted, ack] = await Promise.all([deleting, sending]);

        expect(deleted.status).toBe(204);
        const sendAck = ack as {
          ok: boolean;
          message?: { text: string };
          error?: string;
        };
        if (sendAck.ok) {
          expect(sendAck).toMatchObject({
            ok: true,
            message: { text: 'Source' },
          });
        } else {
          expect(sendAck).toEqual({ ok: false, error: 'not_found' });
        }
        expect(await deadlockCount()).toBeGreaterThan(deadlocksBefore);
      } finally {
        await locked.release();
        await ignoreFailure(deleting);
        await ignoreFailure(sending);
      }
    });

    it('deletes two workspaces that hold saved copies of each other concurrently', async () => {
      const secondWorkspace = await http(owner)
        .post('/api/workspaces')
        .send({ name: 'Second team' })
        .expect(201);
      const secondWorkspaceId = secondWorkspace.body.id as string;
      workspaceIds.push(secondWorkspaceId);

      const ownerTab = await socketOf(owner);
      const firstSelf = await openSelf(owner);
      const secondSelf = await openSelf(owner, secondWorkspaceId);
      const firstSource = await sent(ownerTab, firstSelf.id, 'First source');
      const secondSource = await sent(ownerTab, secondSelf.id, 'Second source');
      const firstCopy = await sent(ownerTab, firstSelf.id, 'Copy of second', {
        conversationId: secondSelf.id,
        messageId: secondSource.id,
      });
      const secondCopy = await sent(ownerTab, secondSelf.id, 'Copy of first', {
        conversationId: firstSelf.id,
        messageId: firstSource.id,
      });
      expect(firstCopy.savedFrom).not.toBeNull();
      expect(secondCopy.savedFrom).not.toBeNull();

      const firstLock = await lockConversation(firstSelf.id);
      const secondLock = await lockConversation(secondSelf.id);
      const deadlocksBefore = await deadlockCount();
      let deletingFirst: Promise<{ status: number }> | undefined;
      let deletingSecond: Promise<{ status: number }> | undefined;
      try {
        // Each delete locks its own self chat first. Releasing the first lock
        // makes its delete clear the copy in the second workspace (waiting on
        // the second lock); releasing the second then makes both cascade
        // deletes wait for the other's rows and close a deadlock cycle.
        deletingFirst = http(owner)
          .delete(`/api/workspaces/${workspaceId}`)
          .then((response) => response);
        await waitForBlockedBy(firstLock.pid);
        deletingSecond = http(owner)
          .delete(`/api/workspaces/${secondWorkspaceId}`)
          .then((response) => response);
        await waitForBlockedBy(secondLock.pid);
        await firstLock.release();
        await waitForBlockedBy(secondLock.pid, 2);
        await secondLock.release();
        const [firstDeleted, secondDeleted] = await Promise.all([
          deletingFirst,
          deletingSecond,
        ]);

        expect(firstDeleted.status).toBe(204);
        expect(secondDeleted.status).toBe(204);
        expect(await deadlockCount()).toBeGreaterThan(deadlocksBefore);
        expect(
          await db
            .select({ id: workspaces.id })
            .from(workspaces)
            .where(inArray(workspaces.id, [workspaceId, secondWorkspaceId])),
        ).toEqual([]);
      } finally {
        await Promise.all([firstLock.release(), secondLock.release()]);
        await ignoreFailure(deletingFirst);
        await ignoreFailure(deletingSecond);
      }
    });

    it('refuses savedFrom outside the self chat', async () => {
      const dm = await openDm(ann, bob);
      const bobTab = await socketOf(bob, second);
      const original = await sent(bobTab, dm.id, 'Original');
      const annTab = await socketOf(ann);

      expect(
        await send(annTab, dm.id, 'Copy', {
          conversationId: dm.id,
          messageId: original.id,
        }),
      ).toEqual({ ok: false, error: 'invalid_payload' });
      const rows = await db
        .select({ id: messages.id })
        .from(messages)
        .where(eq(messages.conversationId, dm.id));
      expect(rows).toHaveLength(1);
    });

    it('refuses a source the sender cannot read or a missing source message', async () => {
      const dm = await openDm(ann, bob);
      const bobTab = await socketOf(bob, second);
      const original = await sent(bobTab, dm.id, 'Secret');

      // A person outside this workspace has their own self chat elsewhere but
      // cannot read the source conversation.
      const otherWorkspace = await http(stranger)
        .post('/api/workspaces')
        .send({ name: 'Other team' })
        .expect(201);
      const otherWorkspaceId = otherWorkspace.body.id as string;
      workspaceIds.push(otherWorkspaceId);
      const strangerSelf = await openSelf(stranger, otherWorkspaceId);
      const strangerTab = await socketOf(stranger);
      expect(
        await send(strangerTab, strangerSelf.id, 'Copy', {
          conversationId: dm.id,
          messageId: original.id,
        }),
      ).toEqual({ ok: false, error: 'not_found' });

      // The Workspace Owner is in the same workspace, but not in the source
      // DM: no role gives access to a conversation the user is not in.
      const ownerSelf = await openSelf(owner);
      const ownerTab = await socketOf(owner);
      expect(
        await send(ownerTab, ownerSelf.id, 'Copy', {
          conversationId: dm.id,
          messageId: original.id,
        }),
      ).toEqual({ ok: false, error: 'not_found' });

      const annSelf = await openSelf(ann);
      const annTab = await socketOf(ann);
      // A missing numeric messageId in a readable conversation.
      expect(
        await send(annTab, annSelf.id, 'Copy', {
          conversationId: dm.id,
          messageId: '9223372036854775807',
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      // A missing source conversation.
      expect(
        await send(annTab, annSelf.id, 'Copy', {
          conversationId: MISSING_ID,
          messageId: original.id,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      // A real message of another conversation than the one named.
      const own = await sent(annTab, annSelf.id, 'Own message');
      expect(
        await send(annTab, annSelf.id, 'Copy', {
          conversationId: dm.id,
          messageId: own.id,
        }),
      ).toEqual({ ok: false, error: 'not_found' });

      const rows = await db
        .select({ id: messages.id })
        .from(messages)
        .where(inArray(messages.conversationId, [annSelf.id, strangerSelf.id]));
      expect(rows).toEqual([{ id: own.id }]);
    });
  });

  describe('workspace membership', () => {
    it('closes the self chat on leaving the workspace and takes open sockets out of its room', async () => {
      const self = await openSelf(ann);
      const annTab = await socketOf(ann, second);
      const annFirstTab = await socketOf(ann);
      const firstMessage = await sent(annFirstTab, self.id, 'before leaving');
      expect(await annTab.waitFor('message:new')).toEqual(firstMessage);

      await http(ann).post(`/api/workspaces/${workspaceId}/leave`).expect(204);

      await http(ann)
        .get(`/api/workspaces/${workspaceId}/self-chat`)
        .expect(404);
      await http(ann).get(`/api/conversations/${self.id}/messages`).expect(404);
      expect(await send(annTab, self.id, 'while out')).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(
        await annTab.emitWithAck('message:sync', {
          conversationId: self.id,
          afterChangeSeq: null,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      // The conversation stays in the database for the return.
      expect(await selfChatRows(ann.id)).toHaveLength(1);

      // Back in the workspace straight in the database: the old sockets are
      // not put back into the chat room, but the owner’s user room still
      // delivers the self chat message; a new socket joins the chat room too.
      await db.insert(workspaceMembers).values({
        workspaceId,
        userId: ann.id,
        role: 'member',
      });
      const history = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      expect(history.body.messages).toEqual([firstMessage]);

      const newTab = await socketOf(ann, second);
      const secondMessage = await sent(newTab, self.id, 'after returning');
      await settle();
      expect(annTab.received('message:new')).toEqual([
        firstMessage,
        secondMessage,
      ]);
      expect(annFirstTab.received('message:new')).toEqual([secondMessage]);
      const all = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      expect(
        (all.body.messages as MessageBody[]).map((message) => message.text),
      ).toEqual(['before leaving', 'after returning']);
      expect(secondMessage.text).toBe('after returning');
    });

    it('restores the same self chat and open sockets when the user accepts a new invitation', async () => {
      const self = await openSelf(ann);
      const annTab = await socketOf(ann, second);
      const annOtherTab = await socketOf(ann);
      const kept = await sent(annOtherTab, self.id, 'kept');
      expect(await annTab.waitFor('message:new')).toEqual(kept);

      await http(ann).post(`/api/workspaces/${workspaceId}/leave`).expect(204);
      const invitation = await http(owner)
        .post(`/api/workspaces/${workspaceId}/invitations`)
        .send({ email: ann.email, role: 'member' })
        .expect(201);

      await http(ann)
        .post(`/api/invitations/${invitation.body.id}/accept`)
        .expect(200);

      // The socket opened before the removal, on the other instance, gets a
      // message sent from the first instance: the invitation hook put it back
      // into the self chat room.
      const message = await sent(annOtherTab, self.id, 'back again');
      expect(await annTab.waitFor('message:new', 2)).toEqual(message);
      const restored = await openSelf(ann);
      expect(restored.id).toBe(self.id);
      const history = await http(ann)
        .get(`/api/conversations/${self.id}/messages`)
        .expect(200);
      expect(
        (history.body.messages as MessageBody[]).map((item) => item.text),
      ).toEqual(['kept', 'back again']);
    });
  });
});
