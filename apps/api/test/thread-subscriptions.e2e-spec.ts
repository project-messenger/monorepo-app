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

// Thread subscriptions, thread_reply notifications and unread counts in
// threads (KAN-158, ADR-0031) end to end, on two backend instances with the
// Redis adapter: manual subscribe/unsubscribe/mark-read, viewer thread fields,
// notifications and mentions in replies, access loss, personalization and
// realtime events. Needs PostgreSQL with migrations and Redis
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

interface MessageBody {
  id: string;
  conversationId: string;
  seq: string;
  changeSeq: string;
  clientId: string;
  kind: 'user' | 'system' | 'integration';
  userId: string | null;
  text: string;
  editedAt: string | null;
  deletedAt: string | null;
  parentId: string | null;
  replyCount: number;
  lastReplyAt: string | null;
  replyParticipantIds: string[];
  threadSubscribed: boolean;
  threadUnreadCount: number;
  createdAt: string;
}

interface PageBody {
  messages: MessageBody[];
  hasMore: boolean;
  lastChangeSeq: string;
}

interface NotificationChangedBody {
  kind: 'created' | 'read' | 'removed';
  type: 'workspace_invitation' | 'mention' | 'thread_reply';
  notificationId: string;
  conversationId?: string;
  messageId?: string;
  rootMessageId?: string | null;
  invitationId?: string;
}

interface NotificationBody {
  id: string;
  type: 'workspace_invitation' | 'mention' | 'thread_reply';
  data: {
    conversationId?: string;
    messageId?: string;
    rootMessageId?: string | null;
    author?: { id: string; name: string };
  };
  createdAt: string;
  readAt: string | null;
}

