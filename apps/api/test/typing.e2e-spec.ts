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
import {
  conversations,
  messages,
} from './../src/conversations/conversations.table.js';
import { MessagesService } from './../src/conversations/messages.service.js';
import type { Database } from './../src/database/database.js';
import { RealtimeRooms } from './../src/realtime/realtime-rooms.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Ephemeral typing indicator end to end (KAN-142): fire-and-forget WebSocket
// events, on two backend instances with the Redis adapter, as in production.
// Needs PostgreSQL with migrations and Redis (`pnpm infra:up`,
// `pnpm --filter api db:migrate`).

/** An id no conversation has. */
const MISSING_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
/** A valid message id no message has. */
const MISSING_MESSAGE_ID = '999999999999999999';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  cookie: string;
}

interface DirectMessageBody {
  id: string;
}

interface GroupBody {
  id: string;
}

interface TypingChanged {
  conversationId: string;
  userId: string;
  isTyping: boolean;
  parentId: string | null;
}

describe('Typing indicator (e2e, PostgreSQL, Redis)', () => {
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
  let workspaceId: string;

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
    [owner, ann, bob] = await Promise.all(
      ['Olga Owner', 'Ann', 'Bob'].map(createUser),
    );
    const response = await http(owner)
      .post('/api/workspaces')
      .send({ name: 'Dev team' })
      .expect(201);
    workspaceId = response.body.id;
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
    if (workspaceIds.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
    }
    await db.delete(users).where(inArray(users.id, userIds));
    await Promise.all([first.app.close(), second.app.close()]);
  });

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `typing-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await first.app.get(SessionService).create(user.id);
    return { id: user.id, cookie: issued.cookie.split(';')[0] };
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
    // Every event waits for the room joins; an ack of message:sync means the
    // socket is ready to receive broadcasts.
    await result.socket.emitWithAck('message:sync', {
      conversationId: randomUUID(),
      afterChangeSeq: null,
    });
    return result.socket;
  }

  async function openDm(user: TestUser, other: TestUser) {
    const response = await http(user)
      .post(`/api/workspaces/${workspaceId}/direct-messages`)
      .send({ userId: other.id })
      .expect(200);
    return response.body as DirectMessageBody;
  }

  async function createGroup(
    user: TestUser,
    participantIds: string[],
    instanceWorkspaceId = workspaceId,
  ): Promise<GroupBody> {
    const response = await http(user)
      .post(`/api/workspaces/${instanceWorkspaceId}/groups`)
      .send({ participantIds })
      .expect(201);
    return response.body as GroupBody;
  }

  /** `typing:set` is fire-and-forget: no ack is requested or awaited. */
  function emitTyping(
    socket: TestSocket,
    conversationId: string,
    isTyping: boolean,
    parentId?: string | null,
  ) {
    socket.emit(
      'typing:set',
      parentId === undefined
        ? { conversationId, isTyping }
        : { conversationId, isTyping, parentId },
    );
  }

  function send(
    socket: TestSocket,
    conversationId: string,
    text: string,
    parentId?: string,
  ) {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: randomUUID(),
      text,
      ...(parentId === undefined ? {} : { parentId }),
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text: string,
    parentId?: string,
  ): Promise<{ id: string; seq: string; parentId: string | null }> {
    const ack = (await send(socket, conversationId, text, parentId)) as {
      ok: boolean;
      message: { id: string; seq: string; parentId: string | null };
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  function receivedTyping(socket: TestSocket): TypingChanged[] {
    return socket.received('typing:changed') as TypingChanged[];
  }

  /**
   * Waits for a matching `typing:changed` on a socket. Unlike `waitFor`, it
   * finds the event by its fields, so an unexpected earlier event is still
   * caught by the exact-list assertions afterwards.
   */
  async function waitForTyping(
    socket: TestSocket,
    predicate: (event: TypingChanged) => boolean,
    ms = 2000,
  ): Promise<TypingChanged> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const found = receivedTyping(socket).find(predicate);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`No matching typing:changed in ${ms} ms`);
  }

  /**
   * Bounded wait for an erroneous remote broadcast to arrive after a sentinel
   * proved that the rejected event was handled.
   */
  function settle(ms = 200) {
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

  async function waitForSocketToLeave(
    instance: Instance,
    socket: TestSocket,
    room: string,
  ): Promise<void> {
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      if (socketRooms(instance, socket)?.has(room) === false) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`Socket ${socket.id} did not leave ${room} in 2 s`);
  }

  it('broadcasts typing:changed to the other participant and other tabs, not the sender socket, without writing to the database', async () => {
    const dm = await openDm(ann, bob);
    const annTab = await socketOf(ann, first);
    const annOtherTab = await socketOf(ann, second);
    const bobTab = await socketOf(bob, second);
    const ownerTab = await socketOf(owner, first);

    emitTyping(annTab, dm.id, true);
    const started: TypingChanged = {
      conversationId: dm.id,
      userId: ann.id,
      isTyping: true,
      parentId: null,
    };
    expect(
      await waitForTyping(bobTab, (event) => event.conversationId === dm.id),
    ).toEqual(started);
    expect(
      await waitForTyping(
        annOtherTab,
        (event) => event.conversationId === dm.id,
      ),
    ).toEqual(started);

    emitTyping(annTab, dm.id, false);
    const stopped: TypingChanged = { ...started, isTyping: false };
    expect(
      await waitForTyping(
        bobTab,
        (event) => event.conversationId === dm.id && !event.isTyping,
      ),
    ).toEqual(stopped);
    expect(
      await waitForTyping(
        annOtherTab,
        (event) => event.conversationId === dm.id && !event.isTyping,
      ),
    ).toEqual(stopped);

    await settle();
    expect(receivedTyping(bobTab)).toEqual([started, stopped]);
    expect(receivedTyping(annOtherTab)).toEqual([started, stopped]);
    expect(receivedTyping(annTab)).toEqual([]);
    expect(receivedTyping(ownerTab)).toEqual([]);
    expect(annTab.received('exception')).toEqual([]);

    // Ephemeral: no message, no counter change, no message:sync records.
    const [conversation] = await db
      .select({ lastSeq: conversations.lastSeq })
      .from(conversations)
      .where(eq(conversations.id, dm.id));
    expect(conversation?.lastSeq).toBe('0');
    const rows = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.conversationId, dm.id));
    expect(rows).toEqual([]);
    expect(
      await bobTab.emitWithAck('message:sync', {
        conversationId: dm.id,
        afterChangeSeq: null,
      }),
    ).toEqual({
      ok: true,
      messages: [],
      hasMore: false,
      lastChangeSeq: '0',
    });
  });

  it('ignores a bad payload without a response or broadcast', async () => {
    const dm = await openDm(ann, bob);
    const annTab = await socketOf(ann);
    const bobTab = await socketOf(bob, second);

    for (const payload of [
      { conversationId: dm.id, isTyping: 'yes' },
      { conversationId: dm.id },
      { conversationId: 'not-a-uuid', isTyping: true },
      { conversationId: dm.id, isTyping: true, parentId: 'not-a-message-id' },
      'not an object',
    ]) {
      annTab.emit('typing:set', payload);
    }
    // Same socket and event kind: processed after the bad payloads and gives
    // the recipient a positive signal that the whole sequence was handled.
    emitTyping(annTab, dm.id, false);
    const sentinel: TypingChanged = {
      conversationId: dm.id,
      userId: ann.id,
      isTyping: false,
      parentId: null,
    };

    expect(
      await waitForTyping(bobTab, (event) => event.conversationId === dm.id),
    ).toEqual(sentinel);
    expect(receivedTyping(bobTab)).toEqual([sentinel]);
    expect(receivedTyping(annTab)).toEqual([]);
    expect(annTab.received('exception')).toEqual([]);
  });

  it('ignores typing:set without access and broadcasts nothing', async () => {
    const dm = await openDm(ann, bob);
    // Owner is not a participant of Ann’s DM with Bob, Ann is not a
    // participant of Owner’s DM with Bob.
    const ownerBobDm = await openDm(owner, bob);
    const control = await createGroup(owner, [ann.id]);
    const ownerTab = await socketOf(owner, first);
    const annTab = await socketOf(ann, second);
    const bobTab = await socketOf(bob, second);

    emitTyping(ownerTab, dm.id, true);
    emitTyping(ownerTab, control.id, true);
    const ownerSentinel: TypingChanged = {
      conversationId: control.id,
      userId: owner.id,
      isTyping: true,
      parentId: null,
    };
    expect(
      await waitForTyping(
        annTab,
        (event) => event.conversationId === control.id,
      ),
    ).toEqual(ownerSentinel);

    emitTyping(annTab, ownerBobDm.id, true);
    emitTyping(annTab, MISSING_ID, true);
    emitTyping(annTab, dm.id, false);
    const annSentinel: TypingChanged = {
      conversationId: dm.id,
      userId: ann.id,
      isTyping: false,
      parentId: null,
    };
    expect(
      await waitForTyping(bobTab, (event) => event.conversationId === dm.id),
    ).toEqual(annSentinel);

    await settle();
    expect(receivedTyping(annTab)).toEqual([ownerSentinel]);
    expect(receivedTyping(bobTab)).toEqual([annSentinel]);
    expect(receivedTyping(ownerTab)).toEqual([]);
    expect(annTab.received('exception')).toEqual([]);
    expect(ownerTab.received('exception')).toEqual([]);
  });

  it('ignores typing after removal from the workspace: removed member and read-only DM', async () => {
    const dm = await openDm(ann, bob);
    const control = await createGroup(owner, [ann.id]);
    const annTab = await socketOf(ann, first);
    const annOtherTab = await socketOf(ann, second);
    const ownerTab = await socketOf(owner, first);
    const bobTab = await socketOf(bob, second);

    await http(owner)
      .delete(`/api/workspaces/${workspaceId}/members/${bob.id}`)
      .expect(204);
    await waitForSocketToLeave(second, bobTab, `chat:${dm.id}`);

    // Bob still has a conversation in another workspace: his own second tab
    // there proves the rejected typing in this workspace was handled.
    const otherWorkspace = await http(bob)
      .post('/api/workspaces')
      .send({ name: 'Other team' })
      .expect(201);
    const otherWorkspaceId = otherWorkspace.body.id as string;
    workspaceIds.push(otherWorkspaceId);
    const bobControl = await createGroup(bob, [], otherWorkspaceId);
    const bobOtherTab = await socketOf(bob, second);

    emitTyping(bobTab, dm.id, true);
    emitTyping(bobTab, bobControl.id, true);
    const bobSentinel: TypingChanged = {
      conversationId: bobControl.id,
      userId: bob.id,
      isTyping: true,
      parentId: null,
    };
    expect(
      await waitForTyping(
        bobOtherTab,
        (event) => event.conversationId === bobControl.id,
      ),
    ).toEqual(bobSentinel);

    // Ann is still in the workspace, but the DM is read-only without Bob.
    emitTyping(annTab, dm.id, false);
    emitTyping(annTab, control.id, true);
    const annSentinel: TypingChanged = {
      conversationId: control.id,
      userId: ann.id,
      isTyping: true,
      parentId: null,
    };
    expect(
      await waitForTyping(
        ownerTab,
        (event) => event.conversationId === control.id,
      ),
    ).toEqual(annSentinel);
    expect(
      await waitForTyping(
        annOtherTab,
        (event) => event.conversationId === control.id,
      ),
    ).toEqual(annSentinel);

    await settle();
    expect(receivedTyping(bobOtherTab)).toEqual([bobSentinel]);
    expect(receivedTyping(annTab)).toEqual([]);
    expect(receivedTyping(annOtherTab)).toEqual([annSentinel]);
    expect(receivedTyping(ownerTab)).toEqual([annSentinel]);
    expect(receivedTyping(bobTab)).toEqual([]);
    expect(annTab.received('exception')).toEqual([]);
    expect(bobTab.received('exception')).toEqual([]);
  });

  it('stops delivering typing to a member removed from a group and ignores their typing', async () => {
    const group = await createGroup(owner, [ann.id, bob.id]);
    const control = await createGroup(owner, [ann.id, bob.id]);
    const ownerTab = await socketOf(owner);
    const annTab = await socketOf(ann, second);
    const bobTab = await socketOf(bob, second);

    emitTyping(annTab, group.id, true);
    const started: TypingChanged = {
      conversationId: group.id,
      userId: ann.id,
      isTyping: true,
      parentId: null,
    };
    expect(
      await waitForTyping(bobTab, (event) => event.conversationId === group.id),
    ).toEqual(started);
    expect(
      await waitForTyping(
        ownerTab,
        (event) => event.conversationId === group.id,
      ),
    ).toEqual(started);

    await http(owner)
      .delete(
        `/api/workspaces/${workspaceId}/groups/${group.id}/members/${bob.id}`,
      )
      .expect(204);
    await waitForSocketToLeave(second, bobTab, `chat:${group.id}`);

    emitTyping(bobTab, group.id, false);
    emitTyping(bobTab, control.id, false);
    const bobSentinel: TypingChanged = {
      conversationId: control.id,
      userId: bob.id,
      isTyping: false,
      parentId: null,
    };
    expect(
      await waitForTyping(
        annTab,
        (event) => event.conversationId === control.id,
      ),
    ).toEqual(bobSentinel);
    expect(
      await waitForTyping(
        ownerTab,
        (event) => event.conversationId === control.id,
      ),
    ).toEqual(bobSentinel);
    await settle();
    expect(receivedTyping(annTab)).toEqual([bobSentinel]);
    expect(receivedTyping(ownerTab)).toEqual([started, bobSentinel]);

    emitTyping(annTab, group.id, false);
    const stopped: TypingChanged = { ...started, isTyping: false };
    expect(
      await waitForTyping(
        ownerTab,
        (event) => event.conversationId === group.id && !event.isTyping,
      ),
    ).toEqual(stopped);
    await settle();
    expect(receivedTyping(ownerTab)).toEqual([started, bobSentinel, stopped]);
    expect(receivedTyping(annTab)).toEqual([bobSentinel]);
    expect(receivedTyping(bobTab)).toEqual([started]);
    expect(annTab.received('exception')).toEqual([]);
    expect(bobTab.received('exception')).toEqual([]);
  });

  it('broadcasts typing in a thread with the root id and for an integration message', async () => {
    const dm = await openDm(ann, bob);
    // A group with a system message (bob joined after creation).
    const group = await createGroup(owner, [ann.id]);
    await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups/${group.id}/members`)
      .send({ userId: bob.id })
      .expect(201);
    const messagesService = first.app.get(MessagesService);
    const { message: integrationRoot } = await db.transaction((tx) =>
      messagesService.addIntegrationMessage(tx, group.id, 'PR открыт.'),
    );
    const annTab = await socketOf(ann, first);
    const annOtherTab = await socketOf(ann, second);
    const bobTab = await socketOf(bob, second);
    const ownerTab = await socketOf(owner, first);

    const root = await sent(annTab, dm.id, 'Root');
    const [dmBefore] = await db
      .select({ lastSeq: conversations.lastSeq })
      .from(conversations)
      .where(eq(conversations.id, dm.id));
    const dmRowsBefore = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.conversationId, dm.id));

    // Typing in a thread carries the root id, not null like the main feed.
    emitTyping(annTab, dm.id, true, root.id);
    const threadStarted: TypingChanged = {
      conversationId: dm.id,
      userId: ann.id,
      isTyping: true,
      parentId: root.id,
    };
    for (const tab of [bobTab, annOtherTab]) {
      expect(
        await waitForTyping(
          tab,
          (event) => event.parentId === root.id && event.isTyping,
        ),
      ).toEqual(threadStarted);
    }

    emitTyping(annTab, dm.id, true);
    const feedStarted: TypingChanged = {
      conversationId: dm.id,
      userId: ann.id,
      isTyping: true,
      parentId: null,
    };
    for (const tab of [bobTab, annOtherTab]) {
      expect(
        await waitForTyping(
          tab,
          (event) => event.parentId === null && event.isTyping,
        ),
      ).toEqual(feedStarted);
    }

    // A live integration message is a valid root.
    emitTyping(ownerTab, group.id, true, integrationRoot.id);
    const integrationStarted: TypingChanged = {
      conversationId: group.id,
      userId: owner.id,
      isTyping: true,
      parentId: integrationRoot.id,
    };
    for (const tab of [annTab, annOtherTab, bobTab]) {
      expect(
        await waitForTyping(tab, (event) => event.conversationId === group.id),
      ).toEqual(integrationStarted);
    }

    await settle();
    expect(receivedTyping(bobTab)).toEqual([
      threadStarted,
      feedStarted,
      integrationStarted,
    ]);
    expect(receivedTyping(annOtherTab)).toEqual([
      threadStarted,
      feedStarted,
      integrationStarted,
    ]);
    expect(receivedTyping(annTab)).toEqual([integrationStarted]);
    expect(receivedTyping(ownerTab)).toEqual([]);
    expect(annTab.received('exception')).toEqual([]);
    expect(ownerTab.received('exception')).toEqual([]);

    // Ephemeral: no rows or counters changed by typing events, in the DM
    // with thread typing or in the group.
    const [dmAfter] = await db
      .select({ lastSeq: conversations.lastSeq })
      .from(conversations)
      .where(eq(conversations.id, dm.id));
    expect(dmAfter?.lastSeq).toBe(dmBefore?.lastSeq);
    const dmRowsAfter = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.conversationId, dm.id));
    expect(dmRowsAfter).toHaveLength(dmRowsBefore.length);
    const [conversation] = await db
      .select({ lastSeq: conversations.lastSeq })
      .from(conversations)
      .where(eq(conversations.id, group.id));
    // The group has system and integrationRoot messages.
    expect(conversation?.lastSeq).toBe('2');
    const rows = await db
      .select({ id: messages.id })
      .from(messages)
      .where(eq(messages.conversationId, group.id));
    expect(rows).toHaveLength(2);
    const sync = (await bobTab.emitWithAck('message:sync', {
      conversationId: group.id,
      afterChangeSeq: null,
    })) as {
      ok: boolean;
      messages: unknown[];
      hasMore: boolean;
      lastChangeSeq: string;
    };
    expect(sync).toMatchObject({
      ok: true,
      hasMore: false,
      lastChangeSeq: '2',
    });
    expect(sync.messages).toHaveLength(2);
  });

  it('ignores invalid thread roots silently', async () => {
    const dm = await openDm(ann, bob);
    // A group with a system message (bob joined after creation).
    const group = await createGroup(owner, [ann.id]);
    await http(owner)
      .post(`/api/workspaces/${workspaceId}/groups/${group.id}/members`)
      .send({ userId: bob.id })
      .expect(201);
    const annSender = await socketOf(ann, first);
    const root = await sent(annSender, dm.id, 'Root');
    const reply = await sent(annSender, dm.id, 'Reply', root.id);
    const deletedRoot = await sent(annSender, dm.id, 'Deleted root');
    await http(ann)
      .delete(`/api/conversations/${dm.id}/messages/${deletedRoot.id}`)
      .expect(200);
    const foreignRoot = await sent(annSender, group.id, 'Foreign root');
    const [system] = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(eq(messages.conversationId, group.id), eq(messages.kind, 'system')),
      );
    if (!system) throw new Error('Expected a system message in the group');
    const annOtherTab = await socketOf(ann, second);
    const bobTab = await socketOf(bob, second);

    // A reply, a deleted root, a foreign message and a missing id are not
    // thread roots in the DM. Each probe sends an invalid event and then a
    // valid stop on the same socket; events of one kind on one socket are
    // handled in order (IO_ADAPTER_OPTIONS), so the stop proves the invalid
    // event was handled and a wrongly broadcast invalid event would arrive
    // before it. A fresh probe gives each pair a full burst of two events.
    const feedStopped: TypingChanged = {
      conversationId: dm.id,
      userId: ann.id,
      isTyping: false,
      parentId: null,
    };
    const invalidDmParents = [
      reply.id,
      deletedRoot.id,
      foreignRoot.id,
      MISSING_MESSAGE_ID,
    ];
    let delivered = 0;
    for (const parentId of invalidDmParents) {
      const probe = await socketOf(ann, first);
      emitTyping(probe, dm.id, true, parentId);
      emitTyping(probe, dm.id, false);
      delivered += 1;
      for (const tab of [bobTab, annOtherTab]) {
        expect(await tab.waitFor('typing:changed', delivered)).toEqual(
          feedStopped,
        );
      }
    }

    // A system message of the group is not a thread root either.
    const systemStopped: TypingChanged = {
      conversationId: group.id,
      userId: owner.id,
      isTyping: false,
      parentId: null,
    };
    const ownerProbe = await socketOf(owner, first);
    emitTyping(ownerProbe, group.id, true, system.id);
    emitTyping(ownerProbe, group.id, false);
    delivered += 1;
    for (const tab of [bobTab, annOtherTab]) {
      expect(await tab.waitFor('typing:changed', delivered)).toEqual(
        systemStopped,
      );
    }

    await settle();
    expect(receivedTyping(bobTab)).toEqual([
      ...Array.from({ length: invalidDmParents.length }, () => feedStopped),
      systemStopped,
    ]);
    expect(receivedTyping(annOtherTab)).toEqual([
      ...Array.from({ length: invalidDmParents.length }, () => feedStopped),
      systemStopped,
    ]);
    expect(bobTab.received('exception')).toEqual([]);
    expect(annOtherTab.received('exception')).toEqual([]);
  });

  it('drops typing:set beyond a burst of 2 per socket and conversation and refills after 2 seconds', async () => {
    const dm = await openDm(ann, bob);
    const annTab = await socketOf(ann, first);
    const bobTab = await socketOf(bob, second);
    const started: TypingChanged = {
      conversationId: dm.id,
      userId: ann.id,
      isTyping: true,
      parentId: null,
    };
    const stopped: TypingChanged = { ...started, isTyping: false };

    emitTyping(annTab, dm.id, true);
    emitTyping(annTab, dm.id, false);
    expect(
      await waitForTyping(
        bobTab,
        (event) => event.conversationId === dm.id && !event.isTyping,
      ),
    ).toEqual(stopped);

    // The third event of the burst is dropped silently.
    emitTyping(annTab, dm.id, true);
    await settle();
    expect(receivedTyping(bobTab)).toEqual([started, stopped]);

    await new Promise((resolve) => setTimeout(resolve, 2_100));
    emitTyping(annTab, dm.id, true);
    expect(await bobTab.waitFor('typing:changed', 3)).toEqual(started);
    await settle();
    expect(receivedTyping(bobTab)).toEqual([started, stopped, started]);
    expect(annTab.received('exception')).toEqual([]);
  });
});
