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

// Message replies and reply notifications (KAN-168, ADR-0035) end to end, on
// two backend instances with the Redis adapter: replies in the main feed,
// threads and DMs, live quotes after edits and tombstone quotes after deletes,
// notification priorities, validation and read-only DMs. Needs PostgreSQL with
// migrations and Redis (`pnpm infra:up`, `pnpm --filter api db:migrate`).

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  name: string;
  cookie: string;
}

interface ReplyToBody {
  id: string;
  userId: string | null;
  kind: 'user' | 'integration';
  text: string;
  deletedAt: string | null;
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
  replyToMessageId: string | null;
  replyTo: ReplyToBody | null;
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

interface NotificationChangedBody {
  kind: 'created' | 'read' | 'removed';
  type: 'workspace_invitation' | 'mention' | 'reply' | 'thread_reply';
  notificationId: string;
  conversationId?: string;
  messageId?: string;
  rootMessageId?: string | null;
  invitationId?: string;
}

interface NotificationBody {
  id: string;
  type: 'workspace_invitation' | 'mention' | 'reply' | 'thread_reply';
  data: {
    conversationId?: string;
    messageId?: string;
    rootMessageId?: string | null;
    author?: { id: string; name: string };
  };
  createdAt: string;
  readAt: string | null;
}

describe('Message replies and reply notifications (e2e, PostgreSQL, Redis)', () => {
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
      .send({ name: 'Replies team' })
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
        email: `replies-${randomUUID()}@example.test`,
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
        key: `R${nextProjectKey}`,
        name: `Replies ${nextProjectKey}`,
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
    options: {
      text: string;
      parentId?: string;
      replyToMessageId?: string;
      clientId?: string;
    },
  ) {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: options.clientId ?? randomUUID(),
      text: options.text,
      ...(options.parentId === undefined ? {} : { parentId: options.parentId }),
      ...(options.replyToMessageId === undefined
        ? {}
        : { replyToMessageId: options.replyToMessageId }),
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text: string,
    options: {
      parentId?: string;
      replyToMessageId?: string;
      clientId?: string;
    } = {},
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, { text, ...options })) as {
      ok: boolean;
      message: MessageBody;
    };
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

  function pageMessage(page: PageBody, id: string): MessageBody {
    const message = page.messages.find((item) => item.id === id);
    if (!message) throw new Error(`Message ${id} is missing from the page`);
    return message;
  }

