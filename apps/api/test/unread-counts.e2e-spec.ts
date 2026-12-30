import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import { MessagesService } from './../src/conversations/messages.service.js';
import {
  conversationMembers,
  conversations,
  messages,
} from './../src/conversations/conversations.table.js';
import type { Database, Transaction } from './../src/database/database.js';
import { projectMembers } from './../src/projects/projects.table.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Unread counters and read marks (KAN-150) end to end, on two backend
// instances with the Redis adapter: unread rules for every conversation kind,
// first unread, mentions, edits/deletes, mark-read monotonicity, idempotency
// and clamping, realtime events only to the user's room, new members and the
// migration backfill. Needs PostgreSQL with migrations and Redis
// (`pnpm infra:up`, `pnpm --filter api db:migrate`).

const MISSING_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  name: string;
  cookie: string;
}

interface ReadStateBody {
  conversationId: string;
  lastReadSeq: string;
  unreadCount: number;
  mentionCount: number;
  firstUnreadSeq: string | null;
}

interface ConversationBody extends ReadStateBody {
  id: string;
  workspaceId: string;
  lastChangeSeq: string;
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
  parentId: string | null;
}

describe('Unread counters and read marks (e2e, PostgreSQL, Redis)', () => {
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
      .send({ name: 'Unread team' })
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
        email: `unread-${randomUUID()}@example.test`,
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

  function http(user: TestUser, instance: Instance = first) {
    return request
      .agent(instance.app.getHttpServer())
      .set('Cookie', user.cookie);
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

  function send(
    socket: TestSocket,
    conversationId: string,
    text: string,
    options: { parentId?: string; clientId?: string } = {},
  ) {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: options.clientId ?? randomUUID(),
      text,
      ...(options.parentId === undefined ? {} : { parentId: options.parentId }),
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text: string,
    options: { parentId?: string; clientId?: string } = {},
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, text, options)) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  function settle(ms = 250) {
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

  /**
   * Holds the workspace row and the user's membership row in one transaction
   * until `release()`, to make a read mark and a membership removal overlap
   * in a chosen order. Like the removal services, the workspace row is locked
   * first.
   */
  async function lockMembership(
    workspaceId: string,
    userId: string,
    strength: 'update' | 'share',
    prepare?: (tx: Transaction) => Promise<void>,
  ) {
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
        .select({ id: workspaces.id })
        .from(workspaces)
        .where(eq(workspaces.id, workspaceId))
        .for('update');
      await tx
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.userId, userId),
          ),
        )
        .for(strength);
      await prepare?.(tx);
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

  /**
   * Holds an uncommitted conversation member row so markRead() blocks on its
   * insert after locking workspace and project membership FOR SHARE. Releasing
   * rolls the blocker back, letting markRead() finish its insert.
   */
  async function holdMemberInsert(conversationId: string, userId: string) {
    let locked!: (pid: number) => void;
    let allowRelease!: () => void;
    const ready = new Promise<number>((resolve) => {
      locked = resolve;
    });
    const mayRelease = new Promise<void>((resolve) => {
      allowRelease = resolve;
    });
    const transaction = db
      .transaction(async (tx) => {
        const rows = (await tx.execute(
          sql`select pg_backend_pid() as pid`,
          'objects',
        )) as { pid: number }[];
        await tx.insert(conversationMembers).values({
          conversationId,
          userId,
          lastReadSeq: '0',
        });
        locked(rows[0].pid);
        await mayRelease;
        throw new Error('rollback member insert blocker');
      })
      .catch(() => undefined);
    const pid = await ready;
    let released = false;
    return {
      pid,
      async release() {
        if (released) return;
        released = true;
        allowRelease();
        await transaction;
      },
    };
  }

  /**
   * Mimics an in-flight message send: holds the conversation row lock after
   * incrementing last_seq and inserting the message, until `release()`.
   */
  async function holdConversationSend(
    conversationId: string,
    userId: string,
    text: string,
  ) {
    let locked!: (info: { pid: number; seq: string }) => void;
    let allowCommit!: () => void;
    const ready = new Promise<{ pid: number; seq: string }>((resolve) => {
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
      const [conversation] = await tx
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
        .for('update');
      if (!conversation) throw new Error('Conversation not found');
      const [updated] = await tx
        .update(conversations)
        .set({ lastSeq: sql`${conversations.lastSeq} + 1` })
        .where(eq(conversations.id, conversationId))
        .returning({ lastSeq: conversations.lastSeq });
      await tx.insert(messages).values({
        conversationId,
        kind: 'user',
        userId,
        clientId: randomUUID(),
        seq: updated.lastSeq,
        changeSeq: updated.lastSeq,
        text,
      });
      locked({ pid: rows[0].pid, seq: updated.lastSeq });
      await mayCommit;
    });
    const info = await ready;
    let released = false;
    return {
      ...info,
      async release() {
        if (released) return;
        released = true;
        allowCommit();
        await transaction;
      },
    };
  }

  async function channelMemberRows(conversationId: string, userId: string) {
    return db
      .select({ lastReadSeq: conversationMembers.lastReadSeq })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      );
  }

  async function openDm(
    user: TestUser,
    other: TestUser,
  ): Promise<ConversationBody> {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/direct-messages`)
      .send({ userId: other.id })
      .expect(200);
    return response.body as ConversationBody;
  }

  async function dmList(
    user: TestUser,
    instance: Instance = first,
  ): Promise<ConversationBody[]> {
    const response = await http(user, instance)
      .get(`/api/workspaces/${workspaceId}/direct-messages`)
      .expect(200);
    return response.body as ConversationBody[];
  }

  async function openSelfChat(user: TestUser): Promise<ConversationBody> {
    const response = await http(user)
      .get(`/api/workspaces/${workspaceId}/self-chat`)
      .expect(200);
    return response.body as ConversationBody;
  }

  async function createGroup(
    user: TestUser,
    participantIds: string[],
  ): Promise<ConversationBody> {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/groups`)
      .send({ participantIds })
      .expect(201);
    return response.body as ConversationBody;
  }

  async function group(
    user: TestUser,
    groupId: string,
  ): Promise<ConversationBody> {
    const response = await http(user)
      .get(`/api/workspaces/${workspaceId}/groups/${groupId}`)
      .expect(200);
    return response.body as ConversationBody;
  }

  async function groups(user: TestUser): Promise<ConversationBody[]> {
    const response = await http(user)
      .get(`/api/workspaces/${workspaceId}/groups`)
      .expect(200);
    return response.body as ConversationBody[];
  }

  async function createProjectWithDefaultChannel(
    members: { userId: string; role: 'project_admin' | 'developer' }[],
  ): Promise<{ projectId: string; defaultChannelId: string }> {
    nextProjectKey += 1;
    const project = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: `U${nextProjectKey}`,
        name: `Unread ${nextProjectKey}`,
        members,
      })
      .expect(201);
    const projectId = project.body.id as string;
    const channels = await http(owner)
      .get(`/api/workspaces/${workspaceId}/projects/${projectId}/channels`)
      .expect(200);
    const defaultChannel = (channels.body as ConversationBody[]).find(
      (channel) =>
        (channel as unknown as { name: string }).name === 'Обсуждения',
    );
    if (!defaultChannel) throw new Error('The default channel is missing');
    return { projectId, defaultChannelId: defaultChannel.id };
  }

  async function createChannel(
    user: TestUser,
    projectId: string,
    body: { name: string; isPrivate?: boolean },
  ): Promise<ConversationBody> {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/projects/${projectId}/channels`)
      .send(body)
      .expect(201);
    return response.body as ConversationBody;
  }

  async function channel(
    user: TestUser,
    projectId: string,
    channelId: string,
  ): Promise<ConversationBody> {
    const response = await http(user)
      .get(
        `/api/workspaces/${workspaceId}/projects/${projectId}/channels/${channelId}`,
      )
      .expect(200);
    return response.body as ConversationBody;
  }

  async function channels(
    user: TestUser,
    projectId: string,
  ): Promise<ConversationBody[]> {
    const response = await http(user)
      .get(`/api/workspaces/${workspaceId}/projects/${projectId}/channels`)
      .expect(200);
    return response.body as ConversationBody[];
  }

  function markRead(
    user: TestUser,
    conversationId: string,
    lastReadSeq: string,
    instance: Instance = first,
  ) {
    return http(user, instance)
      .patch(`/api/conversations/${conversationId}/read`)
      .send({ lastReadSeq });
  }

  function editMessage(
    user: TestUser,
    conversationId: string,
    messageId: string,
    text: string,
  ) {
    return http(user)
      .patch(`/api/conversations/${conversationId}/messages/${messageId}`)
      .send({ text });
  }

  function deleteMessage(
    user: TestUser,
    conversationId: string,
    messageId: string,
  ) {
    return http(user).delete(
      `/api/conversations/${conversationId}/messages/${messageId}`,
    );
  }

  async function addIntegration(
    conversationId: string,
    text: string,
  ): Promise<MessageBody> {
    return (
      await db.transaction((tx) =>
        first.app
          .get(MessagesService)
          .addIntegrationMessage(tx, conversationId, text),
      )
    ).message as MessageBody;
  }

  describe('direct messages and self chats', () => {
    it('counts unread roots by rule, stays stable across edits, and marks read monotonically with events only to the user’s tabs', async () => {
      const opened = await openDm(ann, owner);
      expect(opened).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect((await dmList(owner))[0]).toMatchObject({
        id: opened.id,
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const ownerTabFirst = await socketOf(owner, first);
      const ownerTabSecond = await socketOf(owner, second);
      const annTab = await socketOf(ann, second);

      const one = await sent(annTab, opened.id, 'one');
      const own = await sent(ownerTabFirst, opened.id, 'own');
      const reply = await sent(annTab, opened.id, 'reply', {
        parentId: one.id,
      });
      const mention = await sent(annTab, opened.id, `hello <@${owner.id}>`);
      const deleted = await sent(annTab, opened.id, `deleted <@${owner.id}>`);
      await deleteMessage(ann, opened.id, deleted.id).expect(200);
      expect(reply.parentId).toBe(one.id);

      // Owner: ann's two live roots count; own message, reply and deleted
      // message do not; only the live root mention is counted.
      expect((await dmList(owner, second))[0]).toMatchObject({
        id: opened.id,
        lastReadSeq: '0',
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: one.seq,
      });
      // Ann: only owner's own root is unread; her own roots, the reply and
      // the deleted message are not.
      expect((await dmList(ann))[0]).toMatchObject({
        id: opened.id,
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: own.seq,
      });

      await editMessage(ann, opened.id, one.id, 'one edited').expect(200);
      expect((await dmList(owner))[0]).toMatchObject({
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: one.seq,
      });

      // Removing a mention by an edit drops mentionCount while the message
      // stays unread; adding it back raises it again.
      await editMessage(ann, opened.id, mention.id, 'hello again').expect(200);
      expect((await dmList(owner))[0]).toMatchObject({
        unreadCount: 2,
        mentionCount: 0,
        firstUnreadSeq: one.seq,
      });
      await editMessage(
        ann,
        opened.id,
        mention.id,
        `hello <@${owner.id}> again`,
      ).expect(200);
      expect((await dmList(owner))[0]).toMatchObject({
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: one.seq,
      });

      await deleteMessage(ann, opened.id, one.id).expect(200);
      expect((await dmList(owner))[0]).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 1,
        firstUnreadSeq: mention.seq,
      });

      const integration = await addIntegration(opened.id, 'PR opened');
      expect((await dmList(owner))[0]).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: mention.seq,
      });

      const firstRead = await markRead(
        owner,
        opened.id,
        mention.seq,
        second,
      ).expect(200);
      const expectedState: ReadStateBody = {
        conversationId: opened.id,
        lastReadSeq: mention.seq,
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: integration.seq,
      };
      expect(firstRead.body).toEqual(expectedState);
      expect(await ownerTabFirst.waitFor('conversation:read_updated')).toEqual(
        expectedState,
      );
      expect(await ownerTabSecond.waitFor('conversation:read_updated')).toEqual(
        expectedState,
      );
      await settle();
      expect(annTab.received('conversation:read_updated')).toEqual([]);
      expect(ownerTabFirst.received('conversation:read_updated')).toHaveLength(
        1,
      );

      // Repeating the same value is idempotent and emits nothing.
      const repeated = await markRead(owner, opened.id, mention.seq).expect(
        200,
      );
      expect(repeated.body).toEqual(expectedState);
      // A smaller value never lowers the mark and emits nothing either.
      const lower = await markRead(owner, opened.id, '1').expect(200);
      expect(lower.body).toEqual(expectedState);
      await settle();
      expect(ownerTabFirst.received('conversation:read_updated')).toHaveLength(
        1,
      );

      // A larger value is clamped to the conversation's current lastSeq.
      const clamped = await markRead(owner, opened.id, '999999', second).expect(
        200,
      );
      const finalState: ReadStateBody = {
        conversationId: opened.id,
        lastReadSeq: integration.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      };
      expect(clamped.body).toEqual(finalState);
      expect(
        await ownerTabFirst.waitFor('conversation:read_updated', 2),
      ).toEqual(finalState);
      expect(
        await ownerTabSecond.waitFor('conversation:read_updated', 2),
      ).toEqual(finalState);
      await settle();
      expect(annTab.received('conversation:read_updated')).toEqual([]);
      expect(ownerTabFirst.received('conversation:read_updated')).toHaveLength(
        2,
      );

      expect((await dmList(owner))[0]).toMatchObject({
        lastReadSeq: integration.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      // Non-members, outsiders and missing conversations all answer 404.
      await markRead(bob, opened.id, '1').expect(404);
      await markRead(stranger, opened.id, '1').expect(404);
      await markRead(owner, MISSING_ID, '1').expect(404);
      // Body validation and authentication, including the bigint boundary.
      const badBody = await markRead(owner, opened.id, '-1').expect(400);
      expect(badBody.body).toMatchObject({ errorCode: 'validation_failed' });
      await markRead(owner, opened.id, 'not-a-number').expect(400);
      await markRead(owner, opened.id, '9223372036854775808').expect(400);
      const maxBigint = await markRead(
        owner,
        opened.id,
        '9223372036854775807',
      ).expect(200);
      expect(maxBigint.body).toEqual(finalState);
      await settle();
      expect(ownerTabFirst.received('conversation:read_updated')).toHaveLength(
        2,
      );
      await request(first.app.getHttpServer())
        .patch(`/api/conversations/${opened.id}/read`)
        .send({ lastReadSeq: '1' })
        .expect(401);
    });

    it('serializes concurrent read marks and emits one update per actual growth', async () => {
      const opened = await openDm(ann, owner);
      const ownerTab = await socketOf(owner, first);
      const annTab = await socketOf(ann, second);
      let expected: ReadStateBody | undefined;
      for (const [index, text] of ['one', 'two', 'three'].entries()) {
        const message = await sent(annTab, opened.id, text);
        const [firstResponse, secondResponse] = await Promise.all([
          markRead(owner, opened.id, message.seq, first).expect(200),
          markRead(owner, opened.id, message.seq, second).expect(200),
        ]);
        expected = {
          conversationId: opened.id,
          lastReadSeq: message.seq,
          unreadCount: 0,
          mentionCount: 0,
          firstUnreadSeq: null,
        };
        expect(firstResponse.body).toEqual(expected);
        expect(secondResponse.body).toEqual(expected);
        expect(
          await ownerTab.waitFor('conversation:read_updated', index + 1),
        ).toEqual(expected);
      }
      await settle();
      expect(ownerTab.received('conversation:read_updated')).toHaveLength(3);
      expect(annTab.received('conversation:read_updated')).toEqual([]);
    });

    it('rejects read marks after the user is removed from the workspace', async () => {
      const opened = await openDm(ann, owner);
      const annTab = await socketOf(ann, second);
      const message = await sent(annTab, opened.id, 'before removal');
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${ann.id}`)
        .expect(204);
      await markRead(ann, opened.id, message.seq, second).expect(404);
      expect(annTab.received('conversation:read_updated')).toEqual([]);
    });

    it('does not save a read mark when workspace removal commits during the request', async () => {
      const opened = await openDm(ann, owner);
      const annTab = await socketOf(ann, second);
      const message = await sent(annTab, opened.id, 'before removal');
      const removal = await lockMembership(
        workspaceId,
        ann.id,
        'update',
        async (tx) => {
          await tx
            .delete(workspaceMembers)
            .where(
              and(
                eq(workspaceMembers.workspaceId, workspaceId),
                eq(workspaceMembers.userId, ann.id),
              ),
            );
        },
      );
      let request: Promise<number> | undefined;
      try {
        request = markRead(ann, opened.id, message.seq, second).then(
          (response) => response.status,
        );
        // The initial access check saw the row; the mark then waits on the
        // workspace membership lock until the removal commits.
        await waitForBlockedBy(removal.pid);
        await removal.release();
        expect(await request).toBe(404);
        expect(await channelMemberRows(opened.id, ann.id)).toEqual([
          { lastReadSeq: '0' },
        ]);
        expect(annTab.received('conversation:read_updated')).toEqual([]);
      } finally {
        await removal.release();
        await ignoreFailure(request);
      }
    });

    it('keeps a self chat at zero unread for the owner’s own messages and emits read updates to the owner’s room', async () => {
      const self = await openSelfChat(owner);
      expect(self).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const ownerTab = await socketOf(owner, second);
      await sent(ownerTab, self.id, 'saved to myself');

      expect(await openSelfChat(owner)).toMatchObject({
        lastChangeSeq: '1',
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const state = await markRead(owner, self.id, '1').expect(200);
      const expected: ReadStateBody = {
        conversationId: self.id,
        lastReadSeq: '1',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      };
      expect(state.body).toEqual(expected);
      expect(await ownerTab.waitFor('conversation:read_updated')).toEqual(
        expected,
      );
    });
  });

  describe('groups', () => {
    it('excludes system messages, starts a new member at the current lastSeq and counts mentions only while unread', async () => {
      const groupRow = await createGroup(owner, [ann.id]);
      expect(groupRow).toMatchObject({
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const annTab = await socketOf(ann);
      const ownerTab = await socketOf(owner);
      const firstMessage = await sent(annTab, groupRow.id, 'group hi');
      expect(await group(owner, groupRow.id)).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: firstMessage.seq,
      });
      expect(
        (await groups(owner)).find((row) => row.id === groupRow.id),
      ).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: firstMessage.seq,
      });
      await markRead(bob, groupRow.id, '1').expect(404);

      // Adding Bob writes a system message; it must not increase anyone’s
      // unread count, and Bob starts with the current lastSeq (before it).
      await http(owner)
        .post(`/api/workspaces/${workspaceId}/groups/${groupRow.id}/members`)
        .send({ userId: bob.id })
        .expect(201);

      expect(await group(bob, groupRow.id)).toMatchObject({
        lastReadSeq: firstMessage.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(await group(owner, groupRow.id)).toMatchObject({
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: firstMessage.seq,
      });
      expect(await group(ann, groupRow.id)).toMatchObject({
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const mention = await sent(ownerTab, groupRow.id, `hey <@${bob.id}>`);
      expect(await group(bob, groupRow.id)).toMatchObject({
        lastReadSeq: firstMessage.seq,
        unreadCount: 1,
        mentionCount: 1,
        firstUnreadSeq: mention.seq,
      });
      expect(await group(owner, groupRow.id)).toMatchObject({
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: firstMessage.seq,
      });

      const bobTab = await socketOf(bob, second);
      const marked = await markRead(
        bob,
        groupRow.id,
        mention.seq,
        second,
      ).expect(200);
      expect(marked.body).toEqual({
        conversationId: groupRow.id,
        lastReadSeq: mention.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(await bobTab.waitFor('conversation:read_updated')).toEqual(
        marked.body,
      );

      // An outsider cannot mark or read the group.
      await markRead(stranger, groupRow.id, '1').expect(404);

      // Removing Bob revokes access completely.
      await http(owner)
        .delete(
          `/api/workspaces/${workspaceId}/groups/${groupRow.id}/members/${bob.id}`,
        )
        .expect(204);
      await markRead(bob, groupRow.id, '99').expect(404);
    });
  });

  describe('project channels', () => {
    it('counts open-channel messages for every member, excludes system messages, and starts added project and channel members with everything read', async () => {
      const { projectId, defaultChannelId } =
        await createProjectWithDefaultChannel([
          { userId: ann.id, role: 'developer' },
        ]);
      const open = await channel(owner, projectId, defaultChannelId);
      expect(open).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann);
      const openMessage = await sent(annTab, defaultChannelId, 'open hi');
      const integration = await addIntegration(
        defaultChannelId,
        'PR opened in channel',
      );

      // Owner: ann’s root and the integration root are unread (integration
      // has no author, so it is never “own”); ann: only the integration.
      expect(await channel(owner, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 2,
        mentionCount: 0,
        firstUnreadSeq: openMessage.seq,
      });
      expect(await channel(ann, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: integration.seq,
      });
      expect(
        (await channels(ann, projectId)).find(
          (row) => row.id === defaultChannelId,
        ),
      ).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: integration.seq,
      });

      // Adding a project member later adds them to the open channel with
      // lastReadSeq = the channel’s current lastSeq: old history is not unread.
      await http(owner)
        .post(`/api/workspaces/${workspaceId}/projects/${projectId}/members`)
        .send({ userId: bob.id, role: 'developer' })
        .expect(201);
      expect(await channel(bob, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: integration.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const bobTab = await socketOf(bob);
      const afterJoin = await sent(ownerTab, defaultChannelId, 'after Bob');
      expect(await channel(bob, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: integration.seq,
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: afterJoin.seq,
      });

      // Closed channel: system messages are not unread; a later member starts
      // read; a non-member gets 404 for read state and mark-read.
      const secret = await createChannel(owner, projectId, {
        name: 'Secret',
        isPrivate: true,
      });
      await http(owner)
        .post(
          `/api/workspaces/${workspaceId}/projects/${projectId}/channels/${secret.id}/members`,
        )
        .send({ userId: ann.id })
        .expect(201);
      expect(await channel(owner, projectId, secret.id)).toMatchObject({
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(await channel(ann, projectId, secret.id)).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const closedMessage = await sent(annTab, secret.id, 'secret hi');
      expect(await channel(owner, projectId, secret.id)).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: closedMessage.seq,
      });
      await markRead(bob, secret.id, '1').expect(404);
      await markRead(stranger, secret.id, '1').expect(404);

      // Inviting Bob to the closed channel writes a system message and starts
      // him at the lastSeq before it; the owner’s unread is unchanged.
      await http(owner)
        .post(
          `/api/workspaces/${workspaceId}/projects/${projectId}/channels/${secret.id}/members`,
        )
        .send({ userId: bob.id })
        .expect(201);
      expect(await channel(bob, projectId, secret.id)).toMatchObject({
        lastReadSeq: closedMessage.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(await channel(owner, projectId, secret.id)).toMatchObject({
        unreadCount: 1,
        firstUnreadSeq: closedMessage.seq,
      });

      const mention = await sent(ownerTab, secret.id, `psst <@${bob.id}>`);
      expect(await channel(bob, projectId, secret.id)).toMatchObject({
        lastReadSeq: closedMessage.seq,
        unreadCount: 1,
        mentionCount: 1,
        firstUnreadSeq: mention.seq,
      });

      await markRead(bob, secret.id, mention.seq).expect(200);
      expect(await channel(bob, projectId, secret.id)).toMatchObject({
        lastReadSeq: mention.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      // Bob’s own open-channel mark-read works and emits to his room.
      const expectedOpen: ReadStateBody = {
        conversationId: defaultChannelId,
        lastReadSeq: afterJoin.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      };
      const marked = await markRead(
        bob,
        defaultChannelId,
        afterJoin.seq,
      ).expect(200);
      expect(marked.body).toEqual(expectedOpen);
      expect(await bobTab.waitFor('conversation:read_updated', 2)).toEqual(
        expectedOpen,
      );

      // Removing Bob from the project revokes access to its open channels.
      await http(owner)
        .delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/members/${bob.id}`,
        )
        .expect(204);
      await markRead(bob, defaultChannelId, '999').expect(404);
      await settle();
      expect(bobTab.received('conversation:read_updated')).toHaveLength(2);
    });

    it('makes adding a project member wait for an in-flight message so the message is not unread', async () => {
      const { projectId, defaultChannelId } =
        await createProjectWithDefaultChannel([]);
      const inFlight = await holdConversationSend(
        defaultChannelId,
        owner.id,
        'in flight',
      );
      let added: Promise<{ status: number }> | undefined;
      try {
        added = http(owner)
          .post(`/api/workspaces/${workspaceId}/projects/${projectId}/members`)
          .send({ userId: bob.id, role: 'developer' })
          .then((response) => response);
        await waitForBlockedBy(inFlight.pid);
        await inFlight.release();
        expect((await added).status).toBe(201);
        expect(await channel(bob, projectId, defaultChannelId)).toMatchObject({
          lastReadSeq: inFlight.seq,
          unreadCount: 0,
          mentionCount: 0,
          firstUnreadSeq: null,
        });
      } finally {
        await inFlight.release();
        await ignoreFailure(added);
      }
    });

    it('treats an open-channel member without a membership row as having read up to the current lastSeq until markRead persists the row', async () => {
      const { projectId, defaultChannelId } =
        await createProjectWithDefaultChannel([
          { userId: ann.id, role: 'developer' },
        ]);
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann);
      const before = await sent(ownerTab, defaultChannelId, 'before legacy');
      expect(await channel(ann, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: before.seq,
      });

      // The old API added project members to open channels only in memory;
      // a row is missing until the startup backfill or markRead creates it.
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, defaultChannelId),
            eq(conversationMembers.userId, ann.id),
          ),
        );
      expect(await channel(ann, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: before.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(
        (await channels(ann, projectId)).find(
          (row) => row.id === defaultChannelId,
        ),
      ).toMatchObject({
        lastReadSeq: before.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      const during = await sent(ownerTab, defaultChannelId, 'during legacy');
      expect(await channel(ann, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: during.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });

      // markRead persists the implicit mark without an event: the member
      // already had everything read, so the mark did not grow.
      const persisted = await markRead(
        ann,
        defaultChannelId,
        during.seq,
      ).expect(200);
      expect(persisted.body).toEqual({
        conversationId: defaultChannelId,
        lastReadSeq: during.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      await settle();
      expect(annTab.received('conversation:read_updated')).toEqual([]);
      const [row] = await db
        .select({ lastReadSeq: conversationMembers.lastReadSeq })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, defaultChannelId),
            eq(conversationMembers.userId, ann.id),
          ),
        );
      expect(row).toEqual({ lastReadSeq: during.seq });

      // From now on the persisted row counts messages normally.
      const after = await sent(ownerTab, defaultChannelId, 'after legacy');
      expect(await channel(ann, projectId, defaultChannelId)).toMatchObject({
        lastReadSeq: during.seq,
        unreadCount: 1,
        mentionCount: 0,
        firstUnreadSeq: after.seq,
      });
      const marked = await markRead(ann, defaultChannelId, after.seq).expect(
        200,
      );
      expect(marked.body).toEqual({
        conversationId: defaultChannelId,
        lastReadSeq: after.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(await annTab.waitFor('conversation:read_updated')).toEqual(
        marked.body,
      );
    });

    it('answers 404 instead of restoring a legacy row when project removal commits first', async () => {
      const { projectId, defaultChannelId } =
        await createProjectWithDefaultChannel([
          { userId: ann.id, role: 'developer' },
        ]);
      // Simulate the old API membership: project member, no channel row.
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, defaultChannelId),
            eq(conversationMembers.userId, ann.id),
          ),
        );
      // A removal transaction already holds the locks and has deleted the
      // project membership, but has not committed yet.
      const blocker = await lockMembership(
        workspaceId,
        ann.id,
        'update',
        async (tx) => {
          await tx
            .delete(projectMembers)
            .where(
              and(
                eq(projectMembers.projectId, projectId),
                eq(projectMembers.userId, ann.id),
              ),
            );
        },
      );
      let request: Promise<number> | undefined;
      try {
        request = markRead(ann, defaultChannelId, '1').then(
          (response) => response.status,
        );
        await waitForBlockedBy(blocker.pid);
        await blocker.release();
        expect(await request).toBe(404);
        expect(await channelMemberRows(defaultChannelId, ann.id)).toEqual([]);
      } finally {
        await blocker.release();
        await ignoreFailure(request);
      }
    });

    it('lets a legacy mark commit before removal and then removes the new row', async () => {
      const { projectId, defaultChannelId } =
        await createProjectWithDefaultChannel([
          { userId: ann.id, role: 'developer' },
        ]);
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, defaultChannelId),
            eq(conversationMembers.userId, ann.id),
          ),
        );
      // Hold the locks a removal starts with, so the read mark runs while
      // the removal is delayed instead of removing the row before the mark.
      const holder = await lockMembership(workspaceId, ann.id, 'share');
      let removal: Promise<{ status: number }> | undefined;
      try {
        await markRead(ann, defaultChannelId, '1').expect(200);
        expect(await channelMemberRows(defaultChannelId, ann.id)).toEqual([
          { lastReadSeq: '0' },
        ]);
        removal = http(owner)
          .delete(
            `/api/workspaces/${workspaceId}/projects/${projectId}/members/${ann.id}`,
          )
          .then((response) => response);
        await waitForBlockedBy(holder.pid);
        await holder.release();
        expect((await removal).status).toBe(204);
        expect(await channelMemberRows(defaultChannelId, ann.id)).toEqual([]);
      } finally {
        await holder.release();
        await ignoreFailure(removal);
      }
    });

    it('makes project removal wait for the legacy mark holding the project membership lock', async () => {
      const { projectId, defaultChannelId } =
        await createProjectWithDefaultChannel([
          { userId: ann.id, role: 'developer' },
        ]);
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, defaultChannelId),
            eq(conversationMembers.userId, ann.id),
          ),
        );
      const inserter = await holdMemberInsert(defaultChannelId, ann.id);
      let mark: Promise<{ status: number }> | undefined;
      let removal: Promise<{ status: number }> | undefined;
      try {
        // markRead() already holds workspace and project membership FOR SHARE
        // and is blocked on its insert by the uncommitted row.
        mark = markRead(ann, defaultChannelId, '1').then(
          (response) => response,
        );
        await waitForBlockedBy(inserter.pid);
        removal = http(owner)
          .delete(
            `/api/workspaces/${workspaceId}/projects/${projectId}/members/${ann.id}`,
          )
          .then((response) => response);
        // Removal waits on markRead's project membership lock, not only on a
        // lock held outside the read mark.
        await waitForBlockedBy(inserter.pid, 2);
        await inserter.release();
        // The mark commits before removal starts waiting on its lock, but the
        // fresh read after the commit may already run after removal commits:
        // then access is gone and 404 is the correct answer.
        expect([200, 404]).toContain((await mark).status);
        expect((await removal).status).toBe(204);
        expect(await channelMemberRows(defaultChannelId, ann.id)).toEqual([]);
      } finally {
        await inserter.release();
        await ignoreFailure(mark);
        await ignoreFailure(removal);
      }
    });

    it('gives a Project Admin who only sees a closed channel card empty counters', async () => {
      const admin: TestUser = await createUser('Alex Admin');
      await db.insert(workspaceMembers).values({
        workspaceId,
        userId: admin.id,
        role: 'member',
      });
      // Owner and admin are both Project Admins; owner creates a closed
      // channel admin is not a member of, so admin only sees its card.
      const { projectId } = await createProjectWithDefaultChannel([
        { userId: admin.id, role: 'project_admin' },
      ]);
      const closed = await createChannel(owner, projectId, {
        name: 'Owners only',
        isPrivate: true,
      });
      const card = await channel(admin, projectId, closed.id);
      expect(card).toMatchObject({
        id: closed.id,
        isMember: false,
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      await markRead(admin, closed.id, '1').expect(404);
    });
  });

  describe('migration backfill', () => {
    it('marks existing members as having read everything up to conversations.last_seq', async () => {
      const schema = `unread_migration_${randomUUID().replaceAll('-', '')}`;
      const migration = '20261228111940_colorful_carnage';
      const migrationsDir = resolve(import.meta.dirname, '../migrations');
      const names = (await readdir(migrationsDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const statements = async (name: string) =>
        (await readFile(resolve(migrationsDir, name, 'migration.sql'), 'utf8'))
          .split('--> statement-breakpoint')
          .map((part) => part.trim())
          .filter((part) => part.length > 0);

      const existingUser = randomUUID();
      const secondUser = randomUUID();
      const legacyInsertUser = randomUUID();
      const existingWorkspace = randomUUID();
      const existingConversation = randomUUID();

      await db.execute(sql.raw(`CREATE SCHEMA "${schema}"`));
      try {
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`SET LOCAL search_path TO ${sql.identifier(schema)}`,
          );
          for (const name of names.filter((name) => name < migration)) {
            for (const statement of await statements(name)) {
              await tx.execute(sql.raw(statement));
            }
          }
          await tx.insert(users).values([
            {
              id: existingUser,
              email: `legacy-${randomUUID()}@example.test`,
              name: 'Legacy One',
              passwordHash: null,
            },
            {
              id: secondUser,
              email: `legacy-${randomUUID()}@example.test`,
              name: 'Legacy Two',
              passwordHash: null,
            },
            {
              id: legacyInsertUser,
              email: `legacy-${randomUUID()}@example.test`,
              name: 'Legacy Three',
              passwordHash: null,
            },
          ]);
          await tx
            .insert(workspaces)
            .values({ id: existingWorkspace, name: 'Legacy team' });
          await tx.insert(workspaceMembers).values({
            workspaceId: existingWorkspace,
            userId: existingUser,
            role: 'owner',
          });
          await tx.execute(
            sql`insert into conversations (id, workspace_id, kind, owner_id, last_seq)
                values (${existingConversation}, ${existingWorkspace}, 'group', ${existingUser}, 7)`,
          );
          await tx.execute(
            sql`insert into conversation_members (conversation_id, user_id)
                values (${existingConversation}, ${existingUser}),
                       (${existingConversation}, ${secondUser})`,
          );
        });

        await db.transaction(async (tx) => {
          await tx.execute(
            sql`SET LOCAL search_path TO ${sql.identifier(schema)}`,
          );
          for (const statement of await statements(migration)) {
            await tx.execute(sql.raw(statement));
          }
          // The old API during a rolling deploy inserts without the new
          // column: the trigger must start the member at last_seq instead of
          // the column default 0.
          await tx.execute(
            sql`insert into conversation_members (conversation_id, user_id)
                values (${existingConversation}, ${legacyInsertUser})`,
          );
          const members = await tx
            .select({
              userId: conversationMembers.userId,
              lastReadSeq: conversationMembers.lastReadSeq,
            })
            .from(conversationMembers)
            .orderBy(conversationMembers.userId);
          expect(members).toEqual(
            [
              { userId: existingUser, lastReadSeq: '7' },
              { userId: secondUser, lastReadSeq: '7' },
              { userId: legacyInsertUser, lastReadSeq: '7' },
            ].sort((a, b) => a.userId.localeCompare(b.userId)),
          );
        });
      } finally {
        await db.execute(sql.raw(`DROP SCHEMA "${schema}" CASCADE`));
      }
    });
  });
});
