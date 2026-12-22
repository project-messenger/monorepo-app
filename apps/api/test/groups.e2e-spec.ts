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
import {
  conversationMembers,
  conversations,
  messages,
} from './../src/conversations/conversations.table.js';
import type { Database } from './../src/database/database.js';
import { RealtimeRooms } from './../src/realtime/realtime-rooms.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Group conversations end to end (KAN-107): HTTP to manage groups and their
// participants, WebSocket messages and rooms, on two backend instances with
// the Redis adapter, as in production. Needs PostgreSQL with migrations and
// Redis (`pnpm infra:up`, `pnpm --filter api db:migrate`).

/** An id no conversation, group or user has. */
const MISSING_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';

interface Instance {
  app: INestApplication<Server>;
  port: number;
}

interface TestUser {
  id: string;
  name: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

interface GroupMemberBody {
  userId: string;
  name: string;
  joinedAt: string;
}

interface GroupBody {
  id: string;
  workspaceId: string;
  name: string | null;
  ownerId: string;
  members: GroupMemberBody[];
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
  kind: 'user' | 'system' | 'integration';
  userId: string | null;
  text: string;
  createdAt: string;
}

describe('Groups (e2e, PostgreSQL, Redis)', () => {
  // The frontend origin of e2e runs (vitest.config.e2e.ts).
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const started: INestApplication<Server>[] = [];
  const openSockets: TestSocket[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  // A new workspace for every test: the workspace Owner, an Admin and three
  // Members; Stranger is not in the workspace.
  let owner: TestUser;
  let admin: TestUser;
  let ann: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let stranger: TestUser;
  let workspaceId: string;

  /** Backend instance with WebSocket adapter connected, not started yet. */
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

  /** One backend instance, started like main.ts does, on a free port. */
  async function startInstance(): Promise<Instance> {
    const app = await buildInstance();
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    return { app, port };
  }

  beforeAll(async () => {
    first = await startInstance();
    db = first.app.get<Database>(getDrizzleToken());
    second = await startInstance();
  });

  beforeEach(async () => {
    // Explicit ids with a known order for the ownership tests: bob < ann <
    // carol < owner < admin < stranger. A random prefix keeps users of
    // different tests apart.
    const prefix = randomUUID().slice(0, 8);
    const userId = (order: number) =>
      `00000000-0000-4000-8000-${prefix}${order.toString(16).padStart(4, '0')}`;
    [owner, admin, ann, bob, carol, stranger] = await Promise.all([
      createUser('Olga Owner', userId(0x40)),
      createUser('Anton Admin', userId(0x50)),
      createUser('Ann Member', userId(0x20)),
      createUser('Bob Member', userId(0x10)),
      createUser('Carol Member', userId(0x30)),
      createUser('Sergey Stranger', userId(0x60)),
    ]);
    const response = await http(owner)
      .post('/api/workspaces')
      .send({ name: 'Dev team' })
      .expect(201);
    workspaceId = response.body.id;
    workspaceIds.push(workspaceId);
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: admin.id, role: 'admin' },
      { workspaceId, userId: ann.id, role: 'member' },
      { workspaceId, userId: bob.id, role: 'member' },
      { workspaceId, userId: carol.id, role: 'member' },
    ]);
  });

  afterEach(() => {
    for (const socket of openSockets.splice(0)) socket.close();
  });

