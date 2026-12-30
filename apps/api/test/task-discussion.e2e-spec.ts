import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import { ChannelsService } from './../src/conversations/channels.service.js';
import {
  conversationMembers,
  conversations,
  messages,
} from './../src/conversations/conversations.table.js';
import type { Database } from './../src/database/database.js';
import { projectMembers } from './../src/projects/projects.table.js';
import { RealtimeRooms } from './../src/realtime/realtime-rooms.js';
import { taskStatuses, tasks } from './../src/tasks/tasks.table.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Task discussion threads (KAN-174, ADR-0036) end to end, on two backend
// instances with the Redis adapter: a conversation kind `task` created with
// each task, access and room membership by project membership, messages with
// replies/quotes/mentions/edits/reactions/pins/deletes, archive, delete
// cascade, closed-channel source isolation and the migration backfill. Needs
// PostgreSQL with migrations and Redis (`pnpm infra:up`,
// `pnpm --filter api db:migrate`).

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  name: string;
  cookie: string;
}

interface TaskBody {
  id: string;
  key: string;
  number: number;
  projectId: string;
  discussionConversationId: string;
  title: string;
  source: { conversationId: string; messageId: string } | null;
  archivedAt: string | null;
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
  reactions: { emoji: string; userIds: string[] }[];
  editedAt: string | null;
  deletedAt: string | null;
  parentId: string | null;
  replyToMessageId: string | null;
  replyTo: {
    id: string;
    userId: string | null;
    kind: 'user' | 'integration';
    text: string;
    deletedAt: string | null;
  } | null;
  replyCount: number;
  lastReplyAt: string | null;
  replyParticipantIds: string[];
  createdAt: string;
}

interface NotificationChangedBody {
  kind: 'created' | 'read' | 'removed';
  type: 'mention' | 'reply' | 'thread_reply';
  notificationId: string;
  conversationId: string;
  messageId: string;
  rootMessageId: string | null;
}

interface NotificationBody {
  id: string;
  type: 'mention' | 'reply' | 'thread_reply';
  data: {
    conversationId: string;
    messageId: string;
    rootMessageId: string | null;
    author: { id: string; name: string };
  };
}