  function settle(ms = 250) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  it('quotes a message in the main feed without a thread, keeps the quote live on edit and tombstones it on delete', async () => {
    const groupId = await createGroup([ann.id, bob.id]);
    const ownerTab = await socketOf(owner, second);
    const annTab = await socketOf(ann);
    const bobTab = await socketOf(bob);
    const strangerTab = await socketOf(stranger);

    const target = await sent(ownerTab, groupId, 'Original');
    expect(await annTab.waitFor('message:new', 1)).toEqual(target);
    expect(await bobTab.waitFor('message:new', 1)).toEqual(target);

    const clientId = randomUUID();
    const reply = await sent(bobTab, groupId, 'Answer', {
      replyToMessageId: target.id,
      clientId,
    });
    expect(reply).toMatchObject({
      conversationId: groupId,
      clientId,
      text: 'Answer',
      parentId: null,
      replyToMessageId: target.id,
      replyTo: {
        id: target.id,
        userId: owner.id,
        kind: 'user',
        text: 'Original',
        deletedAt: null,
      },
      replyCount: 0,
      lastReplyAt: null,
      replyParticipantIds: [],
    });
    expect(await ownerTab.waitFor('message:new', 1)).toEqual(reply);
    expect(await annTab.waitFor('message:new', 2)).toEqual(reply);

    const created = (await ownerTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    expect(created).toEqual({
      kind: 'created',
      type: 'reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: reply.id,
      rootMessageId: null,
    });
    await settle();
    expect(strangerTab.received('message:new')).toEqual([]);
    expect(strangerTab.received('notification:changed')).toEqual([]);
    expect(annTab.received('notification:changed')).toEqual([]);

    expect((await notifications(owner).expect(200)).body).toEqual([
      {
        id: created.notificationId,
        type: 'reply',
        data: {
          conversationId: groupId,
          messageId: reply.id,
          rootMessageId: null,
          author: { id: bob.id, name: 'Bob Member' },
        },
        createdAt: expect.any(String),
        readAt: null,
      },
    ]);
    await notifications(ann).expect(200, []);

    // A retry with the same clientId returns the stored reply with its own
    // quote and creates no duplicate notification, even with other fields.
    const retry = await send(bobTab, groupId, {
      text: 'Changed text',
      clientId,
    });
    expect(retry).toEqual({ ok: true, message: reply });
    await settle();
    expect(ownerTab.received('notification:changed')).toHaveLength(1);
    expect((await notifications(owner).expect(200)).body).toHaveLength(1);

    // The main feed has both messages as roots: the quote made no thread.
    const feed = (await history(ann, groupId).expect(200)).body as PageBody;
    expect(pageMessage(feed, target.id)).toMatchObject({
      parentId: null,
      replyCount: 0,
      lastReplyAt: null,
      replyParticipantIds: [],
    });
    expect(pageMessage(feed, reply.id).replyTo).toEqual({
      id: target.id,
      userId: owner.id,
      kind: 'user',
      text: 'Original',
      deletedAt: null,
    });

    // Editing the reply keeps its quote and notification; editing the target
    // updates the quote in fresh loads without touching the reply's changeSeq.
    const editedReply = (
      await edit(bob, groupId, reply.id, 'Answer edited').expect(200)
    ).body as MessageBody;
    expect(editedReply).toMatchObject({
      id: reply.id,
      text: 'Answer edited',
      replyToMessageId: target.id,
      replyTo: {
        id: target.id,
        userId: owner.id,
        kind: 'user',
        text: 'Original',
        deletedAt: null,
      },
    });
    expect((await notifications(owner).expect(200)).body).toHaveLength(1);

    const editedTarget = (
      await edit(owner, groupId, target.id, 'Edited original').expect(200)
    ).body as MessageBody;
    expect(editedTarget).toMatchObject({
      id: target.id,
      text: 'Edited original',
      replyToMessageId: null,
      replyTo: null,
    });
    await settle();
    const afterEdit = (await history(ann, groupId).expect(200))
      .body as PageBody;
    expect(pageMessage(afterEdit, editedReply.id)).toMatchObject({
      id: reply.id,
      changeSeq: editedReply.changeSeq,
      text: 'Answer edited',
      replyToMessageId: target.id,
      replyTo: {
        id: target.id,
        userId: owner.id,
        kind: 'user',
        text: 'Edited original',
        deletedAt: null,
      },
    });
    // No fan-out: sync after the reply's changeSeq returns only the edited
    // target, not every reply quoting it.
    expect(
      await annTab.emitWithAck('message:sync', {
        conversationId: groupId,
        afterChangeSeq: editedReply.changeSeq,
      }),
    ).toEqual({
      ok: true,
      messages: [editedTarget],
      hasMore: false,
      lastChangeSeq: editedTarget.changeSeq,
    });

    // Deleting the target turns the quote into a tombstone; the reply
    // notification survives because it belongs to the reply.
    await remove(owner, groupId, target.id).expect(200);
    await settle();
    const afterDelete = (await history(ann, groupId).expect(200))
      .body as PageBody;
    const tombstoneTarget = pageMessage(afterDelete, target.id);
    expect(tombstoneTarget).toMatchObject({
      text: '',
      deletedAt: expect.any(String),
    });
    expect(pageMessage(afterDelete, reply.id)).toMatchObject({
      id: reply.id,
      changeSeq: editedReply.changeSeq,
      replyToMessageId: target.id,
      replyTo: {
        id: target.id,
        userId: owner.id,
        kind: 'user',
        text: '',
        deletedAt: tombstoneTarget.deletedAt,
      },
    });
    expect((await notifications(owner).expect(200)).body).toHaveLength(1);

    // Deleting the reply removes its reply notification and tells the tabs.
    await remove(bob, groupId, reply.id).expect(200);
    expect(await ownerTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'removed',
      type: 'reply',
      notificationId: created.notificationId,
      conversationId: groupId,
      messageId: reply.id,
      rootMessageId: null,
    });
    await notifications(owner).expect(200, []);
  });

