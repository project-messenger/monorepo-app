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
import { ChannelsService } from './../src/conversations/channels.service.js';
import {
  conversationMembers,
  conversations,
} from './../src/conversations/conversations.table.js';
import type { Database } from './../src/database/database.js';
import { projectMembers, projects } from './../src/projects/projects.table.js';
import { RealtimeRooms } from './../src/realtime/realtime-rooms.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Project channels end to end (KAN-106): HTTP to manage channels and their
// members, WebSocket to send and receive, on two backend instances with the
// Redis adapter, as in production. Needs PostgreSQL with migrations and Redis
// (`pnpm infra:up`, `pnpm --filter api db:migrate`).

/** An id no conversation, project or user has. */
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

interface ChannelBody {
  id: string;
  workspaceId: string;
  projectId: string;
  name: string;
  isPrivate: boolean;
  isMember: boolean;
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

describe('Project channels (e2e, PostgreSQL, Redis)', () => {
  // The frontend origin of e2e runs (vitest.config.e2e.ts).
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const started: INestApplication<Server>[] = [];
  const openSockets: TestSocket[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  // A new team and project for every test:
  // - Owner and Lead are Project Admins of "Site", Dev is a Developer;
  // - Admin is a workspace Admin who has not joined the project;
  // - Outsider is a workspace Member who has not joined the project;
  // - Stranger is not in the workspace.
  let owner: TestUser;
  let admin: TestUser;
  let lead: TestUser;
  let dev: TestUser;
  let outsider: TestUser;
  let stranger: TestUser;
  let workspaceId: string;
  let projectId: string;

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

  /** A backend instance prepared like main.ts before it starts listening. */
  async function initInstance(): Promise<INestApplication<Server>> {
    const app = await buildInstance();
    await app.init();
    return app;
  }

  beforeAll(async () => {
    first = await startInstance();
    db = first.app.get<Database>(getDrizzleToken());
    second = await startInstance();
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
      .send({ name: 'Dev team' })
      .expect(201);
    workspaceId = response.body.id;
    workspaceIds.push(workspaceId);
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: admin.id, role: 'admin' },
      { workspaceId, userId: lead.id, role: 'member' },
      { workspaceId, userId: dev.id, role: 'member' },
      { workspaceId, userId: outsider.id, role: 'member' },
    ]);
    projectId = await createProject({
      name: 'Site',
      members: [
        { userId: lead.id, role: 'project_admin' },
        { userId: dev.id, role: 'developer' },
      ],
    });
  });

  afterEach(() => {
    for (const socket of openSockets.splice(0)) socket.close();
  });