describe('Thread subscriptions and notifications (e2e, PostgreSQL, Redis)', () => {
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
      ['Olga Owner', 'Ann Member', 'Bob Member', 'Sergey Stranger'].map(
        createUser,
      ),
    );
    const response = await http(owner)
      .post('/api/workspaces')
      .send({ name: 'Threads team' })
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
        email: `threads-${randomUUID()}@example.test`,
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

  async function createGroup(participantIds: string[]) {
    const response = await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups`)
      .send({ participantIds })
      .expect(201);
    return response.body as { id: string };
  }

  function group(user: TestUser, groupId: string) {
    return http(user)
      .get(`/api/workspaces/${workspaceId}/groups/${groupId}`)
      .expect(200);
  }

  function history(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/messages`);
  }

  function replies(user: TestUser, conversationId: string, messageId: string) {
    return http(user).get(
      `/api/conversations/${conversationId}/messages/${messageId}/replies`,
    );
  }

  function notifications(user: TestUser) {
    return http(user).get('/api/notifications');
  }

  function subscribe(
    user: TestUser,
    conversationId: string,
    messageId: string,
  ) {
    return http(user).put(
      `/api/conversations/${conversationId}/messages/${messageId}/thread/subscription`,
    );
  }

  function unsubscribe(
    user: TestUser,
    conversationId: string,
    messageId: string,
  ) {
    return http(user).delete(
      `/api/conversations/${conversationId}/messages/${messageId}/thread/subscription`,
    );
  }

  function markThreadRead(
    user: TestUser,
    conversationId: string,
    messageId: string,
    lastReadSeq: string,
  ) {
    return http(user)
      .patch(
        `/api/conversations/${conversationId}/messages/${messageId}/thread/read`,
      )
      .send({ lastReadSeq });
  }

  function addReaction(
    user: TestUser,
    conversationId: string,
    messageId: string,
    emoji: string,
  ) {
    return http(user)
      .put(
        `/api/conversations/${conversationId}/messages/${messageId}/reactions`,
      )
      .send({ emoji });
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

  function mention(id: string) {
    return `<@${id}>`;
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

  async function createPrivateChannelWithAnn(): Promise<{
    projectId: string;
    channelId: string;
  }> {
    nextProjectKey += 1;
    const project = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: `T${nextProjectKey}`,
        name: `Threads ${nextProjectKey}`,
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

  it('subscribes manually, counts foreign live replies, marks read, unsubscribes and resubscribes', async () => {
    const created = await createGroup([ann.id, bob.id]);
    const groupId = created.id;
    const ownerTab = await socketOf(owner);
    const annTab = await socketOf(ann, second);
    const annOther = await socketOf(ann);
    const bobTab = await socketOf(bob);

    const root = await sent(ownerTab, groupId, 'root');
    const oldReply = await sent(bobTab, groupId, 'old reply', {
      parentId: root.id,
    });
    const before = await history(ann, groupId).expect(200);
    const beforeBody = before.body as PageBody;
    expect(beforeBody.lastChangeSeq).toBe(oldReply.changeSeq);
    expect(beforeBody.messages[0]).toMatchObject({
      id: root.id,
      threadSubscribed: false,
      threadUnreadCount: 0,
    });

    const subscribed = await subscribe(ann, groupId, root.id).expect(200);
    expect(subscribed.body).toEqual({
      subscribed: true,
      lastReadSeq: beforeBody.lastChangeSeq,
      unreadCount: 0,
    });
    const subscribedEvent = {
      conversationId: groupId,
      rootMessageId: root.id,
      subscribed: true,
      lastReadSeq: beforeBody.lastChangeSeq,
      unreadCount: 0,
    };
    expect(await annTab.waitFor('thread:state_updated', 1)).toEqual(
      subscribedEvent,
    );
    expect(await annOther.waitFor('thread:state_updated', 1)).toEqual(
      subscribedEvent,
    );
    await settle();
    expect(ownerTab.received('thread:state_updated')).toEqual([]);
    expect(bobTab.received('thread:state_updated')).toEqual([]);

    // Repeating the subscription is idempotent and keeps the read mark.
    const repeated = await subscribe(ann, groupId, root.id).expect(200);
    expect(repeated.body).toEqual(subscribed.body);
    expect(await annTab.waitFor('thread:state_updated', 2)).toEqual(
      subscribedEvent,
    );

    const annPage = await history(ann, groupId).expect(200);
    expect((annPage.body as PageBody).messages[0]).toMatchObject({
      id: root.id,
      threadSubscribed: true,
      threadUnreadCount: 0,
    });
    const bobPage = await history(bob, groupId).expect(200);
    expect((bobPage.body as PageBody).messages[0]).toMatchObject({
      id: root.id,
      threadSubscribed: false,
      threadUnreadCount: 0,
    });

    // New replies in the subscribed thread notify and update only Ann.
    const reply2 = await sent(bobTab, groupId, 'reply 2', {
      parentId: root.id,
    });
    expect(await annTab.waitFor('notification:changed', 1)).toEqual({
      kind: 'created',
      type: 'thread_reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: reply2.id,
      rootMessageId: root.id,
    });
    expect(await annOther.waitFor('notification:changed', 1)).toEqual(
      annTab.received('notification:changed')[0],
    );
    expect(await annTab.waitFor('thread:state_updated', 3)).toEqual({
      ...subscribedEvent,
      unreadCount: 1,
    });

    const reply3 = await sent(ownerTab, groupId, 'reply 3', {
      parentId: root.id,
    });
    expect(await annTab.waitFor('thread:state_updated', 4)).toEqual({
      ...subscribedEvent,
      unreadCount: 2,
    });
    expect(await annTab.waitFor('notification:changed', 2)).toMatchObject({
      kind: 'created',
      type: 'thread_reply',
      messageId: reply3.id,
      rootMessageId: root.id,
    });

    // Own replies do not count as unread and create no notification.
    const ownReply = await sent(annTab, groupId, 'my reply', {
      parentId: root.id,
    });
    await settle();
    expect(annTab.received('notification:changed')).toHaveLength(2);
    expect(annTab.received('thread:state_updated')).toHaveLength(4);
    expect(ownerTab.received('notification:changed')).toEqual([]);
    expect(bobTab.received('notification:changed')).toEqual([]);

    const annNotifications = (await notifications(ann).expect(200))
      .body as NotificationBody[];
    expect(annNotifications).toHaveLength(2);
    for (const notification of annNotifications) {
      expect(notification).toMatchObject({
        type: 'thread_reply',
        data: {
          conversationId: groupId,
          rootMessageId: root.id,
          author: { id: expect.any(String), name: expect.any(String) },
        },
      });
    }

    const pageWithUnread = await history(ann, groupId).expect(200);
    expect((pageWithUnread.body as PageBody).messages[0]).toMatchObject({
      id: root.id,
      threadSubscribed: true,
      threadUnreadCount: 2,
    });
    // Replies are not roots and never carry thread state.
    const repliesPage = await replies(ann, groupId, root.id).expect(200);
    for (const message of (repliesPage.body as PageBody).messages) {
      expect(message).toMatchObject({
        parentId: root.id,
        threadSubscribed: false,
        threadUnreadCount: 0,
      });
    }
    const sync = (await annTab.emitWithAck('message:sync', {
      conversationId: groupId,
      afterChangeSeq: null,
    })) as PageBody & { ok: true };
    expect(sync.messages[0]).toMatchObject({
      id: root.id,
      threadSubscribed: true,
      threadUnreadCount: 2,
    });
    for (const message of sync.messages.slice(1)) {
      expect(message).toMatchObject({
        threadSubscribed: false,
        threadUnreadCount: 0,
      });
    }

    // Conversation counters count roots only, never thread replies.
    expect((await group(ann, groupId)).body).toMatchObject({
      unreadCount: 1,
      mentionCount: 0,
      firstUnreadSeq: root.seq,
    });

    const partial = await markThreadRead(
      ann,
      groupId,
      root.id,
      reply2.seq,
    ).expect(200);
    expect(partial.body).toEqual({
      subscribed: true,
      lastReadSeq: reply2.seq,
      unreadCount: 1,
    });
    expect(await annTab.waitFor('thread:state_updated', 5)).toEqual({
      ...subscribedEvent,
      lastReadSeq: reply2.seq,
      unreadCount: 1,
    });

    // Clamped to the conversation's lastSeq and never lowered.
    const clamped = await markThreadRead(
      ann,
      groupId,
      root.id,
      '999999999999',
    ).expect(200);
    expect(clamped.body).toEqual({
      subscribed: true,
      lastReadSeq: ownReply.seq,
      unreadCount: 0,
    });
    const lower = await markThreadRead(ann, groupId, root.id, '1').expect(200);
    expect(lower.body).toEqual(clamped.body);
    expect((await group(ann, groupId)).body).toMatchObject({
      unreadCount: 1,
      mentionCount: 0,
      firstUnreadSeq: root.seq,
    });

    await http(ann)
      .patch(`/api/conversations/${groupId}/read`)
      .send({ lastReadSeq: ownReply.seq })
      .expect(200);
    const reply4 = await sent(bobTab, groupId, 'reply 4', {
      parentId: root.id,
    });
    expect(await annTab.waitFor('thread:state_updated', 8)).toEqual({
      ...subscribedEvent,
      lastReadSeq: ownReply.seq,
      unreadCount: 1,
    });
    expect((await group(ann, groupId)).body).toMatchObject({
      unreadCount: 0,
      mentionCount: 0,
      firstUnreadSeq: null,
    });
    expect((await notifications(ann).expect(200)).body).toHaveLength(3);

    const unsubscribed = await unsubscribe(ann, groupId, root.id).expect(200);
    expect(unsubscribed.body).toEqual({
      subscribed: false,
      lastReadSeq: null,
      unreadCount: 0,
    });
    const unsubscribedEvent = {
      conversationId: groupId,
      rootMessageId: root.id,
      subscribed: false,
      lastReadSeq: null,
      unreadCount: 0,
    };
    expect(await annTab.waitFor('thread:state_updated', 9)).toEqual(
      unsubscribedEvent,
    );
    const unsubscribedAgain = await unsubscribe(ann, groupId, root.id).expect(
      200,
    );
    expect(unsubscribedAgain.body).toEqual(unsubscribed.body);
    expect(await annTab.waitFor('thread:state_updated', 10)).toEqual(
      unsubscribedEvent,
    );
    expect((await notifications(ann).expect(200)).body).toHaveLength(3);

    const reply5 = await sent(bobTab, groupId, 'reply 5', {
      parentId: root.id,
    });
    await settle();
    expect(annTab.received('thread:state_updated')).toHaveLength(10);
    expect(annTab.received('notification:changed')).toHaveLength(3);
    const afterUnsubscribe = await history(ann, groupId).expect(200);
    expect((afterUnsubscribe.body as PageBody).messages[0]).toMatchObject({
      id: root.id,
      threadSubscribed: false,
      threadUnreadCount: 0,
    });
    expect(
      (await replies(ann, groupId, root.id).expect(200)).body.messages,
    ).toHaveLength(6);

    const resubscribed = await subscribe(ann, groupId, root.id).expect(200);
    expect(resubscribed.body).toEqual({
      subscribed: true,
      lastReadSeq: reply5.seq,
      unreadCount: 0,
    });
    expect(await annTab.waitFor('thread:state_updated', 11)).toEqual({
      conversationId: groupId,
      rootMessageId: root.id,
      subscribed: true,
      lastReadSeq: reply5.seq,
      unreadCount: 0,
    });
    const finalPage = await history(ann, groupId).expect(200);
    expect((finalPage.body as PageBody).messages[0]).toMatchObject({
      id: root.id,
      threadSubscribed: true,
      threadUnreadCount: 0,
    });
    expect((await group(ann, groupId)).body).toMatchObject({
      unreadCount: 0,
      mentionCount: 0,
      firstUnreadSeq: null,
    });
    expect(reply4.parentId).toBe(root.id);
  });

  it('gives mention priority over thread_reply, persists rootMessageId and cleans up on edit and delete', async () => {
    const created = await createGroup([ann.id, bob.id]);
    const groupId = created.id;
    const ownerTab = await socketOf(owner);
    const annTab = await socketOf(ann, second);
    const bobTab = await socketOf(bob);

    const root = await sent(ownerTab, groupId, 'root');
    await sent(bobTab, groupId, 'old reply', { parentId: root.id });
    const before = await history(ann, groupId).expect(200);
    await subscribe(ann, groupId, root.id).expect(200);
    const stateEvent = {
      conversationId: groupId,
      rootMessageId: root.id,
      subscribed: true,
      lastReadSeq: (before.body as PageBody).lastChangeSeq,
    };
    expect(await annTab.waitFor('thread:state_updated', 1)).toEqual({
      ...stateEvent,
      unreadCount: 0,
    });

    const replyMention = await sent(bobTab, groupId, `Hi ${mention(ann.id)}`, {
      parentId: root.id,
    });
    const mentionCreated = (await annTab.waitFor(
      'notification:changed',
      1,
    )) as NotificationChangedBody;
    expect(mentionCreated).toEqual({
      kind: 'created',
      type: 'mention',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: replyMention.id,
      rootMessageId: root.id,
    });
    expect(await annTab.waitFor('thread:state_updated', 2)).toEqual({
      ...stateEvent,
      unreadCount: 1,
    });
    const firstNotification = (
      (await notifications(ann).expect(200)).body as NotificationBody[]
    )[0]!;
    expect(firstNotification).toMatchObject({
      type: 'mention',
      data: {
        conversationId: groupId,
        messageId: replyMention.id,
        rootMessageId: root.id,
        author: { id: bob.id, name: bob.name },
      },
    });
    await http(ann)
      .patch(`/api/notifications/${firstNotification.id}/read`)
      .expect(200);
    expect(await annTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'read',
      type: 'mention',
      notificationId: firstNotification.id,
      conversationId: groupId,
      messageId: replyMention.id,
      rootMessageId: root.id,
    });

    const replyPlain = await sent(bobTab, groupId, 'plain reply', {
      parentId: root.id,
    });
    const threadReplyCreated = (await annTab.waitFor(
      'notification:changed',
      3,
    )) as NotificationChangedBody;
    expect(threadReplyCreated).toEqual({
      kind: 'created',
      type: 'thread_reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: replyPlain.id,
      rootMessageId: root.id,
    });
    expect(await annTab.waitFor('thread:state_updated', 3)).toEqual({
      ...stateEvent,
      unreadCount: 2,
    });
    const notificationsAfterPlain = (await notifications(ann).expect(200))
      .body as NotificationBody[];
    expect(notificationsAfterPlain).toHaveLength(2);
    const threadReply = notificationsAfterPlain.find(
      (item) => item.type === 'thread_reply',
    )!;
    expect(threadReply.data).toMatchObject({
      conversationId: groupId,
      messageId: replyPlain.id,
      rootMessageId: root.id,
    });
    await http(ann)
      .patch(`/api/notifications/${threadReply.id}/read`)
      .expect(200);
    expect(await annTab.waitFor('notification:changed', 4)).toEqual({
      kind: 'read',
      type: 'thread_reply',
      notificationId: threadReply.id,
      conversationId: groupId,
      messageId: replyPlain.id,
      rootMessageId: root.id,
    });

    // Editing a reply to add a mention replaces the lower-priority
    // thread_reply notification with mention (one notification per message);
    // removing the mention later does not restore thread_reply.
    await edit(bob, groupId, replyPlain.id, `Edited ${mention(ann.id)}`).expect(
      200,
    );
    expect(await annTab.waitFor('notification:changed', 5)).toEqual({
      kind: 'removed',
      type: 'thread_reply',
      notificationId: threadReply.id,
      conversationId: groupId,
      messageId: replyPlain.id,
      rootMessageId: root.id,
    });
    const editMentionCreated = (await annTab.waitFor(
      'notification:changed',
      6,
    )) as NotificationChangedBody;
    expect(editMentionCreated).toEqual({
      kind: 'created',
      type: 'mention',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: replyPlain.id,
      rootMessageId: root.id,
    });
    await settle();
    expect(annTab.received('thread:state_updated')).toHaveLength(3);
    const afterEditMention = (await notifications(ann).expect(200))
      .body as NotificationBody[];
    expect(afterEditMention).toHaveLength(2);
    expect(afterEditMention.map((item) => item.type)).toEqual([
      'mention',
      'mention',
    ]);

    await edit(bob, groupId, replyPlain.id, 'Edited plain').expect(200);
    expect(await annTab.waitFor('notification:changed', 7)).toEqual({
      kind: 'removed',
      type: 'mention',
      notificationId: editMentionCreated.notificationId,
      conversationId: groupId,
      messageId: replyPlain.id,
      rootMessageId: root.id,
    });
    await settle();
    expect(annTab.received('thread:state_updated')).toHaveLength(3);
    expect((await notifications(ann).expect(200)).body).toHaveLength(1);

    // Editing the message no longer has a notification attached: deleting it
    // updates the thread state but emits no notification:changed.
    await remove(bob, groupId, replyPlain.id).expect(200);
    await settle();
    expect(annTab.received('notification:changed')).toHaveLength(7);
    expect(await annTab.waitFor('thread:state_updated', 4)).toEqual({
      ...stateEvent,
      unreadCount: 1,
    });
    expect((await notifications(ann).expect(200)).body).toHaveLength(1);

    await remove(bob, groupId, replyMention.id).expect(200);
    expect(await annTab.waitFor('notification:changed', 8)).toEqual({
      kind: 'removed',
      type: 'mention',
      notificationId: firstNotification.id,
      conversationId: groupId,
      messageId: replyMention.id,
      rootMessageId: root.id,
    });
    expect(await annTab.waitFor('thread:state_updated', 5)).toEqual({
      ...stateEvent,
      unreadCount: 0,
    });
    expect((await notifications(ann).expect(200)).body).toEqual([]);
  });

  it('validates the root and access, and supports integration and deleted roots', async () => {
    const created = await createGroup([ann.id]);
    const groupId = created.id;
    await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups/${groupId}/members`)
      .send({ userId: bob.id })
      .expect(201);
    const ownerTab = await socketOf(owner);
    const annTab = await socketOf(ann);

    const page = await history(owner, groupId).expect(200);
    const system = (page.body as PageBody).messages.find(
      (message) => message.kind === 'system',
    )!;
    expect(system).toBeDefined();
    const root = await sent(ownerTab, groupId, 'root');
    const reply = await sent(annTab, groupId, 'reply', { parentId: root.id });
    const otherGroup = await createGroup([bob.id]);
    const foreignRoot = await sent(ownerTab, otherGroup.id, 'foreign');

    for (const messageId of [
      reply.id,
      system.id,
      foreignRoot.id,
      '999999999',
    ]) {
      const response = await subscribe(ann, groupId, messageId).expect(404);
      expect(response.body).not.toHaveProperty('errorCode');
    }
    await unsubscribe(ann, groupId, reply.id).expect(404);
    await markThreadRead(ann, groupId, system.id, '1').expect(404);
    await subscribe(stranger, groupId, root.id).expect(404);
    await subscribe(ann, MISSING_ID, root.id).expect(404);
    await subscribe(ann, groupId, 'abc').expect(400);
    await markThreadRead(ann, groupId, root.id, 'abc').expect(400);
    await markThreadRead(ann, groupId, root.id, '-1').expect(400);

    // Mark-read without a subscription writes nothing and still reports the
    // state and emits `thread:state_updated` to the user's tabs.
    const statesBefore = annTab.received('thread:state_updated').length;
    const readWithoutSubscription = await markThreadRead(
      ann,
      groupId,
      root.id,
      '1',
    ).expect(200);
    expect(readWithoutSubscription.body).toEqual({
      subscribed: false,
      lastReadSeq: null,
      unreadCount: 0,
    });
    expect(
      await annTab.waitFor('thread:state_updated', statesBefore + 1),
    ).toEqual({
      conversationId: groupId,
      rootMessageId: root.id,
      subscribed: false,
      lastReadSeq: null,
      unreadCount: 0,
    });
    const pageAfterRead = await history(ann, groupId).expect(200);
    expect(
      (pageAfterRead.body as PageBody).messages.find(
        (message) => message.id === root.id,
      ),
    ).toMatchObject({ threadSubscribed: false, threadUnreadCount: 0 });

    const integrationRoot = await addIntegration(groupId, 'PR opened');
    const integrationState = await subscribe(
      ann,
      groupId,
      integrationRoot.id,
    ).expect(200);
    expect(integrationState.body).toEqual({
      subscribed: true,
      lastReadSeq: integrationRoot.changeSeq,
      unreadCount: 0,
    });

    const deletedRoot = await sent(ownerTab, groupId, 'to delete');
    await remove(owner, groupId, deletedRoot.id).expect(200);
    // Like /replies, a deleted root stays a valid thread root.
    const deletedState = await subscribe(ann, groupId, deletedRoot.id).expect(
      200,
    );
    expect(deletedState.body.subscribed).toBe(true);
  });

  it('stops notifying a subscriber who lost channel access and restores unread counting on return', async () => {
    const { projectId, channelId } = await createPrivateChannelWithAnn();
    const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
    const ownerTab = await socketOf(owner);
    const annTab = await socketOf(ann, second);

    const root = await sent(ownerTab, channelId, 'root');
    await subscribe(ann, channelId, root.id).expect(200);
    expect(await annTab.waitFor('thread:state_updated', 1)).toMatchObject({
      conversationId: channelId,
      rootMessageId: root.id,
      unreadCount: 0,
    });
    const reply1 = await sent(ownerTab, channelId, 'reply 1', {
      parentId: root.id,
    });
    expect(await annTab.waitFor('notification:changed', 1)).toMatchObject({
      kind: 'created',
      type: 'thread_reply',
      conversationId: channelId,
      messageId: reply1.id,
      rootMessageId: root.id,
    });
    expect(await annTab.waitFor('thread:state_updated', 2)).toMatchObject({
      conversationId: channelId,
      rootMessageId: root.id,
      unreadCount: 1,
    });

    await http(owner)
      .delete(`${channelsPath}/${channelId}/members/${ann.id}`)
      .expect(204);
    expect((await notifications(ann).expect(200)).body).toEqual([]);

    await sent(ownerTab, channelId, 'reply 2', { parentId: root.id });
    await settle();
    expect(annTab.received('notification:changed')).toHaveLength(1);
    expect(annTab.received('thread:state_updated')).toHaveLength(2);

    await http(owner)
      .post(`${channelsPath}/${channelId}/members`)
      .send({ userId: ann.id })
      .expect(201);
    expect((await notifications(ann).expect(200)).body).toHaveLength(1);
    const returned = await history(ann, channelId).expect(200);
    expect(
      (returned.body as PageBody).messages.find(
        (message) => message.id === root.id,
      ),
    ).toMatchObject({
      id: root.id,
      threadSubscribed: true,
      threadUnreadCount: 2,
    });

    const statesBefore = annTab.received('thread:state_updated').length;
    const notificationsBefore = annTab.received('notification:changed').length;
    const reply3 = await sent(ownerTab, channelId, 'reply 3', {
      parentId: root.id,
    });
    expect(
      await annTab.waitFor('thread:state_updated', statesBefore + 1),
    ).toMatchObject({
      conversationId: channelId,
      rootMessageId: root.id,
      unreadCount: 3,
    });
    expect(
      await annTab.waitFor('notification:changed', notificationsBefore + 1),
    ).toMatchObject({
      kind: 'created',
      type: 'thread_reply',
      messageId: reply3.id,
      rootMessageId: root.id,
    });
  });

  it('keeps a subscription and a concurrent reply consistent', async () => {
    const created = await createGroup([ann.id, bob.id]);
    const groupId = created.id;
    const ownerTab = await socketOf(owner);
    const bobTab = await socketOf(bob);
    const root = await sent(ownerTab, groupId, 'root');

    const [subscribed, reply] = await Promise.all([
      subscribe(ann, groupId, root.id),
      sent(bobTab, groupId, 'racing reply', { parentId: root.id }),
    ]);
    expect(subscribed.status).toBe(200);
    const state = subscribed.body as {
      subscribed: boolean;
      lastReadSeq: string;
      unreadCount: number;
    };
    expect(state.subscribed).toBe(true);
    expect(state.unreadCount).toBe(0);
    const expectedUnread =
      BigInt(reply.seq) > BigInt(state.lastReadSeq) ? 1 : 0;

    const page = await history(ann, groupId).expect(200);
    expect(
      (page.body as PageBody).messages.find(
        (message) => message.id === root.id,
      ),
    ).toMatchObject({
      threadSubscribed: true,
      threadUnreadCount: expectedUnread,
    });
    const list = (await notifications(ann).expect(200))
      .body as NotificationBody[];
    expect(list).toHaveLength(expectedUnread);
    if (expectedUnread === 1) {
      expect(list[0]).toMatchObject({
        type: 'thread_reply',
        data: {
          conversationId: groupId,
          messageId: reply.id,
          rootMessageId: root.id,
          author: { id: bob.id, name: bob.name },
        },
      });
    }
  });

  it('personalizes root message:updated and retried message:new per viewer across instances', async () => {
    const created = await createGroup([ann.id, bob.id]);
    const groupId = created.id;
    const ownerTab = await socketOf(owner);
    const annTab = await socketOf(ann, second);
    const annOther = await socketOf(ann);
    const bobTab = await socketOf(bob);

    const rootClientId = randomUUID();
    const root = await sent(ownerTab, groupId, 'root', {
      clientId: rootClientId,
    });
    await subscribe(ann, groupId, root.id).expect(200);
    await annTab.waitFor('thread:state_updated', 1);
    await annOther.waitFor('thread:state_updated', 1);
    await sent(bobTab, groupId, 'reply', { parentId: root.id });
    await annTab.waitFor('thread:state_updated', 2);

    const edited = await edit(owner, groupId, root.id, 'root edited').expect(
      200,
    );
    expect(edited.body).toMatchObject({
      id: root.id,
      text: 'root edited',
      threadSubscribed: false,
      threadUnreadCount: 0,
    });
    for (const tab of [annTab, annOther]) {
      expect(await tab.waitFor('message:updated', 1)).toMatchObject({
        id: root.id,
        text: 'root edited',
        threadSubscribed: true,
        threadUnreadCount: 1,
      });
    }
    for (const tab of [ownerTab, bobTab]) {
      expect(await tab.waitFor('message:updated', 1)).toMatchObject({
        id: root.id,
        text: 'root edited',
        threadSubscribed: false,
        threadUnreadCount: 0,
      });
    }

    const annNewBefore = annTab.received('message:new').length;
    const bobNewBefore = bobTab.received('message:new').length;
    const ownerNewBefore = ownerTab.received('message:new').length;
    const retry = (await send(ownerTab, groupId, 'ignored', {
      clientId: rootClientId,
    })) as { ok: true; message: MessageBody };
    expect(retry).toMatchObject({
      ok: true,
      message: {
        id: root.id,
        text: 'root edited',
        replyCount: 1,
        threadSubscribed: false,
        threadUnreadCount: 0,
      },
    });
    expect(await annTab.waitFor('message:new', annNewBefore + 1)).toMatchObject(
      {
        id: root.id,
        text: 'root edited',
        threadSubscribed: true,
        threadUnreadCount: 1,
      },
    );
    expect(await bobTab.waitFor('message:new', bobNewBefore + 1)).toMatchObject(
      {
        id: root.id,
        text: 'root edited',
        threadSubscribed: false,
        threadUnreadCount: 0,
      },
    );
    await settle();
    expect(ownerTab.received('message:new')).toHaveLength(ownerNewBefore);

    const reacted = await addReaction(ann, groupId, root.id, '👍').expect(200);
    expect(reacted.body).toMatchObject({
      id: root.id,
      reactions: [{ emoji: '👍', userIds: [ann.id] }],
    });
    for (const tab of [annTab, annOther]) {
      expect(await tab.waitFor('message:updated', 2)).toMatchObject({
        id: root.id,
        reactions: [{ emoji: '👍', userIds: [ann.id] }],
        threadSubscribed: true,
        threadUnreadCount: 1,
      });
    }
    for (const tab of [ownerTab, bobTab]) {
      expect(await tab.waitFor('message:updated', 2)).toMatchObject({
        id: root.id,
        reactions: [{ emoji: '👍', userIds: [ann.id] }],
        threadSubscribed: false,
        threadUnreadCount: 0,
      });
    }
  });
});
