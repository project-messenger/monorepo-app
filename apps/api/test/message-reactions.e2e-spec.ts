import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, asc, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import type { Server } from 'node:http';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import {
  messageReactionEmoji,
  messageReactions,
} from './../src/conversations/conversations.table.js';
import { MessagesService } from './../src/conversations/messages.service.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Message reactions (KAN-151, KAN-170) end to end, on two backend instances
// with the Redis adapter: add/remove, idempotency, access and message-state
// checks, shared reaction userIds, history, sync, identical realtime events,
// edit preserving reactions and soft delete clearing them. Needs PostgreSQL
// with migrations and Redis (`pnpm infra:up`, `pnpm --filter api db:migrate`).

type ReactionEmoji = (typeof messageReactionEmoji.enumValues)[number];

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

interface ReactionBody {
  emoji: ReactionEmoji;
  userIds: string[];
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
  reactions: ReactionBody[];
  savedFrom: { conversationId: string; messageId: string } | null;
  editedAt: string | null;
  deletedAt: string | null;
  parentId: string | null;
  createdAt: string;
}

describe('Message reactions (e2e, PostgreSQL, Redis)', () => {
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
      .send({ name: 'Reactions team' })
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
        email: `reactions-${randomUUID()}@example.test`,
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

  async function createPrivateChannel(): Promise<{
    projectId: string;
    channelId: string;
  }> {
    nextProjectKey += 1;
    const project = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: `R${nextProjectKey}`,
        name: `Reactions ${nextProjectKey}`,
        members: [
          { userId: ann.id, role: 'developer' },
          { userId: bob.id, role: 'developer' },
        ],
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

  function addReaction(
    user: TestUser,
    conversationId: string,
    messageId: string,
    emoji: unknown,
  ) {
    return http(user)
      .put(
        `/api/conversations/${conversationId}/messages/${messageId}/reactions`,
      )
      .send({ emoji });
  }

  function removeReaction(
    user: TestUser,
    conversationId: string,
    messageId: string,
    emoji: unknown,
  ) {
    return http(user)
      .delete(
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

  function history(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/messages`);
  }

  function settle(ms = 200) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  describe('add, remove, aggregation and realtime', () => {
    it('returns the same reaction userIds to every viewer in HTTP, history, sync and events', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann, second);
      const annOtherTab = await socketOf(ann);
      const bobTab = await socketOf(bob);
      const strangerTab = await socketOf(stranger);
      const original = await sent(annTab, dmId, 'Hello');
      expect(await annOtherTab.waitFor('message:new')).toEqual(original);
      expect(await bobTab.waitFor('message:new')).toEqual(original);
      expect(original.reactions).toEqual([]);

      let events = 0;
      async function expectUpdated(view: MessageBody) {
        events += 1;
        expect(await annTab.waitFor('message:updated', events)).toEqual(view);
        expect(await annOtherTab.waitFor('message:updated', events)).toEqual(
          view,
        );
        expect(await bobTab.waitFor('message:updated', events)).toEqual(view);
      }

      const annLikes = (
        await addReaction(ann, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(annLikes).toMatchObject({
        id: original.id,
        conversationId: dmId,
        seq: original.seq,
        text: 'Hello',
        editedAt: null,
        reactions: [{ emoji: '👍', userIds: [ann.id] }],
      });
      expect(BigInt(annLikes.changeSeq)).toBeGreaterThan(
        BigInt(original.changeSeq),
      );
      await expectUpdated(annLikes);

      // Repeating an existing reaction is idempotent: same changeSeq, current
      // state returned and emitted again.
      const repeatedAdd = (
        await addReaction(ann, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(repeatedAdd).toEqual(annLikes);
      await expectUpdated(annLikes);

      const bobLikes = (
        await addReaction(bob, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(bobLikes.reactions).toEqual([
        { emoji: '👍', userIds: [ann.id, bob.id] },
      ]);
      expect(BigInt(bobLikes.changeSeq)).toBeGreaterThan(
        BigInt(annLikes.changeSeq),
      );
      await expectUpdated(bobLikes);

      // Palette order: 👍 comes before ❤️.
      const bobLoves = (
        await addReaction(bob, dmId, original.id, '❤️').expect(200)
      ).body as MessageBody;
      expect(bobLoves.reactions).toEqual([
        { emoji: '👍', userIds: [ann.id, bob.id] },
        { emoji: '❤️', userIds: [bob.id] },
      ]);
      await expectUpdated(bobLoves);

      const annHistory = (await history(ann, dmId).expect(200)).body as {
        messages: MessageBody[];
        lastChangeSeq: string;
      };
      expect(annHistory.messages).toEqual([bobLoves]);
      const bobHistory = (await history(bob, dmId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(bobHistory.messages).toEqual([bobLoves]);

      // A reconnected client catches up reactions through message:sync and
      // gets the same userIds as everyone else.
      const reconnected = await socketOf(ann, second);
      expect(
        await reconnected.emitWithAck('message:sync', {
          conversationId: dmId,
          afterChangeSeq: original.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [bobLoves],
        hasMore: false,
        lastChangeSeq: bobLoves.changeSeq,
      });

      const bobRemovesLike = (
        await removeReaction(bob, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(bobRemovesLike.reactions).toEqual([
        { emoji: '👍', userIds: [ann.id] },
        { emoji: '❤️', userIds: [bob.id] },
      ]);
      expect(BigInt(bobRemovesLike.changeSeq)).toBeGreaterThan(
        BigInt(bobLoves.changeSeq),
      );
      await expectUpdated(bobRemovesLike);

      // Bob has no 👍 now, but Ann still does: a repeated remove by Bob is a
      // no-op and never deletes Ann's reaction.
      const repeatedRemove = (
        await removeReaction(bob, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(repeatedRemove).toEqual(bobRemovesLike);
      await expectUpdated(bobRemovesLike);
      expect(
        await db
          .select({
            userId: messageReactions.userId,
            emoji: messageReactions.emoji,
          })
          .from(messageReactions)
          .where(
            and(
              eq(messageReactions.messageId, original.id),
              eq(messageReactions.emoji, '👍'),
            ),
          ),
      ).toEqual([{ userId: ann.id, emoji: '👍' }]);

      const annRemovesLike = (
        await removeReaction(ann, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(annRemovesLike.reactions).toEqual([
        { emoji: '❤️', userIds: [bob.id] },
      ]);
      await expectUpdated(annRemovesLike);

      const bobRemovesLove = (
        await removeReaction(bob, dmId, original.id, '❤️').expect(200)
      ).body as MessageBody;
      expect(bobRemovesLove.reactions).toEqual([]);
      expect(BigInt(bobRemovesLove.changeSeq)).toBeGreaterThan(
        BigInt(annRemovesLike.changeSeq),
      );
      await expectUpdated(bobRemovesLove);

      const lastRemove = (
        await removeReaction(bob, dmId, original.id, '❤️').expect(200)
      ).body as MessageBody;
      expect(lastRemove).toEqual(bobRemovesLove);
      await expectUpdated(bobRemovesLove);

      await settle();
      expect(strangerTab.received('message:updated')).toEqual([]);
      expect(
        await db
          .select()
          .from(messageReactions)
          .where(eq(messageReactions.messageId, original.id)),
      ).toEqual([]);
    });

    it('orders userIds by reaction creation time, then user id on equal timestamps', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, dmId, 'Ordering');
      await addReaction(bob, dmId, message.id, '👍').expect(200);
      await addReaction(ann, dmId, message.id, '👍').expect(200);
      const reactionOf = (userId: string) =>
        and(
          eq(messageReactions.messageId, message.id),
          eq(messageReactions.userId, userId),
        );

      // Bob reacted earlier even when his id sorts after Ann's: created_at wins.
      await db
        .update(messageReactions)
        .set({ createdAt: new Date('2026-12-01T11:00:00Z') })
        .where(reactionOf(bob.id));
      await db
        .update(messageReactions)
        .set({ createdAt: new Date('2026-12-01T12:00:00Z') })
        .where(reactionOf(ann.id));

      const byCreation = [bob.id, ann.id];
      const annHistory = (await history(ann, dmId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(annHistory.messages[0].reactions).toEqual([
        { emoji: '👍', userIds: byCreation },
      ]);
      expect(
        await annTab.emitWithAck('message:sync', {
          conversationId: dmId,
          afterChangeSeq: message.changeSeq,
        }),
      ).toMatchObject({
        ok: true,
        messages: [
          {
            id: message.id,
            reactions: [{ emoji: '👍', userIds: byCreation }],
          },
        ],
      });
      const bobHistory = (await history(bob, dmId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(bobHistory.messages[0].reactions).toEqual([
        { emoji: '👍', userIds: byCreation },
      ]);

      await db
        .update(messageReactions)
        .set({ createdAt: new Date('2026-12-01T12:00:00Z') })
        .where(eq(messageReactions.messageId, message.id));
      const byUserId = [ann.id, bob.id].sort();
      const equalTimestamps = (await history(ann, dmId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(equalTimestamps.messages[0].reactions).toEqual([
        { emoji: '👍', userIds: byUserId },
      ]);
    });
  });

  describe('retry message:send', () => {
    it('broadcasts message:new identically when the saved message already has reactions', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const annOtherTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob, second);
      const payload = {
        conversationId: dmId,
        clientId: randomUUID(),
        text: 'Retry me',
      };

      const first = (await annTab.emitWithAck('message:send', payload)) as {
        ok: boolean;
        message: MessageBody;
      };
      if (!first.ok) throw new Error('Expected ok send');
      expect(await annOtherTab.waitFor('message:new')).toEqual(first.message);
      expect(await bobTab.waitFor('message:new')).toEqual(first.message);

      const liked = (
        await addReaction(bob, dmId, first.message.id, '👍').expect(200)
      ).body as MessageBody;
      expect(liked.reactions).toEqual([{ emoji: '👍', userIds: [bob.id] }]);

      const retry = (await annTab.emitWithAck('message:send', payload)) as {
        ok: boolean;
        message: MessageBody;
      };
      if (!retry.ok) throw new Error('Expected ok retry');
      expect(retry.message).toEqual({
        ...first.message,
        changeSeq: liked.changeSeq,
        reactions: [{ emoji: '👍', userIds: [bob.id] }],
      });
      expect(await bobTab.waitFor('message:new', 2)).toEqual(retry.message);
      expect(await annOtherTab.waitFor('message:new', 2)).toEqual(
        retry.message,
      );
      await settle();
      expect(annTab.received('message:new')).toEqual([]);
      expect(bobTab.received('message:new')).toHaveLength(2);
      expect(annOtherTab.received('message:new')).toHaveLength(2);
    });
  });

  describe('validation and access', () => {
    it('refuses invalid emoji, non-members, closed-channel non-members, foreign conversations and wrong message kinds', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const message = await sent(annTab, dmId, 'Hello');

      for (const emoji of ['🔥', '👍🏽', 'like', '', 1]) {
        const response = await addReaction(ann, dmId, message.id, emoji).expect(
          400,
        );
        expect(response.body).toMatchObject({
          errorCode: 'validation_failed',
          errors: [{ path: 'emoji' }],
        });
        await removeReaction(ann, dmId, message.id, emoji).expect(400);
      }

      await addReaction(stranger, dmId, message.id, '👍').expect(404);
      await removeReaction(stranger, dmId, message.id, '👍').expect(404);
      await addReaction(ann, MISSING_CONVERSATION_ID, message.id, '👍').expect(
        404,
      );
      await addReaction(ann, dmId, MISSING_MESSAGE_ID, '👍').expect(404);
      const foreignDm = await openDm(ann, owner);
      await addReaction(ann, foreignDm, message.id, '👍').expect(404);
      await removeReaction(ann, foreignDm, message.id, '👍').expect(404);

      // A project member who is not in the closed channel gets 404; a member
      // can react only while they keep access.
      const { projectId, channelId } = await createPrivateChannel();
      const channelsPath = `/api/workspaces/${workspaceId}/projects/${projectId}/channels`;
      const ownerTab = await socketOf(owner);
      const secret = await sent(ownerTab, channelId, 'Secret');
      const annLikes = (
        await addReaction(ann, channelId, secret.id, '👍').expect(200)
      ).body as MessageBody;
      expect(annLikes.reactions).toEqual([{ emoji: '👍', userIds: [ann.id] }]);
      await addReaction(bob, channelId, secret.id, '👍').expect(404);
      await removeReaction(bob, channelId, secret.id, '👍').expect(404);
      await history(bob, channelId).expect(404);

      await http(owner)
        .delete(`${channelsPath}/${channelId}/members/${ann.id}`)
        .expect(204);
      await addReaction(ann, channelId, secret.id, '❤️').expect(404);
      await removeReaction(ann, channelId, secret.id, '👍').expect(404);
      await http(owner)
        .post(`${channelsPath}/${channelId}/members`)
        .send({ userId: ann.id })
        .expect(201);
      const annRemoves = (
        await removeReaction(ann, channelId, secret.id, '👍').expect(200)
      ).body as MessageBody;
      expect(annRemoves.reactions).toEqual([]);

      // System messages cannot get reactions.
      const groupId = await createGroup([ann.id]);
      await http(owner)
        .post(`/api/workspaces/${workspaceId}/groups/${groupId}/members`)
        .send({ userId: bob.id })
        .expect(201);
      const groupMessages = (
        (await history(ann, groupId).expect(200)).body as {
          messages: MessageBody[];
        }
      ).messages;
      const system = groupMessages.find((item) => item.kind === 'system');
      expect(system).toBeDefined();
      expect(
        (await addReaction(ann, groupId, system!.id, '👍').expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_reactable' });
      expect(
        (await removeReaction(ann, groupId, system!.id, '👍').expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_reactable' });

      // Integration messages cannot get reactions either.
      const { message: integration } = await db.transaction((tx) =>
        first.app
          .get(MessagesService)
          .addIntegrationMessage(tx, dmId, 'PR opened'),
      );
      expect(
        (await addReaction(ann, dmId, integration.id, '👍').expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_reactable' });
      expect(
        (await removeReaction(ann, dmId, integration.id, '👍').expect(409))
          .body,
      ).toMatchObject({ errorCode: 'message_not_reactable' });

      // Deleted messages cannot get reactions: soft delete clears them and
      // later add/remove answers 409.
      const deleted = (await remove(ann, dmId, message.id).expect(200))
        .body as MessageBody;
      expect(
        (await addReaction(ann, dmId, message.id, '👍').expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_reactable' });
      expect(
        (await removeReaction(ann, dmId, message.id, '👍').expect(409)).body,
      ).toMatchObject({ errorCode: 'message_not_reactable' });

      const dmHistory = (await history(ann, dmId).expect(200)).body as {
        messages: MessageBody[];
        lastChangeSeq: string;
      };
      expect(dmHistory.messages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: message.id,
            deletedAt: expect.any(String),
            reactions: [],
          }),
          expect.objectContaining({ id: integration.id, reactions: [] }),
        ]),
      );
      // Refused reactions did not take a conversation counter number.
      expect(dmHistory.lastChangeSeq).toBe(deleted.changeSeq);
    });

    it('allows reactions in a read-only DM while still refusing new messages there', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const original = await sent(annTab, dmId, 'Before');
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${bob.id}`)
        .expect(204);

      expect(await send(annTab, dmId, 'Blocked')).toEqual({
        ok: false,
        error: 'read_only',
      });
      const liked = (
        await addReaction(ann, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(liked.reactions).toEqual([{ emoji: '👍', userIds: [ann.id] }]);
      const removed = (
        await removeReaction(ann, dmId, original.id, '👍').expect(200)
      ).body as MessageBody;
      expect(removed.reactions).toEqual([]);
      await addReaction(bob, dmId, original.id, '👍').expect(404);
      await removeReaction(bob, dmId, original.id, '👍').expect(404);
    });
  });

  describe('concurrency', () => {
    it('serializes concurrent reactions and an edit without gaps or duplicates', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const bobTab = await socketOf(bob, second);
      const original = await sent(annTab, dmId, 'Start');
      expect(await bobTab.waitFor('message:new')).toEqual(original);

      const responses = await Promise.all([
        addReaction(ann, dmId, original.id, '👍').expect(200),
        addReaction(bob, dmId, original.id, '👍').expect(200),
        addReaction(ann, dmId, original.id, '❤️').expect(200),
        edit(ann, dmId, original.id, 'Edited').expect(200),
      ]);
      const bodies = responses.map((response) => response.body as MessageBody);
      const ordered = bodies
        .map((body) => BigInt(body.changeSeq))
        .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
      expect(ordered).toEqual(
        [1n, 2n, 3n, 4n].map((offset) => BigInt(original.changeSeq) + offset),
      );

      const page = (await history(bob, dmId).expect(200)).body as {
        messages: MessageBody[];
        hasMore: boolean;
        lastChangeSeq: string;
      };
      const latest = bodies.reduce((left, right) =>
        BigInt(left.changeSeq) > BigInt(right.changeSeq) ? left : right,
      );
      expect(page).toMatchObject({
        hasMore: false,
        lastChangeSeq: latest.changeSeq,
      });
      expect(page.messages).toHaveLength(1);
      const reactionRows = await db
        .select({
          userId: messageReactions.userId,
          emoji: messageReactions.emoji,
        })
        .from(messageReactions)
        .where(eq(messageReactions.messageId, original.id))
        .orderBy(asc(messageReactions.createdAt), asc(messageReactions.userId));
      expect(reactionRows).toHaveLength(3);
      const expectedLikeUserIds = reactionRows
        .filter((row) => row.emoji === '👍')
        .map((row) => row.userId);
      expect(page.messages[0]).toMatchObject({
        id: original.id,
        seq: original.seq,
        text: 'Edited',
        reactions: [
          { emoji: '👍', userIds: expectedLikeUserIds },
          { emoji: '❤️', userIds: [ann.id] },
        ],
      });

      const events: MessageBody[] = [];
      for (let index = 1; index <= 4; index += 1) {
        events.push(
          (await bobTab.waitFor('message:updated', index)) as MessageBody,
        );
      }
      await settle();
      expect(bobTab.received('message:updated')).toHaveLength(4);
      expect(new Set(events.map((event) => event.changeSeq))).toEqual(
        new Set(bodies.map((body) => body.changeSeq)),
      );
      expect(
        events.find((event) => event.changeSeq === latest.changeSeq),
      ).toEqual(page.messages[0]);
    });

    it('serializes a reaction racing with soft delete', async () => {
      const dmId = await openDm(ann, bob);
      const annTab = await socketOf(ann);
      const original = await sent(annTab, dmId, 'Race');

      const [reaction, deleted] = await Promise.all([
        addReaction(ann, dmId, original.id, '👍'),
        remove(ann, dmId, original.id).expect(200),
      ]);
      expect([200, 409]).toContain(reaction.status);
      expect((await history(ann, dmId).expect(200)).body).toMatchObject({
        messages: [deleted.body],
        hasMore: false,
        lastChangeSeq: deleted.body.changeSeq,
      });
      expect(deleted.body).toMatchObject({
        id: original.id,
        deletedAt: expect.any(String),
        reactions: [],
      });
      if (reaction.status === 200) {
        expect(BigInt(reaction.body.changeSeq)).toBe(
          BigInt(original.changeSeq) + 1n,
        );
        expect(BigInt(deleted.body.changeSeq)).toBe(
          BigInt(original.changeSeq) + 2n,
        );
      } else {
        expect(reaction.body).toMatchObject({
          errorCode: 'message_not_reactable',
        });
        expect(BigInt(deleted.body.changeSeq)).toBe(
          BigInt(original.changeSeq) + 1n,
        );
      }
      expect(
        await db
          .select()
          .from(messageReactions)
          .where(eq(messageReactions.messageId, original.id)),
      ).toEqual([]);
    });
  });

  describe('edit and delete', () => {
    it('preserves reaction userIds on edit with identical events and clears them on soft delete', async () => {
      const dmId = await openDm(ann, bob);
      const senderTab = await socketOf(ann);
      const message = await sent(senderTab, dmId, 'Original');
      await addReaction(ann, dmId, message.id, '❤️').expect(200);
      await addReaction(bob, dmId, message.id, '👍').expect(200);
      // Wait for both reaction broadcasts before connecting new tabs, so
      // they cannot receive a reaction event just before the edit.
      await senderTab.waitFor('message:updated', 2);

      // Sockets connected after the reactions see only the edit and delete
      // events; both get the same message.
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob);
      const edited = (await edit(ann, dmId, message.id, 'Edited').expect(200))
        .body as MessageBody;
      expect(edited).toMatchObject({
        id: message.id,
        seq: message.seq,
        text: 'Edited',
        editedAt: expect.any(String),
        deletedAt: null,
        reactions: [
          { emoji: '👍', userIds: [bob.id] },
          { emoji: '❤️', userIds: [ann.id] },
        ],
      });
      expect(BigInt(edited.changeSeq)).toBeGreaterThan(
        BigInt(message.changeSeq),
      );
      expect(await annTab.waitFor('message:updated')).toEqual(edited);
      expect(await bobTab.waitFor('message:updated')).toEqual(edited);

      const bobHistory = (await history(bob, dmId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(bobHistory.messages).toEqual([edited]);
      expect(
        await bobTab.emitWithAck('message:sync', {
          conversationId: dmId,
          afterChangeSeq: message.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [edited],
        hasMore: false,
        lastChangeSeq: edited.changeSeq,
      });

      const deleted = (await remove(ann, dmId, message.id).expect(200))
        .body as MessageBody;
      expect(deleted).toMatchObject({
        id: message.id,
        seq: message.seq,
        text: '',
        deletedAt: expect.any(String),
        reactions: [],
      });
      expect(BigInt(deleted.changeSeq)).toBeGreaterThan(
        BigInt(edited.changeSeq),
      );
      expect(await annTab.waitFor('message:updated', 2)).toEqual(deleted);
      expect(await bobTab.waitFor('message:updated', 2)).toEqual(deleted);
      expect(
        await db
          .select()
          .from(messageReactions)
          .where(eq(messageReactions.messageId, message.id)),
      ).toEqual([]);
      const tombstoneHistory = (await history(bob, dmId).expect(200)).body as {
        messages: MessageBody[];
      };
      expect(tombstoneHistory.messages).toEqual([deleted]);
      expect(
        await bobTab.emitWithAck('message:sync', {
          conversationId: dmId,
          afterChangeSeq: edited.changeSeq,
        }),
      ).toEqual({
        ok: true,
        messages: [deleted],
        hasMore: false,
        lastChangeSeq: deleted.changeSeq,
      });
    });
  });
});