  afterAll(async () => {
    try {
      // Channels, projects and memberships go with their workspace; sessions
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

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `channels-${randomUUID()}@example.test`,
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

  let nextProjectKey = 0;
  async function createProject(body: {
    name: string;
    key?: string;
    members?: { userId: string; role: 'project_admin' | 'developer' }[];
  }): Promise<string> {
    nextProjectKey += 1;
    const response = await http(owner)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({ key: `K${nextProjectKey}`, ...body })
      .expect(201);
    return response.body.id as string;
  }

  function channelsPath(project = projectId): string {
    return `/api/workspaces/${workspaceId}/projects/${project}/channels`;
  }

  function channelPath(channelId: string, project = projectId): string {
    return `${channelsPath(project)}/${channelId}`;
  }

  async function createChannel(
    user: TestUser,
    body: { name: string; isPrivate?: boolean },
    project = projectId,
  ): Promise<ChannelBody> {
    const response = await http(user)
      .post(channelsPath(project))
      .send(body)
      .expect(201);
    return response.body as ChannelBody;
  }

  async function channelMemberIds(channelId: string): Promise<string[]> {
    const rows = await db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, channelId));
    return rows.map((row) => row.userId).sort();
  }

  async function defaultChannel(
    user: TestUser = owner,
    project = projectId,
  ): Promise<ChannelBody> {
    const response = await http(user).get(channelsPath(project)).expect(200);
    const channel = (response.body as ChannelBody[]).find(
      (item) => item.name === 'Обсуждения',
    );
    if (!channel) throw new Error('The default channel is missing');
    return channel;
  }

  function history(user: TestUser, channelId: string) {
    return http(user).get(`/api/conversations/${channelId}/messages`);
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
    // As in direct-messages.e2e-spec.ts: every event waits for the room joins.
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

  /**
   * Waits until the socket is in or out of the room on this instance, so a
   * test does not rely on a fixed delay for the Redis command to arrive.
   */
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

  function waitForSocketToLeave(
    instance: Instance,
    socket: TestSocket,
    room: string,
  ) {
    return waitForSocketRoom(instance, socket, room, false);
  }

  function waitForSocketToJoin(
    instance: Instance,
    socket: TestSocket,
    room: string,
  ) {
    return waitForSocketRoom(instance, socket, room, true);
  }

  it.each([
    ['get', `/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels`],
    [
      'get',
      `/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels/${MISSING_ID}`,
    ],
  ] as const)('%s %s answers 401 without a session', async (method, path) => {
    await request(first.app.getHttpServer())[method](path).expect(401);
  });

  describe('the default channel «Обсуждения»', () => {
    it('is created with a new project, public, with every project member', async () => {
      const channel = await defaultChannel(owner);

      expect(channel).toMatchObject({
        workspaceId,
        projectId,
        name: 'Обсуждения',
        isPrivate: false,
        isMember: true,
        lastChangeSeq: '0',
        lastMessageAt: null,
      });
      expect(await channelMemberIds(channel.id)).toEqual(
        [owner.id, lead.id, dev.id].sort(),
      );
      // Public: any project member reads it from the start, no join needed.
      const page = await history(dev, channel.id).expect(200);
      expect(page.body).toMatchObject({
        messages: [],
        hasMore: false,
        lastChangeSeq: '0',
      });
    });

    it('is created with a project that has no other members', async () => {
      const other = await createProject({ name: 'Solo' });
      const channel = await defaultChannel(owner, other);

      expect(channel).toMatchObject({
        name: 'Обсуждения',
        isPrivate: false,
        isMember: true,
      });
      expect(await channelMemberIds(channel.id)).toEqual([owner.id]);
    });

    it('reserves the default name for the backfill of a project without it', async () => {
      const [legacy] = await db
        .insert(projects)
        .values({ workspaceId, key: 'RESERVED', name: 'Reserved' })
        .returning({ id: projects.id });
      await db.insert(projectMembers).values({
        projectId: legacy.id,
        workspaceId,
        userId: owner.id,
        role: 'project_admin',
      });

      const reserved = await http(owner)
        .post(channelsPath(legacy.id))
        .send({ name: 'обсуждения', isPrivate: true })
        .expect(409);
      expect(reserved.body).toMatchObject({
        errorCode: 'channel_name_taken',
      });
      // Other names stay available before the background retry restores it.
      const general = await createChannel(
        owner,
        { name: 'General' },
        legacy.id,
      );
      expect(general.name).toBe('General');

      const starting = await initInstance();
      await starting.get(ChannelsService).backfillDefaultChannels();

      const list = await http(owner).get(channelsPath(legacy.id)).expect(200);
      expect(
        (list.body as ChannelBody[]).map((channel) => [
          channel.name,
          channel.isPrivate,
        ]),
      ).toEqual(
        expect.arrayContaining([
          ['Обсуждения', false],
          ['General', false],
        ]),
      );
    });

    it('bounds a held workspace lock during startup and leaves the project for retry', async () => {
      const [legacy] = await db
        .insert(projects)
        .values({ workspaceId, key: 'LOCKEDLEG', name: 'Locked legacy' })
        .returning({ id: projects.id });
      const starting = await initInstance();
      const channelsService = starting.get(ChannelsService);
      let elapsed = 0;
      try {
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`select id from workspaces where id = ${workspaceId} for update`,
          );
          const startedAt = Date.now();
          await channelsService.backfillDefaultChannels({ budgetMs: 500 });
          elapsed = Date.now() - startedAt;
        });
      } finally {
        channelsService.onModuleDestroy();
      }

      // PostgreSQL lock_timeout ended the wait, not a manual rejection.
      expect(elapsed).toBeGreaterThanOrEqual(400);
      expect(elapsed).toBeLessThan(2000);
      expect(
        await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.projectId, legacy.id)),
      ).toEqual([]);
    });

    it('puts already connected project members into the default channel room', async () => {
      const ownerTab = await socketOf(owner);
      const devTab = await socketOf(dev, second);
      await settle();
      const fresh = await createProject({
        name: 'Fresh',
        members: [{ userId: dev.id, role: 'developer' }],
      });
      const channel = await defaultChannel(owner, fresh);

      const message = await sent(devTab, channel.id, 'Hello, Fresh');

      expect(await ownerTab.waitFor('message:new')).toEqual(message);
    });

    it('keeps GET read-only and backfills a project the old API created without a default channel on startup', async () => {
      // The deployment runs the migration before switching the API: a project
      // created by the old API in between has no default channel yet, and a
      // member it added then has no row in an existing open channel.
      const [legacy] = await db
        .insert(projects)
        .values({ workspaceId, key: 'LEGACY', name: 'Legacy' })
        .returning({ id: projects.id });
      await db.insert(projectMembers).values([
        {
          projectId: legacy.id,
          workspaceId,
          userId: owner.id,
          role: 'project_admin',
        },
        {
          projectId: legacy.id,
          workspaceId,
          userId: dev.id,
          role: 'developer',
        },
      ]);
      const general = await defaultChannel(owner);
      // Give the existing channel a non-zero history, so the backfill check
      // below cannot pass with the default last_read_seq = 0.
      const ownerTab = await socketOf(owner);
      const seeded = await sent(ownerTab, general.id, 'History before join');
      expect(seeded.seq).not.toBe('0');
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, general.id),
            eq(conversationMembers.userId, dev.id),
          ),
        );

      // A read of a project without the default channel returns nothing and
      // changes nothing (ADR-0013: GET does not write).
      const empty = await http(owner).get(channelsPath(legacy.id)).expect(200);
      expect(empty.body).toEqual([]);
      expect(
        await db
          .select({ id: conversations.id })
          .from(conversations)
          .where(eq(conversations.projectId, legacy.id)),
      ).toEqual([]);
      expect(await channelMemberIds(general.id)).not.toContain(dev.id);

      // Tabs are already open on the running instance before the missing
      // channel appears.
      const devTab = await socketOf(dev);

      // Startup backfill (called from main.ts after init and before listening)
      // on another instance creates the default channel of the legacy project
      // and fills the missing member.
      const starting = await initInstance();
      const channelsService = starting.get(ChannelsService);
      await channelsService.backfillDefaultChannels();
      // Second run is idempotent.
      await channelsService.backfillDefaultChannels();

      const response = await http(owner)
        .get(channelsPath(legacy.id))
        .expect(200);
      const channels = response.body as ChannelBody[];
      expect(channels).toHaveLength(1);
      expect(channels[0]).toMatchObject({
        workspaceId,
        projectId: legacy.id,
        name: 'Обсуждения',
        isPrivate: false,
        isMember: true,
      });
      expect(await channelMemberIds(channels[0].id)).toEqual(
        [owner.id, dev.id].sort(),
      );
      expect(await channelMemberIds(general.id)).toContain(dev.id);
      // Backfilled members start as having read everything up to last_seq.
      const backfilled = await db
        .select({
          conversationId: conversationMembers.conversationId,
          lastReadSeq: conversationMembers.lastReadSeq,
          lastSeq: conversations.lastSeq,
        })
        .from(conversationMembers)
        .innerJoin(
          conversations,
          eq(conversations.id, conversationMembers.conversationId),
        )
        .where(
          and(
            eq(conversationMembers.userId, dev.id),
            inArray(conversationMembers.conversationId, [
              general.id,
              channels[0].id,
            ]),
          ),
        );
      expect(backfilled).toHaveLength(2);
      const byConversation = new Map(
        backfilled.map((row) => [row.conversationId, row]),
      );
      // The restored empty channel keeps zero; the existing channel gets the
      // message's non-zero seq, not the column default.
      expect(byConversation.get(channels[0].id)).toEqual({
        conversationId: channels[0].id,
        lastReadSeq: '0',
        lastSeq: '0',
      });
      expect(byConversation.get(general.id)).toEqual({
        conversationId: general.id,
        lastReadSeq: seeded.seq,
        lastSeq: seeded.seq,
      });
      // The restored channel subscribes the already open tabs through Redis.
      await waitForSocketToJoin(first, ownerTab, `chat:${channels[0].id}`);
      await waitForSocketToJoin(first, devTab, `chat:${channels[0].id}`);
      const message = await sent(devTab, channels[0].id, 'Hello, Legacy');
      expect(await ownerTab.waitFor('message:new')).toEqual(message);
    });

    it('is added by the migration to a project that existed before it', async () => {
      // Replay all migrations in a temporary schema up to the channel
      // migration, seed a project as it looked before KAN-106 and commit it,
      // then apply the channel migration in its own transaction: the old enum
      // type is already committed, as on a real upgrade.
      const schema = `migration_${randomUUID().replaceAll('-', '')}`;
      const legacy = {
        userId: randomUUID(),
        workspaceId: randomUUID(),
        projectId: randomUUID(),
      };
      const channelMigration = '20261217132345_project_channels';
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

      await db.execute(sql.raw(`CREATE SCHEMA "${schema}"`));
      try {
        await db.transaction(async (tx) => {
          await tx.execute(
            sql`SET LOCAL search_path TO ${sql.identifier(schema)}`,
          );
          for (const name of names.filter((name) => name < channelMigration)) {
            for (const statement of await statements(name)) {
              await tx.execute(sql.raw(statement));
            }
          }
          await tx.insert(users).values({
            id: legacy.userId,
            email: `legacy-${randomUUID()}@example.test`,
            name: 'Legacy Owner',
            passwordHash: null,
          });
          await tx
            .insert(workspaces)
            .values({ id: legacy.workspaceId, name: 'Legacy team' });
          await tx.insert(workspaceMembers).values({
            workspaceId: legacy.workspaceId,
            userId: legacy.userId,
            role: 'owner',
          });
          // Raw SQL: the Drizzle model has the later projects.key column,
          // which this pre-KAN-122 schema does not have yet.
          await tx.execute(
            sql`insert into projects (id, workspace_id, name) values (${legacy.projectId}, ${legacy.workspaceId}, 'Legacy project')`,
          );
          await tx.insert(projectMembers).values({
            projectId: legacy.projectId,
            workspaceId: legacy.workspaceId,
            userId: legacy.userId,
            role: 'project_admin',
          });
        });

        await db.transaction(async (tx) => {
          await tx.execute(
            sql`SET LOCAL search_path TO ${sql.identifier(schema)}`,
          );
          for (const statement of await statements(channelMigration)) {
            await tx.execute(sql.raw(statement));
          }

          const rows = await tx
            .select({
              id: conversations.id,
              name: conversations.name,
              isPrivate: conversations.isPrivate,
            })
            .from(conversations)
            .where(eq(conversations.projectId, legacy.projectId));
          expect(rows).toEqual([
            { id: expect.any(String), name: 'Обсуждения', isPrivate: false },
          ]);
          const members = await tx
            .select({ userId: conversationMembers.userId })
            .from(conversationMembers)
            .where(eq(conversationMembers.conversationId, rows[0].id));
          expect(members).toEqual([{ userId: legacy.userId }]);
        });
      } finally {
        await db.execute(sql.raw(`DROP SCHEMA "${schema}" CASCADE`));
      }
    });
  });

  describe('POST /workspaces/:id/projects/:projectId/channels', () => {
    it('creates an open channel for every project member and trims its name', async () => {
      const channel = await createChannel(owner, { name: '  News  ' });

      expect(channel).toMatchObject({
        workspaceId,
        projectId,
        name: 'News',
        isPrivate: false,
        isMember: true,
        lastChangeSeq: '0',
        lastMessageAt: null,
      });
      expect(await channelMemberIds(channel.id)).toEqual(
        [owner.id, lead.id, dev.id].sort(),
      );
      const list = await http(dev).get(channelsPath()).expect(200);
      expect((list.body as ChannelBody[]).map((c) => c.name)).toEqual([
        'Обсуждения',
        'News',
      ]);
    });

    it('creates a closed channel with only its creator; other Admins see its card without membership', async () => {
      const channel = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });

      expect(channel).toMatchObject({
        name: 'Secret',
        isPrivate: true,
        isMember: true,
      });
      expect(await channelMemberIds(channel.id)).toEqual([lead.id]);
      // The other Project Admin: sees the name and card, is not in it.
      const ownerList = await http(owner).get(channelsPath()).expect(200);
      expect(
        (ownerList.body as ChannelBody[]).map((c) => [
          c.name,
          c.isPrivate,
          c.isMember,
        ]),
      ).toEqual([
        ['Обсуждения', false, true],
        ['Secret', true, false],
      ]);
      const ownerCard = await http(owner)
        .get(channelPath(channel.id))
        .expect(200);
      expect(ownerCard.body).toMatchObject({
        name: 'Secret',
        isPrivate: true,
        isMember: false,
      });
      // A Developer who is not in it: missing for them.
      const devList = await http(dev).get(channelsPath()).expect(200);
      expect((devList.body as ChannelBody[]).map((c) => c.name)).toEqual([
        'Обсуждения',
      ]);
      await http(dev).get(channelPath(channel.id)).expect(404);
    });

    it('lets only a Project Admin create channels', async () => {
      await http(dev)
        .post(channelsPath())
        .send({ name: 'Dev channel' })
        .expect(403);
      // A workspace Admin who has not joined the project.
      await http(admin)
        .post(channelsPath())
        .send({ name: 'Admin channel' })
        .expect(403);
      // A workspace Member who is not in the project, and a stranger.
      await http(outsider)
        .post(channelsPath())
        .send({ name: 'Outsider channel' })
        .expect(404);
      await http(stranger)
        .post(channelsPath())
        .send({ name: 'Stranger channel' })
        .expect(404);

      const list = await http(owner).get(channelsPath()).expect(200);
      expect(list.body).toHaveLength(1);
    });

    it('validates the name: required, 1–100 after trim, no NUL', async () => {
      for (const body of [
        {},
        { name: '   ' },
        { name: 'a'.repeat(101) },
        { name: 'a\u0000b' },
      ]) {
        const response = await http(owner)
          .post(channelsPath())
          .send(body)
          .expect(400);
        expect(response.body).toMatchObject({ errorCode: 'validation_failed' });
      }
    });

    it('answers 409 channel_name_taken for a repeated name in any case, public or private', async () => {
      await createChannel(owner, { name: 'General' });

      const duplicate = await http(owner)
        .post(channelsPath())
        .send({ name: 'general', isPrivate: true })
        .expect(409);
      expect(duplicate.body).toMatchObject({
        errorCode: 'channel_name_taken',
      });
      // The default channel shares the same namespace too.
      const defaultName = await http(owner)
        .post(channelsPath())
        .send({ name: 'обсуждения' })
        .expect(409);
      expect(defaultName.body).toMatchObject({
        errorCode: 'channel_name_taken',
      });
    });

    it('allows the same channel name in another project', async () => {
      await createChannel(owner, { name: 'General' });
      const other = await createProject({ name: 'Other' });
      const secondChannel = await createChannel(
        owner,
        { name: 'General' },
        other,
      );

      expect(secondChannel.projectId).toBe(other);
      const list = await http(owner).get(channelsPath(other)).expect(200);
      expect((list.body as ChannelBody[]).map((c) => c.name)).toEqual([
        'Обсуждения',
        'General',
      ]);
    });

    it.each([
      [
        'a non-UUID project id',
        `/api/workspaces/${MISSING_ID}/projects/nope/channels`,
      ],
      [
        'a missing project',
        `/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels`,
      ],
    ])('answers 400 for %s', async (_, path) => {
      const expected = path.includes('nope') ? 400 : 404;
      await http(owner).post(path).send({ name: 'X' }).expect(expected);
    });
  });

  describe('GET channels of a project and a channel card', () => {
    it('keeps a project and its channels out of reach of another project or workspace member', async () => {
      const other = await createProject({
        name: 'Other',
        members: [{ userId: outsider.id, role: 'developer' }],
      });
      const otherChannel = await createChannel(
        owner,
        { name: 'Other channel' },
        other,
      );

      // Another project's member: the project of the channel is invisible.
      await http(outsider).get(channelsPath()).expect(404);
      await http(outsider).get(channelPath(otherChannel.id)).expect(404);
      // A workspace Admin not in the project: list and card are 403.
      await http(admin).get(channelsPath()).expect(403);
      await http(admin)
        .get(channelPath((await defaultChannel(owner)).id))
        .expect(403);
      // A workspace Member not in the project, and a stranger: 404.
      await http(admin).get(channelsPath(other)).expect(403);
      await http(outsider).get(channelsPath()).expect(404);
      await http(stranger).get(channelsPath()).expect(404);
      // A channel card is not found through another project's path.
      await http(owner).get(channelPath(otherChannel.id)).expect(404);
    });

    it('answers 404 for a missing channel and 400 for bad ids', async () => {
      await http(owner).get(channelPath(MISSING_ID)).expect(404);
      await http(owner)
        .get(`/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels`)
        .expect(404);
      await http(owner)
        .get(`/api/workspaces/${MISSING_ID}/projects/nope/channels`)
        .expect(400);
    });
  });

  describe('POST …/channels/:channelId/join', () => {
    it('lets a Project Admin join a closed channel, records and broadcasts «X присоединился»', async () => {
      const channel = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      const leadTab = await socketOf(lead, second);
      const ownerTab = await socketOf(owner);
      await history(owner, channel.id).expect(404);

      const response = await http(owner)
        .post(`${channelPath(channel.id)}/join`)
        .expect(200);

      expect(response.body).toMatchObject({
        id: channel.id,
        name: 'Secret',
        isPrivate: true,
        isMember: true,
        lastChangeSeq: '1',
      });
      expect(response.body.lastMessageAt).toEqual(expect.any(String));
      expect(await channelMemberIds(channel.id)).toEqual(
        [lead.id, owner.id].sort(),
      );
      const systemMessage = await leadTab.waitFor('message:new');
      expect(systemMessage).toMatchObject({
        conversationId: channel.id,
        seq: '1',
        changeSeq: '1',
        kind: 'system',
        userId: null,
        text: 'Olga Owner присоединился',
      });
      // The joining Project Admin is in the room too and sees it in history
      // and sync.
      expect(await ownerTab.waitFor('message:new')).toEqual(systemMessage);
      const page = await history(owner, channel.id).expect(200);
      expect(page.body).toMatchObject({
        messages: [systemMessage],
        lastChangeSeq: '1',
      });
      const sync = (await ownerTab.emitWithAck('message:sync', {
        conversationId: channel.id,
        afterChangeSeq: null,
      })) as {
        ok: true;
        messages: MessageBody[];
        lastChangeSeq: string;
      };
      expect(sync).toMatchObject({
        ok: true,
        messages: [systemMessage],
        lastChangeSeq: '1',
      });
    });

    it('answers 409 already_channel_member on a second join', async () => {
      const channel = await createChannel(owner, {
        name: 'Own',
        isPrivate: true,
      });

      const response = await http(owner)
        .post(`${channelPath(channel.id)}/join`)
        .expect(409);

      expect(response.body).toMatchObject({
        errorCode: 'already_channel_member',
      });
    });

    it('answers 404 to a Developer who is not in the closed channel', async () => {
      const channel = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      const devTab = await socketOf(dev, second);

      await http(dev)
        .post(`${channelPath(channel.id)}/join`)
        .expect(404);

      expect(await channelMemberIds(channel.id)).toEqual([lead.id]);
      const page = await history(lead, channel.id).expect(200);
      expect(page.body.messages).toEqual([]);
      await settle();
      expect(devTab.received('message:new')).toEqual([]);
    });

    it('answers 403 to a workspace Admin not in the project and 404 to an outsider', async () => {
      const channel = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });

      await http(admin)
        .post(`${channelPath(channel.id)}/join`)
        .expect(403);
      await http(outsider)
        .post(`${channelPath(channel.id)}/join`)
        .expect(404);
      await http(stranger)
        .post(`${channelPath(channel.id)}/join`)
        .expect(404);
    });

    it('answers 400 for an open channel and 404 for a missing one', async () => {
      const open = await defaultChannel(owner);

      await http(owner)
        .post(`${channelPath(open.id)}/join`)
        .expect(400);
      await http(owner)
        .post(`${channelPath(MISSING_ID)}/join`)
        .expect(404);
    });
  });

  describe('closed channel members: invitation and exclusion', () => {
    it('lets a Project Admin invite a project member, broadcasts the system message and gives access', async () => {
      const channel = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      const leadTab = await socketOf(lead, second);
      const devTab = await socketOf(dev, second);

      const response = await http(owner)
        .post(`${channelPath(channel.id)}/members`)
        .send({ userId: dev.id })
        .expect(201);

      expect(response.body).toEqual({
        userId: dev.id,
        name: 'Denis Dev',
        joinedAt: expect.any(String),
      });
      const systemMessage = await leadTab.waitFor('message:new');
      expect(systemMessage).toMatchObject({
        conversationId: channel.id,
        kind: 'system',
        userId: null,
        text: 'Denis Dev присоединился',
      });
      // The invited user's open socket is moved into the room before the event.
      expect(await devTab.waitFor('message:new')).toEqual(systemMessage);
      expect(await channelMemberIds(channel.id)).toEqual(
        [lead.id, dev.id].sort(),
      );
      // Now the Developer sees the card, history and can send.
      await http(dev).get(channelPath(channel.id)).expect(200);
      const page = await history(dev, channel.id).expect(200);
      expect(page.body.messages).toEqual([systemMessage]);
      const userMessage = await sent(devTab, channel.id, 'Hello, Secret');
      expect(await leadTab.waitFor('message:new', 2)).toEqual(userMessage);

      // A second invitation is a conflict.
      const conflict = await http(owner)
        .post(`${channelPath(channel.id)}/members`)
        .send({ userId: dev.id })
        .expect(409);
      expect(conflict.body).toMatchObject({
        errorCode: 'already_channel_member',
      });
    });

    it('rejects an invitation by a Developer, an outsider, or to an open channel', async () => {
      const channel = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      const open = await defaultChannel(owner);

      await http(dev)
        .post(`${channelPath(channel.id)}/members`)
        .send({ userId: owner.id })
        .expect(403);
      await http(admin)
        .post(`${channelPath(channel.id)}/members`)
        .send({ userId: dev.id })
        .expect(403);
      // Not a member of the project.
      await http(owner)
        .post(`${channelPath(channel.id)}/members`)
        .send({ userId: outsider.id })
        .expect(404);
      // An open channel already has every project member.
      await http(owner)
        .post(`${channelPath(open.id)}/members`)
        .send({ userId: dev.id })
        .expect(400);
      // A missing channel.
      await http(owner)
        .post(`${channelPath(MISSING_ID)}/members`)
        .send({ userId: dev.id })
        .expect(404);
    });

    it('lets a Project Admin exclude a member: the channel closes to them and their sockets leave', async () => {
      const channel = await createChannel(owner, {
        name: 'Secret',
        isPrivate: true,
      });
      await http(owner)
        .post(`${channelPath(channel.id)}/members`)
        .send({ userId: dev.id })
        .expect(201);
      const ownerTab = await socketOf(owner);
      const devTab = await socketOf(dev, second);
      // The dev socket is in the room before the exclusion.
      const before = await sent(ownerTab, channel.id, 'Before removal');
      expect(await devTab.waitFor('message:new')).toEqual(before);

      await http(owner)
        .delete(`${channelPath(channel.id)}/members/${dev.id}`)
        .expect(204);

      const excluded = await ownerTab.waitFor('message:new');
      expect(excluded).toMatchObject({
        kind: 'system',
        userId: null,
        text: 'Denis Dev исключён из канала',
      });
      expect(await channelMemberIds(channel.id)).toEqual([owner.id]);
      // The channel stays and keeps its history.
      const page = await history(owner, channel.id).expect(200);
      expect(page.body.messages.map((m: MessageBody) => m.text)).toEqual([
        'Denis Dev присоединился',
        'Before removal',
        'Denis Dev исключён из канала',
      ]);
      // The excluded Developer loses the card, list entry, history and sending.
      await http(dev).get(channelPath(channel.id)).expect(404);
      const list = await http(dev).get(channelsPath()).expect(200);
      expect((list.body as ChannelBody[]).map((c) => c.name)).toEqual([
        'Обсуждения',
      ]);
      await history(dev, channel.id).expect(404);
      expect(await send(devTab, channel.id, 'After removal')).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(
        await devTab.emitWithAck('message:sync', {
          conversationId: channel.id,
          afterChangeSeq: null,
        }),
      ).toEqual({ ok: false, error: 'not_found' });
      // The system message and later messages do not reach the excluded socket.
      await sent(ownerTab, channel.id, 'After the system message');
      await settle();
      const received = devTab.received('message:new') as MessageBody[];
      expect(received.map((m) => m.text)).toEqual(['Before removal']);
      // Removing again is 404.
      await http(owner)
        .delete(`${channelPath(channel.id)}/members/${dev.id}`)
        .expect(404);
    });

    it('lets a Project Admin leave themselves; an empty closed channel stays and can be joined again', async () => {
      const channel = await createChannel(lead, {
        name: 'Solo',
        isPrivate: true,
      });

      await http(lead)
        .delete(`${channelPath(channel.id)}/members/${lead.id}`)
        .expect(204);

      expect(await channelMemberIds(channel.id)).toEqual([]);
      // The channel still exists for the other Project Admin.
      const card = await http(owner).get(channelPath(channel.id)).expect(200);
      expect(card.body).toMatchObject({ isMember: false, isPrivate: true });
      const page = await history(owner, channel.id).expect(404);
      expect(page.status).toBe(404);
      // The other Project Admin can join it again.
      await http(owner)
        .post(`${channelPath(channel.id)}/join`)
        .expect(200);
      expect(await channelMemberIds(channel.id)).toEqual([owner.id]);
    });

    it('rejects member changes on an open channel and by a Developer', async () => {
      const open = await defaultChannel(owner);
      const closed = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });

      await http(owner)
        .delete(`${channelPath(open.id)}/members/${dev.id}`)
        .expect(400);
      await http(dev)
        .delete(`${channelPath(closed.id)}/members/${lead.id}`)
        .expect(403);
      await http(admin)
        .delete(`${channelPath(closed.id)}/members/${lead.id}`)
        .expect(403);
      await http(owner)
        .delete(`${channelPath(closed.id)}/members/${outsider.id}`)
        .expect(404);
      await http(owner)
        .delete(`${channelPath(MISSING_ID)}/members/${lead.id}`)
        .expect(404);
    });
  });

  describe('messages in channels', () => {
    it('delivers a public channel message to every project member, also on another instance', async () => {
      const channel = await defaultChannel(owner);
      const ownerTab = await socketOf(owner);
      const leadTab = await socketOf(lead, second);
      const devTab = await socketOf(dev, second);
      const adminTab = await socketOf(admin);
      const outsiderTab = await socketOf(outsider);
      const strangerTab = await socketOf(stranger);

      const message = await sent(devTab, channel.id, '  Hello, team  ');

      expect(message).toMatchObject({
        conversationId: channel.id,
        seq: '1',
        changeSeq: '1',
        kind: 'user',
        userId: dev.id,
        text: 'Hello, team',
      });
      expect(await ownerTab.waitFor('message:new')).toEqual(message);
      expect(await leadTab.waitFor('message:new')).toEqual(message);
      await settle();
      expect(adminTab.received('message:new')).toEqual([]);
      expect(outsiderTab.received('message:new')).toEqual([]);
      expect(strangerTab.received('message:new')).toEqual([]);
      const page = await history(lead, channel.id).expect(200);
      expect(page.body).toMatchObject({
        messages: [message],
        hasMore: false,
        lastChangeSeq: '1',
      });
    });

    it('lets only members of a closed channel read and send in it', async () => {
      const channel = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      const leadTab = await socketOf(lead, second);
      const ownerTab = await socketOf(owner);
      const devTab = await socketOf(dev, second);
      await settle();

      // No membership: no history, no sync, no sending — also not for the
      // Project Admin who sees the channel card.
      await history(owner, channel.id).expect(404);
      await history(dev, channel.id).expect(404);
      await history(admin, channel.id).expect(404);
      await history(stranger, channel.id).expect(404);
      expect(await send(ownerTab, channel.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(await send(devTab, channel.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
      expect(
        await ownerTab.emitWithAck('message:sync', {
          conversationId: channel.id,
          afterChangeSeq: null,
        }),
      ).toEqual({ ok: false, error: 'not_found' });

      const secret = await sent(leadTab, channel.id, 'Only members');
      await settle();
      expect(ownerTab.received('message:new')).toEqual([]);
      expect(devTab.received('message:new')).toEqual([]);
      await history(owner, channel.id).expect(404);

      // After joining, the Project Admin reads and sends.
      await http(owner)
        .post(`${channelPath(channel.id)}/join`)
        .expect(200);
      const joined = await ownerTab.waitFor('message:new');
      expect(joined).toMatchObject({
        kind: 'system',
        text: 'Olga Owner присоединился',
      });
      const afterJoin = await sent(ownerTab, channel.id, 'Now I can write');
      expect(await leadTab.waitFor('message:new', 2)).toEqual(afterJoin);
      expect(await history(owner, channel.id).expect(200)).toMatchObject({
        body: {
          messages: [
            { text: 'Only members', kind: 'user' },
            { text: 'Olga Owner присоединился', kind: 'system' },
            { text: 'Now I can write', kind: 'user' },
          ],
        },
      });
      expect(secret.kind).toBe('user');
    });
  });

  describe('project membership keeps channels in sync', () => {
    it('adds a new project member to every open channel and joins their sockets', async () => {
      const general = await defaultChannel(owner);
      const news = await createChannel(owner, { name: 'News' });
      const secret = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      const ownerTab = await socketOf(owner);
      const leadTab = await socketOf(lead, second);
      const outsiderTab = await socketOf(outsider, second);

      await http(owner)
        .post(`/api/workspaces/${workspaceId}/projects/${projectId}/members`)
        .send({ userId: outsider.id, role: 'developer' })
        .expect(201);

      expect(await channelMemberIds(general.id)).toContain(outsider.id);
      expect(await channelMemberIds(news.id)).toContain(outsider.id);
      expect(await channelMemberIds(secret.id)).not.toContain(outsider.id);
      const list = await http(outsider).get(channelsPath()).expect(200);
      expect((list.body as ChannelBody[]).map((c) => c.name)).toEqual([
        'Обсуждения',
        'News',
      ]);
      // The new member's open socket is in the public channel rooms.
      const generalMessage = await sent(ownerTab, general.id, 'Welcome');
      expect(await outsiderTab.waitFor('message:new')).toEqual(generalMessage);
      const newsMessage = await sent(ownerTab, news.id, 'News too');
      expect(await outsiderTab.waitFor('message:new', 2)).toEqual(newsMessage);
      // But not in the closed channel's room.
      await sent(leadTab, secret.id, 'Secret');
      await settle();
      expect(
        (outsiderTab.received('message:new') as MessageBody[]).map(
          (m) => m.text,
        ),
      ).toEqual(['Welcome', 'News too']);
    });

    it('removes a project member from every channel and their sockets from the rooms', async () => {
      const general = await defaultChannel(owner);
      const secret = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      await http(owner)
        .post(`${channelPath(secret.id)}/members`)
        .send({ userId: dev.id })
        .expect(201);
      const ownerTab = await socketOf(owner);
      const leadTab = await socketOf(lead, second);
      const devTab = await socketOf(dev, second);
      await settle();

      const first = await sent(ownerTab, general.id, 'Before removal');
      expect(await devTab.waitFor('message:new')).toEqual(first);

      await http(owner)
        .delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/members/${dev.id}`,
        )
        .expect(204);

      const [projectRow] = await db
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.projectId, projectId),
            eq(projectMembers.userId, dev.id),
          ),
        );
      expect(projectRow).toBeUndefined();
      const remaining = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.userId, dev.id),
            inArray(conversationMembers.conversationId, [
              general.id,
              secret.id,
            ]),
          ),
        );
      expect(remaining).toEqual([]);
      // The Developer lost the project: channels, history and sending are 404.
      await http(dev).get(channelsPath()).expect(404);
      await history(dev, general.id).expect(404);
      await history(dev, secret.id).expect(404);
      expect(await send(devTab, general.id)).toEqual({
        ok: false,
        error: 'not_found',
      });
      // Their open socket gets no new messages in either channel.
      const publicAfter = await sent(ownerTab, general.id, 'After removal');
      expect(await leadTab.waitFor('message:new', 2)).toEqual(publicAfter);
      await sent(leadTab, secret.id, 'Secret after removal');
      await settle();
      expect(
        (devTab.received('message:new') as MessageBody[]).map((m) => m.text),
      ).toEqual(['Before removal']);
    });

    it('removes a project member from open channel rooms even without a conversation_members row', async () => {
      const general = await defaultChannel(owner);
      // The old API added the member after the migration: no row in the
      // existing open channel, but the user is in its room by project membership.
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, general.id),
            eq(conversationMembers.userId, dev.id),
          ),
        );
      const ownerTab = await socketOf(owner);
      const leadTab = await socketOf(lead, second);
      const devTab = await socketOf(dev, second);
      await settle();

      const before = await sent(ownerTab, general.id, 'Before removal');
      expect(await devTab.waitFor('message:new')).toEqual(before);

      await http(owner)
        .delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/members/${dev.id}`,
        )
        .expect(204);

      await waitForSocketToLeave(second, devTab, `chat:${general.id}`);
      await sent(ownerTab, general.id, 'After removal');
      const control = await sent(ownerTab, general.id, 'Control message');
      expect(await leadTab.waitFor('message:new', 3)).toEqual(control);
      expect(
        (leadTab.received('message:new') as MessageBody[]).map((m) => m.text),
      ).toEqual(['Before removal', 'After removal', 'Control message']);
      expect(
        (devTab.received('message:new') as MessageBody[]).map((m) => m.text),
      ).toEqual(['Before removal']);
    });

    it('removes a Project Admin who leaves the project themselves from every channel and room', async () => {
      const general = await defaultChannel(owner);
      const secret = await createChannel(lead, {
        name: 'Secret',
        isPrivate: true,
      });
      const ownerTab = await socketOf(owner);
      const leadTab = await socketOf(lead, second);
      await settle();

      await http(lead)
        .delete(
          `/api/workspaces/${workspaceId}/projects/${projectId}/members/${lead.id}`,
        )
        .expect(204);

      await http(lead).get(channelsPath()).expect(404);
      await history(lead, general.id).expect(404);
      await history(lead, secret.id).expect(404);
      const remaining = await db
        .select({ conversationId: conversationMembers.conversationId })
        .from(conversationMembers)
        .where(
          and(
            eq(conversationMembers.userId, lead.id),
            inArray(conversationMembers.conversationId, [
              general.id,
              secret.id,
            ]),
          ),
        );
      expect(remaining).toEqual([]);
      await sent(ownerTab, general.id, 'After project leave');
      await settle();
      expect(leadTab.received('message:new')).toEqual([]);
    });

    it('takes a member removed from the workspace out of the project channel rooms', async () => {
      const general = await defaultChannel(owner);
      const ownerTab = await socketOf(owner);
      const devTab = await socketOf(dev, second);
      await settle();

      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${dev.id}`)
        .expect(204);

      const rows = await db
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, general.id));
      expect(rows.map((row) => row.userId)).not.toContain(dev.id);
      await history(dev, general.id).expect(404);
      await sent(ownerTab, general.id, 'After workspace removal');
      await settle();
      expect(devTab.received('message:new')).toEqual([]);
    });

    it('takes a workspace member out of open channel rooms even without a conversation_members row', async () => {
      const general = await defaultChannel(owner);
      await db
        .delete(conversationMembers)
        .where(
          and(
            eq(conversationMembers.conversationId, general.id),
            eq(conversationMembers.userId, dev.id),
          ),
        );
      const ownerTab = await socketOf(owner);
      const leadTab = await socketOf(lead, second);
      const devTab = await socketOf(dev, second);
      await settle();

      const before = await sent(
        ownerTab,
        general.id,
        'Before workspace removal',
      );
      expect(await devTab.waitFor('message:new')).toEqual(before);

      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${dev.id}`)
        .expect(204);

      await waitForSocketToLeave(second, devTab, `chat:${general.id}`);
      await sent(ownerTab, general.id, 'After workspace removal');
      const control = await sent(ownerTab, general.id, 'Control message');
      expect(await leadTab.waitFor('message:new', 3)).toEqual(control);
      expect(
        (leadTab.received('message:new') as MessageBody[]).map((m) => m.text),
      ).toEqual([
        'Before workspace removal',
        'After workspace removal',
        'Control message',
      ]);
      expect(
        (devTab.received('message:new') as MessageBody[]).map((m) => m.text),
      ).toEqual(['Before workspace removal']);
    });

    it('takes a member who leaves the workspace themselves out of the project channel rooms', async () => {
      const general = await defaultChannel(owner);
      const ownerTab = await socketOf(owner);
      const devTab = await socketOf(dev, second);
      await settle();

      await http(dev).post(`/api/workspaces/${workspaceId}/leave`).expect(204);

      const rows = await db
        .select({ userId: conversationMembers.userId })
        .from(conversationMembers)
        .where(eq(conversationMembers.conversationId, general.id));
      expect(rows.map((row) => row.userId)).not.toContain(dev.id);
      await history(dev, general.id).expect(404);
      await sent(ownerTab, general.id, 'After workspace leave');
      await settle();
      expect(devTab.received('message:new')).toEqual([]);
    });
  });

  // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
  it.each([
    ['post', `/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels`],
    [
      'post',
      `/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels/${MISSING_ID}/join`,
    ],
    [
      'post',
      `/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels/${MISSING_ID}/members`,
    ],
    [
      'delete',
      `/api/workspaces/${MISSING_ID}/projects/${MISSING_ID}/channels/${MISSING_ID}/members/${MISSING_ID}`,
    ],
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

    const channelsOp =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/channels'];
    expect(json(channelsOp.get.responses['200'])).toEqual(arrayOf('Channel'));
    expect(json(channelsOp.post.requestBody)).toEqual(
      ref('CreateChannelRequest'),
    );
    expect(json(channelsOp.post.responses['201'])).toEqual(ref('Channel'));
    expect(json(channelsOp.post.responses['409'])).toEqual(
      ref('ErrorResponse'),
    );

    const channelOp =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/channels/{channelId}'
      ];
    expect(json(channelOp.get.responses['200'])).toEqual(ref('Channel'));

    const joinOp =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/channels/{channelId}/join'
      ];
    expect(json(joinOp.post.responses['200'])).toEqual(ref('Channel'));
    expect(json(joinOp.post.responses['409'])).toEqual(ref('ErrorResponse'));

    const membersOp =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/channels/{channelId}/members'
      ];
    expect(json(membersOp.post.requestBody)).toEqual(
      ref('AddChannelMemberRequest'),
    );
    expect(json(membersOp.post.responses['201'])).toEqual(ref('ChannelMember'));
    expect(json(membersOp.post.responses['409'])).toEqual(ref('ErrorResponse'));

    const memberOp =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/channels/{channelId}/members/{userId}'
      ];
    expect(memberOp.delete.responses['204']).toBeDefined();

    for (const operation of [
      channelsOp.get,
      channelsOp.post,
      channelOp.get,
      joinOp.post,
      membersOp.post,
      memberOp.delete,
    ]) {
      expect(json(operation.responses['400'])).toEqual(
        ref('BadRequestResponse'),
      );
      expect(json(operation.responses['401'])).toEqual(ref('ErrorResponse'));
      expect(operation.responses['404']).toBeDefined();
    }
    expect(doc.components.schemas.ErrorCode.enum).toContain(
      'channel_name_taken',
    );
    expect(doc.components.schemas.ErrorCode.enum).toContain(
      'already_channel_member',
    );
    expect(doc.components.schemas.Message.properties.kind.enum).toEqual([
      'user',
      'system',
      'integration',
    ]);
  });
});