describe('Task discussion threads (e2e, PostgreSQL, Redis)', () => {
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const started: INestApplication<Server>[] = [];
  const openSockets: TestSocket[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  let owner: TestUser;
  let admin: TestUser;
  let lead: TestUser;
  let dev: TestUser;
  let outsider: TestUser;
  let stranger: TestUser;
  let workspaceId: string;
  let projectId: string;

  async function buildInstance(): Promise<INestApplication<Server>> {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleRef.createNestApplication<INestApplication<Server>>();
    started.push(app);
    setupApp(app);
    await connectWebSockets(app);
    return app;
  }

  async function startInstance(): Promise<Instance> {
    const app = await buildInstance();
    try {
      await app.listen(0, '127.0.0.1');
    } catch (err) {
      await app.close();
      throw err;
    }
    const { port } = app.getHttpServer().address() as AddressInfo;
    return { app, port };
  }

  /** A backend instance prepared like main.ts before it starts listening. */
  async function initInstance(): Promise<INestApplication<Server>> {
    const app = await buildInstance();
    await app.init();
    return app;
  }

  beforeAll(async () => {
    first = await startInstance();
    second = await startInstance();
    db = first.app.get<Database>(getDrizzleToken());
  });

  beforeEach(async () => {
    [owner, admin, lead, dev, outsider, stranger] = await Promise.all(
      [
        'Olga Owner',
        'Anton Admin',
        'Lena Lead',
        'Denis Dev',
        'Oleg Outsider',
        'Sergey Stranger',
      ].map(createUser),
    );
    const response = await http(owner)
      .post('/api/workspaces')
      .send({ name: 'Task discussion team' })
      .expect(201);
    workspaceId = response.body.id as string;
    workspaceIds.push(workspaceId);
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: admin.id, role: 'admin' },
      { workspaceId, userId: lead.id, role: 'member' },
      { workspaceId, userId: dev.id, role: 'member' },
      { workspaceId, userId: outsider.id, role: 'member' },
    ]);
    const project = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: 'SITE',
        name: 'Site',
        members: [
          { userId: lead.id, role: 'project_admin' },
          { userId: dev.id, role: 'developer' },
        ],
      })
      .expect(201);
    projectId = project.body.id as string;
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
      await Promise.all(started.map((app) => app.close()));
    }
  });

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `task-discussion-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await first.app.get(SessionService).create(user.id);
    return { id: user.id, name, cookie: issued.cookie.split(';')[0] };
  }

  function http(user: TestUser, instance: Instance = first) {
    return request
      .agent(instance.app.getHttpServer())
      .set('Cookie', user.cookie);
  }

  function projectsPath() {
    return `/api/workspaces/${workspaceId}/projects`;
  }

  function projectPath(id = projectId) {
    return `${projectsPath()}/${id}`;
  }

  function tasksPath(id = projectId) {
    return `${projectPath(id)}/tasks`;
  }

  function taskPath(taskId: string, id = projectId) {
    return `${tasksPath(id)}/${taskId}`;
  }

  function channelsPath(id = projectId) {
    return `${projectPath(id)}/channels`;
  }

  function history(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/messages`);
  }

  function markRead(
    user: TestUser,
    conversationId: string,
    lastReadSeq: string,
  ) {
    return http(user)
      .patch(`/api/conversations/${conversationId}/read`)
      .send({ lastReadSeq });
  }

  function notifications(user: TestUser) {
    return http(user).get('/api/notifications');
  }

  async function createTask(
    user: TestUser,
    body: Record<string, unknown>,
  ): Promise<TaskBody> {
    const response = await http(user).post(tasksPath()).send(body).expect(201);
    return response.body as TaskBody;
  }

  async function createChannel(
    user: TestUser,
    body: { name: string; isPrivate?: boolean },
  ) {
    const response = await http(user)
      .post(channelsPath())
      .send(body)
      .expect(201);
    return response.body as {
      id: string;
      name: string;
      isPrivate: boolean;
      isMember: boolean;
    };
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
    extra: Record<string, unknown> = {},
  ) {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: randomUUID(),
      text,
      ...extra,
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text: string,
    extra: Record<string, unknown> = {},
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, text, extra)) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  function settle(ms = 250) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function socketRooms(
    instance: Instance,
    socket: TestSocket,
  ): Set<string> | undefined {
    const rooms = instance.app.get(RealtimeRooms) as unknown as {
      server?: {
        sockets: { sockets: Map<string, { rooms: Set<string> }> };
      };
    };
    return rooms.server?.sockets.sockets.get(socket.id)?.rooms;
  }

  async function waitForSocketRoom(
    instance: Instance,
    socket: TestSocket,
    room: string,
    expected: boolean,
  ): Promise<void> {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const current = socketRooms(instance, socket);
      if (current && current.has(room) === expected) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(
      `Socket ${socket.id} did not ${expected ? 'join' : 'leave'} ${room} in 2 s`,
    );
  }

  const waitForSocketToJoin = (
    instance: Instance,
    socket: TestSocket,
    room: string,
  ) => waitForSocketRoom(instance, socket, room, true);

  const waitForSocketToLeave = (
    instance: Instance,
    socket: TestSocket,
    room: string,
  ) => waitForSocketRoom(instance, socket, room, false);

  async function discussionOf(taskId: string) {
    const [row] = await db
      .select({
        id: conversations.id,
        workspaceId: conversations.workspaceId,
        kind: conversations.kind,
        projectId: conversations.projectId,
        taskId: conversations.taskId,
        name: conversations.name,
        isPrivate: conversations.isPrivate,
        ownerId: conversations.ownerId,
        dmUserA: conversations.dmUserA,
        dmUserB: conversations.dmUserB,
        lastSeq: conversations.lastSeq,
      })
      .from(conversations)
      .where(eq(conversations.taskId, taskId));
    return row;
  }

  async function conversationMembersOf(conversationId: string) {
    const rows = await db
      .select({
        userId: conversationMembers.userId,
        lastReadSeq: conversationMembers.lastReadSeq,
      })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId));
    return rows.sort((a, b) => a.userId.localeCompare(b.userId));
  }

  describe('task creation and access', () => {
    it('creates a task discussion visible to project members only', async () => {
      const task = await createTask(dev, { title: 'Discussion' });
      const discussionId = task.discussionConversationId;
      expect(discussionId).toEqual(expect.any(String));

      expect(await discussionOf(task.id)).toEqual({
        id: discussionId,
        workspaceId,
        kind: 'task',
        projectId,
        taskId: task.id,
        name: null,
        isPrivate: null,
        ownerId: null,
        dmUserA: null,
        dmUserB: null,
        lastSeq: '0',
      });
      expect(
        (await conversationMembersOf(discussionId)).map((row) => row.userId),
      ).toEqual([owner.id, lead.id, dev.id].sort());

      for (const user of [owner, lead, dev]) {
        await history(user, discussionId).expect(200);
      }
      for (const user of [admin, outsider, stranger]) {
        await history(user, discussionId).expect(404);
        await markRead(user, discussionId, '0').expect(404);
      }

      const fetched = await http(dev).get(taskPath(task.id)).expect(200);
      expect(fetched.body).toMatchObject({
        id: task.id,
        discussionConversationId: discussionId,
      });
      const list = await http(dev).get(tasksPath()).expect(200);
      expect(list.body).toEqual([
        expect.objectContaining({
          id: task.id,
          discussionConversationId: discussionId,
        }),
      ]);
      const board = await http(dev).get(`${projectPath()}/board`).expect(200);
      const boardTasks = (board.body as { tasks: TaskBody[] }[]).flatMap(
        (column) => column.tasks,
      );
      expect(boardTasks).toEqual([
        expect.objectContaining({
          id: task.id,
          discussionConversationId: discussionId,
        }),
      ]);
    });

    it('adds and removes a project member in task discussions and rooms', async () => {
      const task = await createTask(owner, { title: 'Members' });
      const discussionId = task.discussionConversationId;
      const room = `chat:${discussionId}`;
      const outsiderTab = await socketOf(outsider);
      const devTab = await socketOf(dev);
      await waitForSocketToJoin(first, devTab, room);

      await http(owner)
        .post(`${projectPath()}/members`)
        .send({ userId: outsider.id, role: 'developer' })
        .expect(201);

      expect(
        (await conversationMembersOf(discussionId)).map((row) => row.userId),
      ).toEqual([owner.id, lead.id, dev.id, outsider.id].sort());
      await history(outsider, discussionId).expect(200);
      await waitForSocketToJoin(first, outsiderTab, room);
      const fromOutsider = await sent(outsiderTab, discussionId, 'Joined');
      expect(await devTab.waitFor('message:new')).toEqual(fromOutsider);

      await http(owner)
        .delete(`${projectPath()}/members/${outsider.id}`)
        .expect(204);

      await waitForSocketToLeave(first, outsiderTab, room);
      expect(
        (await conversationMembersOf(discussionId)).map((row) => row.userId),
      ).toEqual([owner.id, lead.id, dev.id].sort());
      await history(outsider, discussionId).expect(404);
      await expect(
        send(outsiderTab, discussionId, 'After removal'),
      ).resolves.toMatchObject({ ok: false });
      await sent(devTab, discussionId, 'Still here');
      await settle();
      expect(outsiderTab.received('message:new')).toEqual([]);
    });

    it('removes task discussion membership when a user is removed from the workspace', async () => {
      const task = await createTask(owner, { title: 'Leave workspace' });
      const discussionId = task.discussionConversationId;
      const room = `chat:${discussionId}`;
      const devTab = await socketOf(dev);
      await waitForSocketToJoin(first, devTab, room);

      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${dev.id}`)
        .expect(204);

      await waitForSocketToLeave(first, devTab, room);
      expect(
        (await conversationMembersOf(discussionId)).map((row) => row.userId),
      ).toEqual([owner.id, lead.id].sort());
      await history(dev, discussionId).expect(404);
    });
  });

  describe('messages in a task discussion', () => {
    it('sends messages, mentions, quotes and thread replies across instances', async () => {
      const leadTab = await socketOf(lead, second);
      const task = await createTask(owner, { title: 'Conversation' });
      const discussionId = task.discussionConversationId;
      const room = `chat:${discussionId}`;

      expect(await leadTab.waitFor('task:created')).toMatchObject({
        id: task.id,
        discussionConversationId: discussionId,
      });
      await waitForSocketToJoin(second, leadTab, room);
      const devTab = await socketOf(dev, first);
      await waitForSocketToJoin(first, devTab, room);

      const root = await sent(devTab, discussionId, `Hi <@${lead.id}>`);
      expect(root.mentions).toEqual([{ userId: lead.id, name: 'Lena Lead' }]);
      expect(await leadTab.waitFor('message:new', 1)).toEqual(root);
      const mentionEvent = (await leadTab.waitFor(
        'notification:changed',
      )) as NotificationChangedBody;
      expect(mentionEvent).toEqual({
        kind: 'created',
        type: 'mention',
        notificationId: expect.any(String),
        conversationId: discussionId,
        messageId: root.id,
        rootMessageId: null,
      });
      const leadNotifications = (await notifications(lead).expect(200))
        .body as NotificationBody[];
      expect(leadNotifications).toEqual([
        {
          id: mentionEvent.notificationId,
          type: 'mention',
          data: {
            conversationId: discussionId,
            messageId: root.id,
            rootMessageId: null,
            author: { id: dev.id, name: 'Denis Dev' },
          },
          createdAt: expect.any(String),
          readAt: null,
        },
      ]);

      const quoted = await sent(leadTab, discussionId, 'On it', {
        replyToMessageId: root.id,
      });
      expect(quoted).toMatchObject({
        conversationId: discussionId,
        parentId: null,
        replyToMessageId: root.id,
        replyTo: {
          id: root.id,
          userId: dev.id,
          kind: 'user',
          text: root.text,
          deletedAt: null,
        },
      });
      expect(await devTab.waitFor('message:new', 1)).toEqual(quoted);
      expect(await devTab.waitFor('notification:changed')).toEqual({
        kind: 'created',
        type: 'reply',
        notificationId: expect.any(String),
        conversationId: discussionId,
        messageId: quoted.id,
        rootMessageId: null,
      });

      const threadReply = await sent(devTab, discussionId, 'Thread answer', {
        parentId: root.id,
      });
      expect(threadReply).toMatchObject({
        conversationId: discussionId,
        parentId: root.id,
        replyCount: 0,
      });
      expect(await leadTab.waitFor('message:new', 2)).toEqual(threadReply);

      const page = (await history(lead, discussionId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(page.messages.map((message) => message.id)).toEqual([
        root.id,
        quoted.id,
      ]);
      expect(page.messages[0]).toMatchObject({
        replyCount: 1,
        lastReplyAt: threadReply.createdAt,
        replyParticipantIds: [dev.id],
      });
    });

    it('supports edits, reactions, pins and soft delete in a task discussion', async () => {
      const task = await createTask(owner, { title: 'Mutations' });
      const discussionId = task.discussionConversationId;
      const room = `chat:${discussionId}`;
      const devTab = await socketOf(dev, first);
      const leadTab = await socketOf(lead, second);
      await waitForSocketToJoin(first, devTab, room);
      await waitForSocketToJoin(second, leadTab, room);

      const message = await sent(devTab, discussionId, 'Original');
      expect(await leadTab.waitFor('message:new')).toEqual(message);

      const edited = (
        await http(dev)
          .patch(`/api/conversations/${discussionId}/messages/${message.id}`)
          .send({ text: '  Edited  ' })
          .expect(200)
      ).body as MessageBody;
      expect(edited).toMatchObject({
        id: message.id,
        conversationId: discussionId,
        text: 'Edited',
      });
      expect(await devTab.waitFor('message:updated', 1)).toEqual(edited);
      expect(await leadTab.waitFor('message:updated', 1)).toEqual(edited);

      const reacted = (
        await http(lead)
          .put(
            `/api/conversations/${discussionId}/messages/${message.id}/reactions`,
          )
          .send({ emoji: '👍' })
          .expect(200)
      ).body as MessageBody;
      expect(reacted.reactions).toEqual([{ emoji: '👍', userIds: [lead.id] }]);
      expect(await devTab.waitFor('message:updated', 2)).toEqual(reacted);
      expect(await leadTab.waitFor('message:updated', 2)).toEqual(reacted);

      const pinned = (
        await http(lead)
          .put(`/api/conversations/${discussionId}/messages/${message.id}/pin`)
          .expect(200)
      ).body as MessageBody;
      expect(await devTab.waitFor('message:pinned')).toMatchObject({
        conversationId: discussionId,
        messageId: message.id,
        pinnedBy: lead.id,
      });
      expect(await leadTab.waitFor('message:pinned')).toMatchObject({
        conversationId: discussionId,
        messageId: message.id,
        pinnedBy: lead.id,
      });
      const pins = await http(dev)
        .get(`/api/conversations/${discussionId}/pins`)
        .expect(200);
      expect(pins.body).toEqual([
        {
          message: expect.objectContaining({
            id: message.id,
            text: 'Edited',
            changeSeq: pinned.changeSeq,
          }),
          pinnedBy: lead.id,
          pinnedAt: expect.any(String),
        },
      ]);
      await http(outsider)
        .get(`/api/conversations/${discussionId}/pins`)
        .expect(404);

      await http(dev)
        .delete(`/api/conversations/${discussionId}/messages/${message.id}/pin`)
        .expect(200);
      const unpinned = { conversationId: discussionId, messageId: message.id };
      expect(await devTab.waitFor('message:unpinned')).toEqual(unpinned);
      expect(await leadTab.waitFor('message:unpinned')).toEqual(unpinned);

      const tombstone = (
        await http(dev)
          .delete(`/api/conversations/${discussionId}/messages/${message.id}`)
          .expect(200)
      ).body as MessageBody;
      expect(tombstone).toMatchObject({
        id: message.id,
        conversationId: discussionId,
        text: '',
        deletedAt: expect.any(String),
      });
      expect(await devTab.waitFor('message:updated', 3)).toEqual(tombstone);
      expect(await leadTab.waitFor('message:updated', 3)).toEqual(tombstone);
    });

    it('marks a task discussion read and restores a missing membership row lazily', async () => {
      const task = await createTask(owner, { title: 'Read marks' });
      const discussionId = task.discussionConversationId;
      const devTab = await socketOf(dev);
      const root = await sent(devTab, discussionId, 'Unread');

      // Simulate a member missing a row (legacy open-channel behavior): the
      // access check follows project membership, markRead persists the mark.
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, discussionId),
            eq(conversationMembers.userId, lead.id),
          ),
        );
      const state = await markRead(lead, discussionId, root.seq).expect(200);
      expect(state.body).toEqual({
        conversationId: discussionId,
        lastReadSeq: root.seq,
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(
        (await conversationMembersOf(discussionId)).find(
          (row) => row.userId === lead.id,
        ),
      ).toEqual({ userId: lead.id, lastReadSeq: root.seq });
      await markRead(outsider, discussionId, root.seq).expect(404);
    });
  });

  describe('task from a closed channel', () => {
    it('keeps the closed channel private while the task discussion stays open to the project', async () => {
      const closed = await createChannel(owner, {
        name: 'Secret',
        isPrivate: true,
      });
      const ownerTab = await socketOf(owner);
      const secret = await sent(ownerTab, closed.id, 'Top secret message');

      await history(dev, closed.id).expect(404);
      const devChannels = await http(dev).get(channelsPath()).expect(200);
      expect(
        (devChannels.body as { id: string }[]).map((channel) => channel.id),
      ).not.toContain(closed.id);

      const task = await createTask(owner, {
        title: 'Follow up',
        source: { conversationId: closed.id, messageId: secret.id },
      });
      expect(task.source).toEqual({
        conversationId: closed.id,
        messageId: secret.id,
      });
      expect(JSON.stringify(task)).not.toContain('Top secret message');

      const fetched = await http(dev).get(taskPath(task.id)).expect(200);
      expect(fetched.body).toMatchObject({
        id: task.id,
        discussionConversationId: task.discussionConversationId,
        source: { conversationId: closed.id, messageId: secret.id },
      });
      expect(JSON.stringify(fetched.body)).not.toContain('Top secret message');
      const filtered = await http(dev)
        .get(tasksPath())
        .query({
          sourceConversationId: closed.id,
          sourceMessageId: secret.id,
        })
        .expect(200);
      expect(filtered.body).toEqual([
        expect.objectContaining({
          id: task.id,
          discussionConversationId: task.discussionConversationId,
        }),
      ]);

      const discussionId = task.discussionConversationId;
      const devTab = await socketOf(dev);
      await waitForSocketToJoin(first, devTab, `chat:${discussionId}`);
      const fromDev = await sent(
        devTab,
        discussionId,
        `Following up <@${lead.id}>`,
      );
      expect(fromDev.mentions).toEqual([
        { userId: lead.id, name: 'Lena Lead' },
      ]);
      await history(lead, discussionId).expect(200);
      const leadNotifications = (await notifications(lead).expect(200))
        .body as NotificationBody[];
      expect(leadNotifications).toEqual([
        expect.objectContaining({
          type: 'mention',
          data: expect.objectContaining({
            conversationId: discussionId,
            messageId: fromDev.id,
          }),
        }),
      ]);

      // The discussion neither opens the closed channel nor adds its members.
      await history(dev, closed.id).expect(404);
      expect(
        (await conversationMembersOf(closed.id)).map((row) => row.userId),
      ).toEqual([owner.id]);
      expect(
        (await conversationMembersOf(discussionId)).map((row) => row.userId),
      ).toEqual([owner.id, lead.id, dev.id].sort());
    });
  });

  describe('archive and delete', () => {
    it('keeps the task discussion readable and writable while archived', async () => {
      const task = await createTask(owner, { title: 'Archive me' });
      const discussionId = task.discussionConversationId;
      const devTab = await socketOf(dev);
      await waitForSocketToJoin(first, devTab, `chat:${discussionId}`);

      const archived = await http(owner)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      expect(archived.body).toMatchObject({
        id: task.id,
        discussionConversationId: discussionId,
        archivedAt: expect.any(String),
      });
      expect(await devTab.waitFor('task:archived')).toMatchObject({
        id: task.id,
        discussionConversationId: discussionId,
      });

      const message = await sent(devTab, discussionId, 'Still allowed');
      const page = (await history(dev, discussionId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(page.messages).toEqual([message]);

      const restored = await http(owner)
        .post(`${taskPath(task.id)}/restore`)
        .expect(200);
      expect(restored.body).toMatchObject({
        id: task.id,
        discussionConversationId: discussionId,
        archivedAt: null,
      });
      expect(await devTab.waitFor('task:restored')).toMatchObject({
        id: task.id,
        discussionConversationId: discussionId,
      });
      const after = (await history(dev, discussionId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(after.messages).toEqual([message]);
    });

    it('deletes the task discussion, its messages and clears its room with the task', async () => {
      const task = await createTask(owner, { title: 'Delete me' });
      const discussionId = task.discussionConversationId;
      const room = `chat:${discussionId}`;
      const devTab = await socketOf(dev);
      await waitForSocketToJoin(first, devTab, room);
      const message = await sent(devTab, discussionId, 'Will go away');
      await http(lead)
        .put(`/api/conversations/${discussionId}/messages/${message.id}/pin`)
        .expect(200);

      await http(owner).delete(taskPath(task.id)).expect(204);

      expect(await devTab.waitFor('task:deleted')).toEqual({
        taskId: task.id,
      });
      await waitForSocketToLeave(first, devTab, room);
      expect(await discussionOf(task.id)).toBeUndefined();
      expect(
        await db
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.conversationId, discussionId)),
      ).toEqual([]);
      expect(await conversationMembersOf(discussionId)).toEqual([]);
      await history(dev, discussionId).expect(404);
      await markRead(dev, discussionId, '1').expect(404);
      await expect(send(devTab, discussionId, 'After delete')).resolves.toEqual(
        { ok: false, error: 'not_found' },
      );
    });
  });

  describe('startup backfill', () => {
    it('restores discussions and missing members left by the old API without breaking reads', async () => {
      // The deployment runs the migration before switching the API: a task
      // created by the old API in that window has no discussion, and a member
      // it added then has no rows in existing task discussions.
      const existing = await createTask(owner, { title: 'Existing' });
      const devTab = await socketOf(dev);
      const seeded = await sent(
        devTab,
        existing.discussionConversationId,
        'History before the new member',
      );
      expect(seeded.seq).not.toBe('0');

      const [status] = await db
        .select({ id: taskStatuses.id })
        .from(taskStatuses)
        .where(eq(taskStatuses.projectId, projectId))
        .limit(1);
      const [legacyTask] = await db
        .insert(tasks)
        .values({
          projectId,
          number: 100,
          title: 'Legacy task',
          statusId: status.id,
          authorId: owner.id,
          position: '1024',
        })
        .returning({ id: tasks.id });
      await db.insert(projectMembers).values({
        projectId,
        workspaceId,
        userId: outsider.id,
        role: 'developer',
      });

      // Before the backfill the legacy task is invisible to reads (the INNER
      // JOIN with its missing discussion) and the new member has no row in
      // the existing discussion.
      const before = await http(owner).get(tasksPath()).expect(200);
      expect(before.body).toEqual([
        expect.objectContaining({ id: existing.id }),
      ]);
      await http(owner).get(taskPath(legacyTask.id)).expect(404);
      expect(
        (await conversationMembersOf(existing.discussionConversationId)).map(
          (row) => row.userId,
        ),
      ).not.toContain(outsider.id);

      // Tabs are already open on the running instance before the backfill.
      const ownerTab = await socketOf(owner);

      const starting = await initInstance();
      const channels = starting.get(ChannelsService);
      await channels.backfillTaskDiscussions();
      // A second run is idempotent.
      await channels.backfillTaskDiscussions();

      const restored = await discussionOf(legacyTask.id);
      expect(restored).toMatchObject({
        id: expect.any(String),
        workspaceId,
        kind: 'task',
        projectId,
        taskId: legacyTask.id,
        name: null,
        isPrivate: null,
        ownerId: null,
        lastSeq: '0',
      });
      const discussionId = restored.id;
      const legacyMembers = await conversationMembersOf(discussionId);
      expect(legacyMembers.map((row) => row.userId)).toEqual(
        [owner.id, lead.id, dev.id, outsider.id].sort(),
      );
      expect(legacyMembers.every((row) => row.lastReadSeq === '0')).toBe(true);
      const existingMember = (
        await conversationMembersOf(existing.discussionConversationId)
      ).find((row) => row.userId === outsider.id);
      expect(existingMember).toEqual({
        userId: outsider.id,
        lastReadSeq: seeded.seq,
      });

      const list = await http(owner).get(tasksPath()).expect(200);
      expect(list.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: existing.id,
            discussionConversationId: existing.discussionConversationId,
          }),
          expect.objectContaining({
            id: legacyTask.id,
            discussionConversationId: discussionId,
          }),
        ]),
      );
      const fetched = await http(dev).get(taskPath(legacyTask.id)).expect(200);
      expect(fetched.body).toMatchObject({
        id: legacyTask.id,
        title: 'Legacy task',
        discussionConversationId: discussionId,
      });

      // Open tabs get subscribed to the new discussion room through Redis.
      await waitForSocketToJoin(first, ownerTab, `chat:${discussionId}`);
      await waitForSocketToJoin(first, devTab, `chat:${discussionId}`);
      const message = await sent(devTab, discussionId, 'Hello, backfill');
      expect(await ownerTab.waitFor('message:new')).toEqual(message);
    });
  });

  describe('migration backfill', () => {
    it('creates a discussion and member rows for every existing task', async () => {
      const schema = `task_discussion_migration_${randomUUID().replaceAll('-', '')}`;
      const migration = '20261230154219_task_discussion_thread';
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

      const ownerId = randomUUID();
      const developerId = randomUUID();
      const otherId = randomUUID();
      const workspaceIdFixture = randomUUID();
      const projectIdFixture = randomUUID();
      const statusId = randomUUID();
      const taskId = randomUUID();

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
          await tx.execute(sql`
            insert into users (id, email, name)
            values
              (${ownerId}, ${`owner-${randomUUID()}@example.test`}, 'Olga Owner'),
              (${developerId}, ${`dev-${randomUUID()}@example.test`}, 'Denis Dev'),
              (${otherId}, ${`other-${randomUUID()}@example.test`}, 'Oleg Outsider')
          `);
          await tx.execute(sql`
            insert into workspaces (id, name)
            values (${workspaceIdFixture}, 'Legacy team')
          `);
          await tx.execute(sql`
            insert into workspace_members (workspace_id, user_id, role)
            values
              (${workspaceIdFixture}, ${ownerId}, 'owner'),
              (${workspaceIdFixture}, ${developerId}, 'member'),
              (${workspaceIdFixture}, ${otherId}, 'member')
          `);
          await tx.execute(sql`
            insert into projects (id, workspace_id, key, name)
            values (${projectIdFixture}, ${workspaceIdFixture}, 'SITE', 'Site')
          `);
          await tx.execute(sql`
            insert into project_members (project_id, workspace_id, user_id, role)
            values
              (${projectIdFixture}, ${workspaceIdFixture}, ${ownerId}, 'project_admin'),
              (${projectIdFixture}, ${workspaceIdFixture}, ${developerId}, 'developer')
          `);
          await tx.execute(sql`
            insert into task_statuses (id, project_id, name, position)
            values (${statusId}, ${projectIdFixture}, 'Todo', 1024)
          `);
          await tx.execute(sql`
            insert into tasks
              (id, project_id, number, title, status_id, author_id, position)
            values
              (${taskId}, ${projectIdFixture}, 1, 'Legacy task', ${statusId}, ${ownerId}, 1024)
          `);
        });

        await db.transaction(async (tx) => {
          await tx.execute(
            sql`SET LOCAL search_path TO ${sql.identifier(schema)}`,
          );
          for (const statement of await statements(migration)) {
            await tx.execute(sql.raw(statement));
          }
          const rows = (await tx.execute(sql`
            select c.id, c.kind, c.workspace_id, c.project_id, c.task_id,
              c.name, c.is_private, c.owner_id, c.dm_user_a, c.dm_user_b,
              c.last_seq
            from conversations c
            where c.task_id = ${taskId}
          `)) as {
            rows: Array<{
              id: string;
              kind: string;
              workspace_id: string;
              project_id: string;
              task_id: string;
              name: string | null;
              is_private: boolean | null;
              owner_id: string | null;
              dm_user_a: string | null;
              dm_user_b: string | null;
              last_seq: string;
            }>;
          };
          expect(rows.rows).toHaveLength(1);
          const discussion = rows.rows[0];
          expect(discussion).toEqual({
            id: expect.any(String),
            kind: 'task',
            workspace_id: workspaceIdFixture,
            project_id: projectIdFixture,
            task_id: taskId,
            name: null,
            is_private: null,
            owner_id: null,
            dm_user_a: null,
            dm_user_b: null,
            last_seq: '0',
          });
          const members = (await tx.execute(sql`
            select user_id, last_read_seq
            from conversation_members
            where conversation_id = ${discussion.id}
            order by user_id
          `)) as {
            rows: Array<{ user_id: string; last_read_seq: string }>;
          };
          expect(
            members.rows.sort((a, b) => a.user_id.localeCompare(b.user_id)),
          ).toEqual(
            [
              { user_id: ownerId, last_read_seq: '0' },
              { user_id: developerId, last_read_seq: '0' },
            ].sort((a, b) => a.user_id.localeCompare(b.user_id)),
          );
        });
      } finally {
        await db.execute(sql.raw(`DROP SCHEMA "${schema}" CASCADE`));
      }
    });
  });
});