  afterAll(async () => {
    try {
      // Groups, messages and memberships go with their workspace; sessions
      // with their user.
      if (first) {
        if (workspaceIds.length > 0) {
          await db
            .delete(workspaces)
            .where(inArray(workspaces.id, workspaceIds));
        }
        await db.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      // Close every instance that was created, even if the cleanup or the
      // second start failed.
      await Promise.all(started.map((app) => app.close()));
    }
  });

  async function createUser(name: string, id?: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        id,
        email: `groups-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await first.app.get(SessionService).create(user.id);
    return { id: user.id, name, cookie: issued.cookie.split(';')[0] };
  }

  /** HTTP requests with the session cookie of `user`. */
  function http(user: TestUser) {
    return request.agent(first.app.getHttpServer()).set('Cookie', user.cookie);
  }

  function groupsPath(): string {
    return `/api/workspaces/${workspaceId}/groups`;
  }

  function groupPath(groupId: string): string {
    return `${groupsPath()}/${groupId}`;
  }

  async function createGroup(
    user: TestUser,
    participantIds: string[],
    name?: string | null,
  ): Promise<GroupBody> {
    const body: Record<string, unknown> = { participantIds };
    if (name !== undefined) body.name = name;
    const response = await http(user).post(groupsPath()).send(body).expect(201);
    return response.body as GroupBody;
  }

  async function groupMemberIds(groupId: string): Promise<string[]> {
    const rows = await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, groupId));
    return rows.map((row) => row.userId).sort();
  }

  /** Adds fresh users to the test workspace; returns their ids. */
  async function addWorkspaceMembers(count: number): Promise<string[]> {
    const ids = Array.from({ length: count }, () => randomUUID());
    await db.insert(users).values(
      ids.map((id, index) => ({
        id,
        email: `extra-${index}-${randomUUID()}@example.test`,
        name: `Extra ${index}`,
        passwordHash: 'not-a-real-hash',
      })),
    );
    userIds.push(...ids);
    await db
      .insert(workspaceMembers)
      .values(
        ids.map((userId) => ({ workspaceId, userId, role: 'member' as const })),
      );
    return ids;
  }

  function history(user: TestUser, conversationId: string) {
    return http(user).get(`/api/conversations/${conversationId}/messages`);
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
    // Every event waits for the room joins.
    await result.socket.emitWithAck('message:sync', {
      conversationId: randomUUID(),
      afterChangeSeq: null,
    });
    return result.socket;
  }

  function send(socket: TestSocket, conversationId: string, text = 'Hi') {
    return socket.emitWithAck('message:send', {
      conversationId,
      clientId: randomUUID(),
      text,
    });
  }

  async function sent(
    socket: TestSocket,
    conversationId: string,
    text = 'Hi',
  ): Promise<MessageBody> {
    const ack = (await send(socket, conversationId, text)) as {
      ok: boolean;
      message: MessageBody;
    };
    if (!ack.ok) throw new Error(`Expected ok, got ${JSON.stringify(ack)}`);
    return ack.message;
  }

  /**
   * Waits until `socket` has received a `message:new` matching `predicate`.
   * Unlike `waitFor('message:new', count)` it does not depend on how many
   * other messages arrived before.
   */
  async function waitForMessage(
    socket: TestSocket,
    predicate: (message: MessageBody) => boolean,
    ms = 2000,
  ): Promise<MessageBody> {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const found = (socket.received('message:new') as MessageBody[]).find(
        predicate,
      );
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`No matching message:new in ${ms} ms`);
  }

  /** Messages of one conversation the socket has received, oldest first. */
  function receivedIn(
    socket: TestSocket,
    conversationId: string,
  ): MessageBody[] {
    return (socket.received('message:new') as MessageBody[]).filter(
      (message) => message.conversationId === conversationId,
    );
  }

  /** Lets the events of the last change reach every socket. */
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

  function waitForSocketToJoin(
    instance: Instance,
    socket: TestSocket,
    room: string,
  ): Promise<void> {
    return waitForSocketRoom(instance, socket, room, true);
  }

  function waitForSocketToLeave(
    instance: Instance,
    socket: TestSocket,
    room: string,
  ): Promise<void> {
    return waitForSocketRoom(instance, socket, room, false);
  }

  describe('POST /workspaces/:id/groups', () => {
    it('creates a group with the creator as owner and the participants, in one transaction', async () => {
      const annTab = await socketOf(ann, second);
      const ownerTab = await socketOf(owner);

      const group = await createGroup(owner, [ann.id, bob.id], '  Team  ');

      expect(group).toMatchObject({
        workspaceId,
        name: 'Team',
        ownerId: owner.id,
        lastChangeSeq: '0',
        lastMessageAt: null,
      });
      expect(group.members).toHaveLength(3);
      expect(group.members.map((member) => member.userId).sort()).toEqual(
        [owner.id, ann.id, bob.id].sort(),
      );
      expect(await groupMemberIds(group.id)).toEqual(
        [owner.id, ann.id, bob.id].sort(),
      );
      // A conversation of kind group in the workspace, not a channel or a DM.
      const [row] = await db
        .select({
          kind: conversations.kind,
          workspaceId: conversations.workspaceId,
          projectId: conversations.projectId,
          ownerId: conversations.ownerId,
          dmUserA: conversations.dmUserA,
          dmUserB: conversations.dmUserB,
        })
        .from(conversations)
        .where(eq(conversations.id, group.id));
      expect(row).toEqual({
        kind: 'group',
        workspaceId,
        projectId: null,
        ownerId: owner.id,
        dmUserA: null,
        dmUserB: null,
      });
      // No system messages on creation.
      const page = await history(owner, group.id).expect(200);
      expect(page.body.messages).toEqual([]);

      // Open sockets of the participants join the room after the commit.
      await waitForSocketToJoin(first, ownerTab, `chat:${group.id}`);
      await waitForSocketToJoin(second, annTab, `chat:${group.id}`);
      const message = await sent(ownerTab, group.id, 'Hello, group');
      expect(await annTab.waitFor('message:new')).toEqual(message);
    });

    it('allows any workspace member to create, including a group of one; the name is optional and duplicates are allowed', async () => {
      const unnamed = await createGroup(ann, [owner.id]);
      expect(unnamed.ownerId).toBe(ann.id);
      expect(unnamed.name).toBeNull();

      const blank = await createGroup(ann, [owner.id], '   ');
      expect(blank.name).toBeNull();

      // No other participants: the creator alone, also with omitted field.
      const solo = await http(ann).post(groupsPath()).send({}).expect(201);
      expect(solo.body).toMatchObject({ ownerId: ann.id, name: null });
      expect(solo.body.members).toHaveLength(1);
      expect(solo.body.members[0].userId).toBe(ann.id);
      const soloListed = await createGroup(ann, []);
      expect(soloListed.members).toHaveLength(1);

      const firstNamed = await createGroup(owner, [ann.id], 'Team');
      const secondNamed = await createGroup(bob, [carol.id], 'Team');
      expect(firstNamed.name).toBe('Team');
      expect(secondNamed.name).toBe('Team');
      expect(firstNamed.id).not.toBe(secondNamed.id);
    });

    it('validates the payload: participant count, creator, name length and NUL', async () => {
      for (const body of [
        { participantIds: [ann.id, ann.id.toUpperCase()] },
        { participantIds: [owner.id, ann.id] },
        {
          participantIds: Array.from({ length: 100 }, () => randomUUID()),
        },
        { name: 'a'.repeat(101), participantIds: [ann.id] },
        { name: 'a\u0000b', participantIds: [ann.id] },
      ]) {
        const response = await http(owner)
          .post(groupsPath())
          .send(body)
          .expect(400);
        expect(response.body).toMatchObject({ errorCode: 'validation_failed' });
      }
    });

    it('rejects a participant outside the workspace and creates nothing', async () => {
      await http(owner)
        .post(groupsPath())
        .send({ participantIds: [ann.id, stranger.id] })
        .expect(404);
      await http(stranger)
        .post(groupsPath())
        .send({ participantIds: [ann.id] })
        .expect(404);
      const rows = await db
        .select({ id: conversations.id })
        .from(conversations)
        .where(eq(conversations.workspaceId, workspaceId));
      expect(rows).toEqual([]);
    });

    it('enforces the limit of 100 participants on creation and on adding', async () => {
      // 100 extra workspace members: 99 go into the group, the 100th is the
      // one that cannot be added.
      const extraIds = await addWorkspaceMembers(100);

      const group = await createGroup(owner, extraIds.slice(0, 99));
      expect(group.members).toHaveLength(100);
      expect(await groupMemberIds(group.id)).toHaveLength(100);

      const limit = await http(owner)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: extraIds[99] })
        .expect(409);
      expect(limit.body).toMatchObject({ errorCode: 'group_member_limit' });
      expect(await groupMemberIds(group.id)).toHaveLength(100);
    });

    it('serializes concurrent adds at the limit: only one 100th participant succeeds', async () => {
      const extraIds = await addWorkspaceMembers(100);
      // 99 participants including the owner: one more fits.
      const group = await createGroup(owner, extraIds.slice(0, 98));
      expect(group.members).toHaveLength(99);

      const add = (targetId: string) =>
        http(owner)
          .post(`${groupPath(group.id)}/members`)
          .send({ userId: targetId });
      const responses = await Promise.all([
        add(extraIds[98]),
        add(extraIds[99]),
      ]);

      expect(
        responses.map((response) => response.status).sort((a, b) => a - b),
      ).toEqual([201, 409]);
      const conflict = responses.find((response) => response.status === 409);
      expect(conflict?.body).toMatchObject({
        errorCode: 'group_member_limit',
      });
      const members = await groupMemberIds(group.id);
      expect(members).toHaveLength(100);
      expect(
        [extraIds[98], extraIds[99]].filter((id) => members.includes(id)),
      ).toHaveLength(1);
    });
  });

  describe('reading groups and access checks', () => {
    it('lists my groups latest first and gives the card only to participants', async () => {
      const firstGroup = await createGroup(owner, [ann.id], 'First');
      const secondGroup = await createGroup(owner, [ann.id]);
      const ownerTab = await socketOf(owner);
      await sent(ownerTab, firstGroup.id, 'Latest');

      const list = await http(ann).get(groupsPath()).expect(200);
      expect((list.body as GroupBody[]).map((group) => group.id)).toEqual([
        firstGroup.id,
        secondGroup.id,
      ]);

      const card = await http(ann).get(groupPath(firstGroup.id)).expect(200);
      expect(card.body).toMatchObject({
        id: firstGroup.id,
        workspaceId,
        name: 'First',
        ownerId: owner.id,
        lastChangeSeq: '1',
        lastMessageAt: expect.any(String),
      });
      expect(card.body.members).toHaveLength(2);
    });

    it('keeps a group out of reach of another workspace member, admins and strangers', async () => {
      const group = await createGroup(owner, [ann.id], 'Secret');
      const ownerTab = await socketOf(owner);
      const message = await sent(ownerTab, group.id, 'Only members');
      await settle();

      // A workspace Admin, a Member who is not a participant, and a stranger:
      // roles give no access to someone else's group.
      for (const user of [admin, bob, stranger]) {
        if (user === stranger) {
          await http(user).get(groupsPath()).expect(404);
        } else {
          const list = await http(user).get(groupsPath()).expect(200);
          expect(list.body).toEqual([]);
        }
        await http(user).get(groupPath(group.id)).expect(404);
        await history(user, group.id).expect(404);
      }
      // An outsider never learns whether the group or workspace exists.
      expect(await send(await socketOf(admin), group.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await send(await socketOf(bob), group.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(
        await (
          await socketOf(bob)
        ).emitWithAck('message:sync', {
          conversationId: group.id,
          afterChangeSeq: null,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      const page = await history(ann, group.id).expect(200);
      expect(page.body).toMatchObject({
        messages: [message],
        lastChangeSeq: '1',
      });
    });

    it('answers 404 for a missing group and 400 for bad ids', async () => {
      await http(owner).get(groupPath(MISSING_ID)).expect(404);
      await http(owner)
        .patch(groupPath(MISSING_ID))
        .send({ name: 'X' })
        .expect(404);
      await http(owner).get('/api/workspaces/nope/groups').expect(400);
      await http(owner).get(`/api/workspaces/${MISSING_ID}/groups`).expect(404);
    });
  });

  describe('PATCH /workspaces/:id/groups/:groupId', () => {
    it('lets only the owner change or clear the name', async () => {
      const group = await createGroup(owner, [ann.id], 'Old');

      const renamed = await http(owner)
        .patch(groupPath(group.id))
        .send({ name: '  New  ' })
        .expect(200);
      expect(renamed.body).toMatchObject({ id: group.id, name: 'New' });

      const cleared = await http(owner)
        .patch(groupPath(group.id))
        .send({ name: null })
        .expect(200);
      expect(cleared.body.name).toBeNull();

      const blank = await http(owner)
        .patch(groupPath(group.id))
        .send({ name: '   ' })
        .expect(200);
      expect(blank.body.name).toBeNull();

      await http(owner).patch(groupPath(group.id)).send({}).expect(400);
      await http(owner)
        .patch(groupPath(group.id))
        .send({ name: 'a'.repeat(101) })
        .expect(400);

      // A participant who is not the owner: 403. A non-participant: 404.
      await http(ann)
        .patch(groupPath(group.id))
        .send({ name: 'Not allowed' })
        .expect(403);
      await http(bob)
        .patch(groupPath(group.id))
        .send({ name: 'Not allowed' })
        .expect(404);
      await http(stranger)
        .patch(groupPath(group.id))
        .send({ name: 'Not allowed' })
        .expect(404);
    });
  });

  describe('participants: adding, removing and leaving', () => {
    it('lets the owner add a workspace member, broadcasts the system message and joins the room', async () => {
      const group = await createGroup(owner, [ann.id], 'Team');
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob, second);
      await settle();

      const response = await http(owner)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: bob.id })
        .expect(201);
      expect(response.body).toEqual({
        userId: bob.id,
        name: 'Bob Member',
        joinedAt: expect.any(String),
      });

      const systemMessage = await annTab.waitFor('message:new');
      expect(systemMessage).toMatchObject({
        conversationId: group.id,
        kind: 'system',
        userId: null,
        text: 'Bob Member присоединился',
      });
      expect(await ownerTab.waitFor('message:new')).toEqual(systemMessage);
      // Bob's already open socket joins the room before the broadcast.
      expect(await bobTab.waitFor('message:new')).toEqual(systemMessage);
      expect(await groupMemberIds(group.id)).toEqual(
        [owner.id, ann.id, bob.id].sort(),
      );
      await http(bob).get(groupPath(group.id)).expect(200);
      const message = await sent(bobTab, group.id, 'Hello from Bob');
      expect(await ownerTab.waitFor('message:new', 2)).toEqual(message);

      // Adding again: 409. Adding someone outside the workspace: 404.
      const conflict = await http(owner)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: bob.id })
        .expect(409);
      expect(conflict.body).toMatchObject({
        errorCode: 'already_group_member',
      });
      await http(owner)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: stranger.id })
        .expect(404);
      // Non-owners cannot add.
      await http(ann)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: carol.id })
        .expect(403);
      await http(bob)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: carol.id })
        .expect(403);
    });

    it('lets the owner remove a participant: they lose access and their socket leaves; re-adding restores history', async () => {
      const group = await createGroup(owner, [ann.id, bob.id], 'Team');
      // A group Bob keeps access to after removal from the first one: a
      // control message there proves his socket still receives broadcasts.
      const control = await createGroup(owner, [ann.id, bob.id], 'Control');
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob, second);
      const before = await sent(ownerTab, group.id, 'Before removal');
      expect(
        await waitForMessage(bobTab, (message) => message.id === before.id),
      ).toEqual(before);
      expect(
        await waitForMessage(annTab, (message) => message.id === before.id),
      ).toEqual(before);

      await http(owner)
        .delete(`${groupPath(group.id)}/members/${bob.id}`)
        .expect(204);
      await waitForSocketToLeave(second, bobTab, `chat:${group.id}`);

      const excluded = await waitForMessage(
        annTab,
        (message) =>
          message.kind === 'system' &&
          message.text === 'Bob Member исключён из группы',
      );
      expect(excluded).toMatchObject({
        kind: 'system',
        userId: null,
        text: 'Bob Member исключён из группы',
      });
      expect(
        await waitForMessage(ownerTab, (message) => message.id === excluded.id),
      ).toEqual(excluded);
      expect(await groupMemberIds(group.id)).toEqual([owner.id, ann.id].sort());

      // Bob loses the card, list entry, history, sync and sending.
      await http(bob).get(groupPath(group.id)).expect(404);
      const listed = await http(bob).get(groupsPath()).expect(200);
      expect((listed.body as GroupBody[]).map((item) => item.id)).toEqual([
        control.id,
      ]);
      await history(bob, group.id).expect(404);
      expect(await send(bobTab, group.id, 'After removal')).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(
        await bobTab.emitWithAck('message:sync', {
          conversationId: group.id,
          afterChangeSeq: null,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      const afterRemoval = await sent(
        ownerTab,
        group.id,
        'After system message',
      );
      // The inspected message reached the remaining participant on the
      // second instance, and a control message in another group reached
      // Bob's socket there: a broadcast of the removed group would have too.
      expect(
        await waitForMessage(
          annTab,
          (message) => message.id === afterRemoval.id,
        ),
      ).toEqual(afterRemoval);
      const controlMessage = await sent(ownerTab, control.id, 'Delivery check');
      expect(
        await waitForMessage(
          bobTab,
          (message) => message.id === controlMessage.id,
        ),
      ).toEqual(controlMessage);
      expect(
        receivedIn(bobTab, group.id).map((message) => message.text),
      ).toEqual(['Before removal']);

      // Adding Bob back shows the whole history and restores the room.
      await http(owner)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: bob.id })
        .expect(201);
      expect(await ownerTab.waitFor('message:new', 2)).toMatchObject({
        text: 'Bob Member присоединился',
      });
      await waitForSocketToJoin(second, bobTab, `chat:${group.id}`);
      const page = await history(bob, group.id).expect(200);
      expect(
        (page.body.messages as MessageBody[]).map((message) => message.text),
      ).toEqual([
        'Before removal',
        'Bob Member исключён из группы',
        'After system message',
        'Bob Member присоединился',
      ]);
      expect(afterRemoval.conversationId).toBe(group.id);

      // Removing a non-member is 404; non-owners cannot remove; the owner
      // cannot remove themselves with this endpoint.
      await http(owner)
        .delete(`${groupPath(group.id)}/members/${bob.id}`)
        .expect(204);
      await http(owner)
        .delete(`${groupPath(group.id)}/members/${bob.id}`)
        .expect(404);
      await http(ann)
        .delete(`${groupPath(group.id)}/members/${owner.id}`)
        .expect(403);
      await http(owner)
        .delete(`${groupPath(group.id)}/members/${owner.id}`)
        .expect(400);
    });

    it('passes ownership to the earliest remaining participant when the owner leaves', async () => {
      const group = await createGroup(owner, [ann.id], 'Team');
      // Bob joins later, so Ann is the earliest remaining participant. Bob has
      // the lower id: this checks that joinedAt wins over the id tie-break.
      expect(bob.id < ann.id).toBe(true);
      await http(owner)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: bob.id })
        .expect(201);
      const annTab = await socketOf(ann, second);
      const bobTab = await socketOf(bob, second);
      const ownerTab = await socketOf(owner);
      await settle();

      await http(owner)
        .post(`${groupPath(group.id)}/leave`)
        .expect(204);
      await waitForSocketToLeave(first, ownerTab, `chat:${group.id}`);

      const systemMessage = await annTab.waitFor('message:new');
      expect(systemMessage).toMatchObject({
        kind: 'system',
        text: 'Olga Owner покинул группу',
      });
      expect(await bobTab.waitFor('message:new')).toEqual(systemMessage);
      expect(await groupMemberIds(group.id)).toEqual([ann.id, bob.id].sort());
      // The owner loses access.
      await http(owner).get(groupPath(group.id)).expect(404);
      await history(owner, group.id).expect(404);
      expect(await send(ownerTab, group.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
      // Ann is the owner now and can rename and manage participants.
      const card = await http(ann).get(groupPath(group.id)).expect(200);
      expect(card.body.ownerId).toBe(ann.id);
      await http(ann)
        .patch(groupPath(group.id))
        .send({ name: 'Ann’s group' })
        .expect(200);
      await http(ann)
        .delete(`${groupPath(group.id)}/members/${bob.id}`)
        .expect(204);
    });

    it('breaks an ownership tie between original participants by user id', async () => {
      // All participants of a new group share the same joinedAt; the lower id
      // receives ownership when the owner leaves. Ann has the higher id and is
      // inserted first, so insertion order differs from the expected choice.
      expect(ann.id > bob.id).toBe(true);
      const group = await createGroup(owner, [ann.id, bob.id], 'Team');
      expect(
        group.members.find((member) => member.userId === ann.id)?.joinedAt,
      ).toBe(
        group.members.find((member) => member.userId === bob.id)?.joinedAt,
      );

      await http(owner)
        .post(`${groupPath(group.id)}/leave`)
        .expect(204);

      const card = await http(ann).get(groupPath(group.id)).expect(200);
      expect(card.body.ownerId).toBe(bob.id);
    });

    it('lets a non-owner leave, and deletes the group when the last participant leaves', async () => {
      const group = await createGroup(owner, [ann.id], 'Team');
      const ownerTab = await socketOf(owner);
      const annTab = await socketOf(ann, second);
      await settle();

      await http(ann)
        .post(`${groupPath(group.id)}/leave`)
        .expect(204);
      await waitForSocketToLeave(second, annTab, `chat:${group.id}`);
      expect(await ownerTab.waitFor('message:new')).toMatchObject({
        kind: 'system',
        text: 'Ann Member покинул группу',
      });
      expect(await groupMemberIds(group.id)).toEqual([owner.id]);
      await http(ann).get(groupPath(group.id)).expect(404);

      const beforeDelete = await sent(ownerTab, group.id, 'Last message');
      expect(beforeDelete.conversationId).toBe(group.id);
      await http(owner)
        .post(`${groupPath(group.id)}/leave`)
        .expect(204);
      expect(
        await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.id, group.id)),
      ).toEqual([]);
      expect(
        await db
          .select({ id: messages.id })
          .from(messages)
          .where(eq(messages.conversationId, group.id)),
      ).toEqual([]);
      await http(owner).get(groupPath(group.id)).expect(404);
      await http(owner)
        .post(`${groupPath(group.id)}/leave`)
        .expect(404);
    });

    it('does not let a non-participant add, remove, rename or leave', async () => {
      const group = await createGroup(owner, [ann.id], 'Team');

      await http(bob)
        .post(`${groupPath(group.id)}/members`)
        .send({ userId: carol.id })
        .expect(404);
      await http(bob)
        .delete(`${groupPath(group.id)}/members/${ann.id}`)
        .expect(404);
      await http(bob)
        .post(`${groupPath(group.id)}/leave`)
        .expect(404);
      await http(stranger)
        .post(`${groupPath(group.id)}/leave`)
        .expect(404);
    });
  });

  describe('workspace membership keeps groups in sync', () => {
    it('takes a member removed from the workspace out of group rooms and passes group ownership on', async () => {
      // Ann owns a group with Olga and a group with Bob.
      const withOwner = await createGroup(ann, [owner.id], 'With owner');
      const withBob = await createGroup(ann, [bob.id], 'With Bob');
      // Another workspace with a group Ann stays in after leaving this one: a
      // control message there proves her socket still receives broadcasts.
      const otherWorkspace = await http(stranger)
        .post('/api/workspaces')
        .send({ name: 'Other team' })
        .expect(201);
      const otherWorkspaceId = otherWorkspace.body.id as string;
      workspaceIds.push(otherWorkspaceId);
      await db.insert(workspaceMembers).values({
        workspaceId: otherWorkspaceId,
        userId: ann.id,
        role: 'member',
      });
      const controlResponse = await http(ann)
        .post(`/api/workspaces/${otherWorkspaceId}/groups`)
        .send({ participantIds: [stranger.id] })
        .expect(201);
      const control = controlResponse.body as GroupBody;
      const ownerSender = await socketOf(owner);
      const ownerTab = await socketOf(owner, second);
      const annTab = await socketOf(ann, second);
      const strangerTab = await socketOf(stranger);

      const before = await sent(ownerSender, withOwner.id, 'Before removal');
      expect(
        await waitForMessage(annTab, (message) => message.id === before.id),
      ).toEqual(before);
      expect(
        await waitForMessage(ownerTab, (message) => message.id === before.id),
      ).toEqual(before);

      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${ann.id}`)
        .expect(204);

      // Ann loses both groups; Bob remains in the second group.
      await waitForSocketToLeave(second, annTab, `chat:${withOwner.id}`);
      await waitForSocketToLeave(second, annTab, `chat:${withBob.id}`);
      await history(ann, withOwner.id).expect(404);
      await history(ann, withBob.id).expect(404);
      // Ownership of the first passed to the earliest remaining participant.
      const firstCard = await http(owner)
        .get(groupPath(withOwner.id))
        .expect(200);
      expect(firstCard.body.ownerId).toBe(owner.id);
      const secondCard = await http(bob).get(groupPath(withBob.id)).expect(200);
      expect(secondCard.body.ownerId).toBe(bob.id);
      // No system messages are written for workspace removal.
      const page = await history(owner, withOwner.id).expect(200);
      expect(
        (page.body.messages as MessageBody[]).map((message) => message.text),
      ).toEqual(['Before removal']);

      // The inspected message reached the remaining participant's socket on
      // the second instance; a control message in another workspace reached
      // Ann's socket there. A broadcast of her former groups would have too.
      const afterRemoval = await sent(
        ownerSender,
        withOwner.id,
        'After removal',
      );
      expect(
        await waitForMessage(
          ownerTab,
          (message) => message.id === afterRemoval.id,
        ),
      ).toEqual(afterRemoval);
      const controlMessage = await sent(
        strangerTab,
        control.id,
        'Control message',
      );
      expect(
        await waitForMessage(
          annTab,
          (message) => message.id === controlMessage.id,
        ),
      ).toEqual(controlMessage);
      expect(
        receivedIn(annTab, withOwner.id).map((message) => message.text),
      ).toEqual(['Before removal']);
      expect(receivedIn(annTab, withBob.id)).toEqual([]);
    });

    it('breaks an ownership tie between original participants when the owner is removed from the workspace', async () => {
      // Owner has the higher id and is inserted first: insertion order differs
      // from the expected choice by the lower id.
      expect(owner.id > bob.id).toBe(true);
      const group = await createGroup(ann, [owner.id, bob.id], 'Team');
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${ann.id}`)
        .expect(204);

      const card = await http(owner).get(groupPath(group.id)).expect(200);
      expect(card.body.ownerId).toBe(bob.id);
    });

    it('deletes a group whose last participant leaves the workspace themselves', async () => {
      const group = await createGroup(ann, [bob.id], 'Temporary');
      await http(bob)
        .post(`${groupPath(group.id)}/leave`)
        .expect(204);
      const annTab = await socketOf(ann, second);
      await settle();

      await http(ann).post(`/api/workspaces/${workspaceId}/leave`).expect(204);
      await waitForSocketToLeave(second, annTab, `chat:${group.id}`);
      expect(
        await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.id, group.id)),
      ).toEqual([]);
    });
  });

  // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
  it.each([
    ['post', `/api/workspaces/${MISSING_ID}/groups`],
    ['patch', `/api/workspaces/${MISSING_ID}/groups/${MISSING_ID}`],
    ['post', `/api/workspaces/${MISSING_ID}/groups/${MISSING_ID}/members`],
    [
      'delete',
      `/api/workspaces/${MISSING_ID}/groups/${MISSING_ID}/members/${MISSING_ID}`,
    ],
    ['post', `/api/workspaces/${MISSING_ID}/groups/${MISSING_ID}/leave`],
  ] as const)('%s %s rejects a foreign origin', async (method, path) => {
    await http(owner)
      [method](path)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
  });

  it('describes the endpoints in OpenAPI with named schemas', async () => {
    const { body: doc } = await request(first.app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);

    const json = (response: { content: Record<string, unknown> }) =>
      response.content['application/json'];
    const ref = (name: string) => ({
      schema: { $ref: `#/components/schemas/${name}` },
    });
    const arrayOf = (name: string) => ({
      schema: {
        type: 'array',
        items: { $ref: `#/components/schemas/${name}` },
      },
    });

    const groupsOp = doc.paths['/api/workspaces/{id}/groups'];
    expect(json(groupsOp.get.responses['200'])).toEqual(arrayOf('Group'));
    expect(json(groupsOp.post.requestBody)).toEqual(ref('CreateGroupRequest'));
    expect(json(groupsOp.post.responses['201'])).toEqual(ref('Group'));

    const groupOp = doc.paths['/api/workspaces/{id}/groups/{groupId}'];
    expect(json(groupOp.get.responses['200'])).toEqual(ref('Group'));
    expect(json(groupOp.patch.requestBody)).toEqual(ref('UpdateGroupRequest'));
    expect(json(groupOp.patch.responses['200'])).toEqual(ref('Group'));

    const membersOp =
      doc.paths['/api/workspaces/{id}/groups/{groupId}/members'];
    expect(json(membersOp.post.requestBody)).toEqual(
      ref('AddGroupMemberRequest'),
    );
    expect(json(membersOp.post.responses['201'])).toEqual(ref('GroupMember'));
    expect(json(membersOp.post.responses['409'])).toEqual(ref('ErrorResponse'));

    const memberOp =
      doc.paths['/api/workspaces/{id}/groups/{groupId}/members/{userId}'];
    expect(memberOp.delete.responses['204']).toBeDefined();

    const leaveOp = doc.paths['/api/workspaces/{id}/groups/{groupId}/leave'];
    expect(leaveOp.post.responses['204']).toBeDefined();

    for (const operation of [
      groupsOp.get,
      groupsOp.post,
      groupOp.get,
      groupOp.patch,
      membersOp.post,
      memberOp.delete,
      leaveOp.post,
    ]) {
      expect(json(operation.responses['400'])).toEqual(
        ref('BadRequestResponse'),
      );
      expect(json(operation.responses['401'])).toEqual(ref('ErrorResponse'));
      expect(operation.responses['404']).toBeDefined();
    }
    expect(doc.components.schemas.ErrorCode.enum).toContain(
      'already_group_member',
    );
    expect(doc.components.schemas.ErrorCode.enum).toContain(
      'group_member_limit',
    );
  });
});