  it('supports replies in threads, quoting a thread reply, quoting another reply and in a DM', async () => {
    const groupId = await createGroup([ann.id, bob.id]);
    const ownerTab = await socketOf(owner, second);
    const annTab = await socketOf(ann);
    const bobTab = await socketOf(bob);

    const root = await sent(ownerTab, groupId, 'Root');
    expect(await annTab.waitFor('message:new', 1)).toEqual(root);
    expect(await bobTab.waitFor('message:new', 1)).toEqual(root);
    const inThread = await sent(annTab, groupId, 'In thread', {
      parentId: root.id,
    });
    expect(await ownerTab.waitFor('message:new', 1)).toEqual(inThread);

    // A quote in the main feed does not become a thread reply, and quoting a
    // thread reply is allowed.
    const quoteInFeed = await sent(bobTab, groupId, 'Quote in feed', {
      replyToMessageId: inThread.id,
    });
    expect(quoteInFeed).toMatchObject({
      parentId: null,
      replyToMessageId: inThread.id,
      replyTo: {
        id: inThread.id,
        userId: ann.id,
        kind: 'user',
        text: 'In thread',
        deletedAt: null,
      },
    });
    const pageAfterQuote = (await history(bob, groupId).expect(200))
      .body as PageBody;
    expect(pageMessage(pageAfterQuote, root.id)).toMatchObject({
      replyCount: 1,
      replyParticipantIds: [ann.id],
    });
    const fromAnn = (await annTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    expect(fromAnn).toEqual({
      kind: 'created',
      type: 'reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: quoteInFeed.id,
      rootMessageId: null,
    });

    // A message in a thread can be both a thread reply and a quote.
    const threadQuote = await sent(ownerTab, groupId, 'Thread quote', {
      parentId: root.id,
      replyToMessageId: inThread.id,
    });
    expect(threadQuote).toMatchObject({
      parentId: root.id,
      replyToMessageId: inThread.id,
      replyTo: {
        id: inThread.id,
        userId: ann.id,
        kind: 'user',
        text: 'In thread',
        deletedAt: null,
      },
    });
    expect(await annTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'created',
      type: 'reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: threadQuote.id,
      rootMessageId: root.id,
    });

    const threadPage = (await replies(owner, groupId, root.id).expect(200))
      .body as PageBody;
    expect(pageMessage(threadPage, threadQuote.id)).toMatchObject({
      parentId: root.id,
      replyToMessageId: inThread.id,
      replyTo: { id: inThread.id, text: 'In thread', deletedAt: null },
    });
    expect(
      await bobTab.emitWithAck('message:sync', {
        conversationId: groupId,
        afterChangeSeq: quoteInFeed.changeSeq,
      }),
    ).toEqual({
      ok: true,
      messages: [threadQuote],
      hasMore: false,
      lastChangeSeq: threadQuote.changeSeq,
    });

    // Editing and deleting the quoted thread reply are reflected in /replies.
    await edit(ann, groupId, inThread.id, 'In thread edited').expect(200);
    await settle();
    const afterThreadEdit = (await replies(owner, groupId, root.id).expect(200))
      .body as PageBody;
    expect(pageMessage(afterThreadEdit, threadQuote.id).replyTo).toEqual({
      id: inThread.id,
      userId: ann.id,
      kind: 'user',
      text: 'In thread edited',
      deletedAt: null,
    });
    await remove(ann, groupId, inThread.id).expect(200);
    await settle();
    const afterThreadDelete = (
      await replies(owner, groupId, root.id).expect(200)
    ).body as PageBody;
    const tombstone = pageMessage(afterThreadDelete, inThread.id);
    expect(tombstone.deletedAt).toEqual(expect.any(String));
    expect(pageMessage(afterThreadDelete, threadQuote.id).replyTo).toEqual({
      id: inThread.id,
      userId: ann.id,
      kind: 'user',
      text: '',
      deletedAt: tombstone.deletedAt,
    });

    // A reply to a reply in a DM, with the target author notified.
    const dmId = await openDm(ann);
    const dmTarget = await sent(ownerTab, dmId, 'DM target');
    expect(await annTab.waitFor('message:new', 4)).toEqual(dmTarget);
    const dmReply = await sent(annTab, dmId, 'DM answer', {
      replyToMessageId: dmTarget.id,
    });
    expect(dmReply).toMatchObject({
      conversationId: dmId,
      parentId: null,
      replyToMessageId: dmTarget.id,
      replyTo: {
        id: dmTarget.id,
        userId: owner.id,
        kind: 'user',
        text: 'DM target',
        deletedAt: null,
      },
    });
    const ownerReplyNotification = (await ownerTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    expect(ownerReplyNotification).toMatchObject({
      kind: 'created',
      type: 'reply',
      conversationId: dmId,
      messageId: dmReply.id,
      rootMessageId: null,
    });
    expect((await notifications(owner).expect(200)).body).toEqual([
      expect.objectContaining({
        id: ownerReplyNotification.notificationId,
        type: 'reply',
        data: {
          conversationId: dmId,
          messageId: dmReply.id,
          rootMessageId: null,
          author: { id: ann.id, name: 'Ann Member' },
        },
      }),
    ]);

    const replyToReply = await sent(ownerTab, dmId, 'Nested quote', {
      replyToMessageId: dmReply.id,
    });
    expect(replyToReply.replyTo).toEqual({
      id: dmReply.id,
      userId: ann.id,
      kind: 'user',
      text: 'DM answer',
      deletedAt: null,
    });
    expect(await annTab.waitFor('notification:changed', 3)).toEqual({
      kind: 'created',
      type: 'reply',
      notificationId: expect.any(String),
      conversationId: dmId,
      messageId: replyToReply.id,
      rootMessageId: null,
    });
  });

  it('applies mention > reply > thread_reply priority, skips self and integration targets, and emits read and removed events', async () => {
    const groupId = await createGroup([ann.id, bob.id]);
    const ownerTab = await socketOf(owner, second);
    const annTab = await socketOf(ann);
    const bobTab = await socketOf(bob);

    const root = await sent(ownerTab, groupId, 'Root');
    expect(await annTab.waitFor('message:new', 1)).toEqual(root);
    expect(await bobTab.waitFor('message:new', 1)).toEqual(root);
    const annTarget = await sent(annTab, groupId, 'Ann target', {
      parentId: root.id,
    });
    expect(await ownerTab.waitFor('message:new', 1)).toEqual(annTarget);
    await subscribe(ann, groupId, root.id).expect(200);
    await subscribe(owner, groupId, root.id).expect(200);

    // Ann is both the quoted author and a thread subscriber: she gets only
    // reply. Owner, a subscriber but not the quoted author, gets thread_reply.
    const bobReply = await sent(bobTab, groupId, 'Bob thread reply', {
      parentId: root.id,
      replyToMessageId: annTarget.id,
    });
    const annReply = (await annTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    const ownerThread = (await ownerTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    expect(annReply).toEqual({
      kind: 'created',
      type: 'reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect(ownerThread).toEqual({
      kind: 'created',
      type: 'thread_reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect((await notifications(ann).expect(200)).body).toEqual([
      expect.objectContaining({
        id: annReply.notificationId,
        type: 'reply',
        data: {
          conversationId: groupId,
          messageId: bobReply.id,
          rootMessageId: root.id,
          author: { id: bob.id, name: 'Bob Member' },
        },
      }),
    ]);

    // A mention wins over a quote of the same author's message.
    const bobMention = await sent(bobTab, groupId, `Hi <@${ann.id}>`, {
      replyToMessageId: annTarget.id,
    });
    const annMention = (await annTab.waitFor(
      'notification:changed',
      2,
    )) as NotificationChangedBody;
    expect(annMention).toEqual({
      kind: 'created',
      type: 'mention',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: bobMention.id,
      rootMessageId: null,
    });
    const annNotifications = (await notifications(ann).expect(200))
      .body as NotificationBody[];
    expect(annNotifications).toHaveLength(2);
    expect(annNotifications.map((item) => item.type)).toEqual([
      'mention',
      'reply',
    ]);

    // A self quote creates no reply notification.
    await sent(annTab, groupId, 'Self quote', {
      replyToMessageId: annTarget.id,
    });
    // An integration target has no author to notify.
    const integration = await addIntegration(groupId, 'PR opened');
    const quotedIntegration = await sent(bobTab, groupId, 'About the PR', {
      replyToMessageId: integration.id,
    });
    expect(quotedIntegration.replyTo).toEqual({
      id: integration.id,
      userId: null,
      kind: 'integration',
      text: 'PR opened',
      deletedAt: null,
    });
    await settle();
    expect(annTab.received('notification:changed')).toHaveLength(2);
    expect(ownerTab.received('notification:changed')).toHaveLength(1);
    expect((await notifications(ann).expect(200)).body).toHaveLength(2);
    const ownerNotifications = (await notifications(owner).expect(200))
      .body as NotificationBody[];
    expect(ownerNotifications.map((item) => item.type)).toEqual([
      'thread_reply',
    ]);

    // Deleting the reply removes both its reply and thread_reply
    // notifications, with removed events for their recipients.
    await remove(bob, groupId, bobReply.id).expect(200);
    expect(await annTab.waitFor('notification:changed', 3)).toEqual({
      kind: 'removed',
      type: 'reply',
      notificationId: annReply.notificationId,
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect(await ownerTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'removed',
      type: 'thread_reply',
      notificationId: ownerThread.notificationId,
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    const annAfterDelete = (await notifications(ann).expect(200))
      .body as NotificationBody[];
    expect(annAfterDelete).toEqual([
      expect.objectContaining({
        id: annMention.notificationId,
        type: 'mention',
      }),
    ]);

    // Marking the mention read emits a typed read event.
    await http(ann)
      .patch(`/api/notifications/${annMention.notificationId}/read`)
      .expect(200);
    expect(await annTab.waitFor('notification:changed', 4)).toEqual({
      kind: 'read',
      type: 'mention',
      notificationId: annMention.notificationId,
      conversationId: groupId,
      messageId: bobMention.id,
      rootMessageId: null,
    });
  });

  it('replaces reply and thread_reply with mention on edit, keeps one notification for all three triggers, and does not restore them when the mention is removed', async () => {
    const groupId = await createGroup([ann.id, bob.id]);
    const ownerTab = await socketOf(owner, second);
    const annTab = await socketOf(ann);
    const bobTab = await socketOf(bob);

    const root = await sent(ownerTab, groupId, 'Root');
    expect(await annTab.waitFor('message:new', 1)).toEqual(root);
    expect(await bobTab.waitFor('message:new', 1)).toEqual(root);
    const annTarget = await sent(annTab, groupId, 'Ann target');
    await subscribe(ann, groupId, root.id).expect(200);
    await subscribe(owner, groupId, root.id).expect(200);

    // Ann is the quoted author (reply); Owner is a thread subscriber
    // (thread_reply).
    const bobReply = await sent(bobTab, groupId, 'Bob reply', {
      parentId: root.id,
      replyToMessageId: annTarget.id,
    });
    const annReplyCreated = (await annTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    const ownerThreadCreated = (await ownerTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    expect(annReplyCreated).toEqual({
      kind: 'created',
      type: 'reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect(ownerThreadCreated).toEqual({
      kind: 'created',
      type: 'thread_reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });

    // Adding mentions for both replaces their lower-priority notifications:
    // removed first, then mention created; one notification per recipient.
    await edit(
      bob,
      groupId,
      bobReply.id,
      `Edited <@${ann.id}> <@${owner.id}>`,
    ).expect(200);
    expect(await annTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'removed',
      type: 'reply',
      notificationId: annReplyCreated.notificationId,
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect(await ownerTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'removed',
      type: 'thread_reply',
      notificationId: ownerThreadCreated.notificationId,
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    const annMentionCreated = (await annTab.waitFor(
      'notification:changed',
      3,
    )) as NotificationChangedBody;
    const ownerMentionCreated = (await ownerTab.waitFor(
      'notification:changed',
      3,
    )) as NotificationChangedBody;
    expect(annMentionCreated).toEqual({
      kind: 'created',
      type: 'mention',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect(ownerMentionCreated).toEqual({
      kind: 'created',
      type: 'mention',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect((await notifications(ann).expect(200)).body).toEqual([
      expect.objectContaining({
        id: annMentionCreated.notificationId,
        type: 'mention',
      }),
    ]);
    expect((await notifications(owner).expect(200)).body).toEqual([
      expect.objectContaining({
        id: ownerMentionCreated.notificationId,
        type: 'mention',
      }),
    ]);

    // Removing the mentions deletes mention notifications and does not
    // restore reply or thread_reply.
    await edit(bob, groupId, bobReply.id, 'Plain edit').expect(200);
    expect(await annTab.waitFor('notification:changed', 4)).toEqual({
      kind: 'removed',
      type: 'mention',
      notificationId: annMentionCreated.notificationId,
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    expect(await ownerTab.waitFor('notification:changed', 4)).toEqual({
      kind: 'removed',
      type: 'mention',
      notificationId: ownerMentionCreated.notificationId,
      conversationId: groupId,
      messageId: bobReply.id,
      rootMessageId: root.id,
    });
    await notifications(ann).expect(200, []);
    await notifications(owner).expect(200, []);

    // A thread reply can trigger mention, reply and thread_reply for Ann at
    // once (subscriber, quoted author, mentioned): she gets only mention.
    const allThree = await sent(bobTab, groupId, `All three <@${ann.id}>`, {
      parentId: root.id,
      replyToMessageId: annTarget.id,
    });
    const annAll = (await annTab.waitFor(
      'notification:changed',
      5,
    )) as NotificationChangedBody;
    expect(annAll).toEqual({
      kind: 'created',
      type: 'mention',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: allThree.id,
      rootMessageId: root.id,
    });
    const ownerAll = (await ownerTab.waitFor(
      'notification:changed',
      5,
    )) as NotificationChangedBody;
    expect(ownerAll).toEqual({
      kind: 'created',
      type: 'thread_reply',
      notificationId: expect.any(String),
      conversationId: groupId,
      messageId: allThree.id,
      rootMessageId: root.id,
    });
    await settle();
    expect(annTab.received('notification:changed')).toHaveLength(5);
    expect((await notifications(ann).expect(200)).body).toEqual([
      expect.objectContaining({ id: annAll.notificationId, type: 'mention' }),
    ]);
  });

  it('hides a reply notification after losing access, allows marking it read and sends no removed event', async () => {
    const { projectId, channelId } = await createPrivateChannelWithAnn();
    const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
    const ownerTab = await socketOf(owner, second);
    const annTab = await socketOf(ann);

    const annTarget = await sent(annTab, channelId, 'Secret target');
    const ownerReply = await sent(ownerTab, channelId, 'Secret answer', {
      replyToMessageId: annTarget.id,
    });
    const created = (await annTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    expect(created).toEqual({
      kind: 'created',
      type: 'reply',
      notificationId: expect.any(String),
      conversationId: channelId,
      messageId: ownerReply.id,
      rootMessageId: null,
    });
    expect((await notifications(ann).expect(200)).body).toEqual([
      expect.objectContaining({
        id: created.notificationId,
        type: 'reply',
      }),
    ]);

    await http(owner)
      .delete(`${channelsPath}/${channelId}/members/${ann.id}`)
      .expect(204);
    await history(ann, channelId).expect(404);
    await notifications(ann).expect(200, []);

    // Marking the hidden notification read still works for its owner and
    // keeps it hidden from the list.
    const read = await http(ann)
      .patch(`/api/notifications/${created.notificationId}/read`)
      .expect(200);
    expect(read.body).toEqual({
      id: created.notificationId,
      readAt: expect.any(String),
    });
    expect(await annTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'read',
      type: 'reply',
      notificationId: created.notificationId,
      conversationId: channelId,
      messageId: ownerReply.id,
      rootMessageId: null,
    });
    await notifications(ann).expect(200, []);

    // Removing the message deletes the notification without telling the
    // recipient who can no longer read the channel.
    await remove(owner, channelId, ownerReply.id).expect(200);
    await settle();
    expect(annTab.received('notification:changed')).toHaveLength(2);
    await notifications(ann).expect(200, []);
    await notifications(owner).expect(200, []);
  });

  it('clears the quote link on physical target deletion and removes the reply notification by message id even once more on repeat delete', async () => {
    const groupId = await createGroup([ann.id, bob.id]);
    const ownerTab = await socketOf(owner, second);
    const bobTab = await socketOf(bob);

    const target = await sent(ownerTab, groupId, 'Target');
    const reply = await sent(bobTab, groupId, 'Answer', {
      replyToMessageId: target.id,
    });
    const created = (await ownerTab.waitFor(
      'notification:changed',
    )) as NotificationChangedBody;
    expect(created).toMatchObject({
      kind: 'created',
      type: 'reply',
      conversationId: groupId,
      messageId: reply.id,
      rootMessageId: null,
    });

    await db.delete(messages).where(eq(messages.id, target.id));
    const after = (await history(bob, groupId).expect(200)).body as PageBody;
    expect(after.messages.some((message) => message.id === target.id)).toBe(
      false,
    );
    expect(pageMessage(after, reply.id)).toMatchObject({
      replyToMessageId: null,
      replyTo: null,
    });
    const [stored] = await db
      .select({ replyToMessageId: messages.replyToMessageId })
      .from(messages)
      .where(eq(messages.id, reply.id));
    expect(stored?.replyToMessageId).toBeNull();

    // The quote link is now null, but the reply notification still belongs
    // to the message and is deleted with it.
    await remove(bob, groupId, reply.id).expect(200);
    expect(await ownerTab.waitFor('notification:changed', 2)).toEqual({
      kind: 'removed',
      type: 'reply',
      notificationId: created.notificationId,
      conversationId: groupId,
      messageId: reply.id,
      rootMessageId: null,
    });
    await notifications(owner).expect(200, []);

    await remove(bob, groupId, reply.id).expect(200);
    await settle();
    expect(ownerTab.received('notification:changed')).toHaveLength(2);
  });

  it('rejects deleted, system, foreign and missing targets, accepts integration targets and answers read_only in a read-only DM', async () => {
    const groupId = await createGroup([ann.id, bob.id]);
    const ownerTab = await socketOf(owner, second);
    const annTab = await socketOf(ann);

    const target = await sent(ownerTab, groupId, 'Target');

    expect(
      await send(ownerTab, groupId, {
        text: 'Missing target',
        replyToMessageId: '999999999999',
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });
    expect(
      await send(ownerTab, groupId, {
        text: 'Non-numeric target',
        replyToMessageId: 'abc',
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });
    const groupAfterMissing = (await history(owner, groupId).expect(200))
      .body as PageBody;
    expect(groupAfterMissing.lastChangeSeq).toBe(target.changeSeq);
    expect(groupAfterMissing.messages.map((message) => message.id)).toEqual([
      target.id,
    ]);

    // A system message cannot be quoted.
    const systemGroup = await createGroup([]);
    await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups/${systemGroup}/members`)
      .send({ userId: bob.id })
      .expect(201);
    const systemHistory = (await history(owner, systemGroup).expect(200))
      .body as PageBody;
    const system = systemHistory.messages.find(
      (message) => message.kind === 'system',
    );
    expect(system).toBeDefined();
    expect(
      await send(ownerTab, systemGroup, {
        text: 'Quote system',
        replyToMessageId: system!.id,
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });
    expect(
      ((await history(owner, systemGroup).expect(200)).body as PageBody)
        .lastChangeSeq,
    ).toBe(systemHistory.lastChangeSeq);

    // A soft-deleted message cannot be quoted.
    const deleted = await sent(annTab, groupId, 'Will be deleted');
    await remove(ann, groupId, deleted.id).expect(200);
    const groupAfterDelete = (await history(owner, groupId).expect(200))
      .body as PageBody;
    expect(
      await send(ownerTab, groupId, {
        text: 'Quote deleted',
        replyToMessageId: deleted.id,
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });

    // A message of another conversation cannot be quoted in either direction.
    const dmId = await openDm(ann);
    const dmTarget = await sent(annTab, dmId, 'DM target');
    expect(
      await send(ownerTab, groupId, {
        text: 'Quote DM message in group',
        replyToMessageId: dmTarget.id,
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });
    expect(
      await send(annTab, dmId, {
        text: 'Quote group message in DM',
        replyToMessageId: target.id,
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });
    expect(
      ((await history(owner, groupId).expect(200)).body as PageBody)
        .lastChangeSeq,
    ).toBe(groupAfterDelete.lastChangeSeq);
    expect(
      ((await history(owner, dmId).expect(200)).body as PageBody).lastChangeSeq,
    ).toBe(dmTarget.changeSeq);
    await notifications(owner).expect(200, []);
    await notifications(ann).expect(200, []);

    // An integration message is a valid target and has no author to notify.
    const integration = await addIntegration(groupId, 'PR opened');
    const quotedIntegration = await sent(ownerTab, groupId, 'About the PR', {
      replyToMessageId: integration.id,
    });
    expect(quotedIntegration.replyTo).toEqual({
      id: integration.id,
      userId: null,
      kind: 'integration',
      text: 'PR opened',
      deletedAt: null,
    });
    await notifications(owner).expect(200, []);
    await notifications(ann).expect(200, []);

    // In a read-only DM a reply with a valid target answers read_only.
    await http(owner)
      .delete(`/api/workspaces/${workspaceId}/members/${ann.id}`)
      .expect(204);
    // A bad quote is still invalid_payload before read_only; a valid quote
    // answers read_only.
    expect(
      await send(ownerTab, dmId, {
        text: 'Read-only bad quote',
        replyToMessageId: '999999999999',
      }),
    ).toEqual({ ok: false, error: 'invalid_payload' });
    expect(
      await send(ownerTab, dmId, {
        text: 'Read-only reply',
        replyToMessageId: dmTarget.id,
      }),
    ).toEqual({ ok: false, error: 'read_only' });
    expect(
      (await history(owner, dmId).expect(200)).body.messages.some(
        (message: MessageBody) => message.text === 'Read-only reply',
      ),
    ).toBe(false);
  });
});
