import { HttpException, Logger } from '@nestjs/common';
import { DrizzleQueryError, type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { DatabaseError } from 'pg';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { Database } from '../database/database.js';
import type { RealtimeRooms } from '../realtime/realtime-rooms.js';
import type { WorkspaceRole } from '../workspaces/workspaces.schema.js';
import {
  BACKFILL_RETRY_MS,
  BACKFILL_STARTUP_BUDGET_MS,
  ChannelsService,
  DEFAULT_CHANNEL_NAME,
  ROOM_RECONCILE_RETRY_MS,
} from './channels.service.js';
import type { MessagesService } from './messages.service.js';

// The database is fake (test/fake-database.ts): what the queries find and the
// unique index are checked against real PostgreSQL in
// test/channels.e2e-spec.ts. Here — the answer the service picks from the rows
// it gets, what it writes and which sockets it moves.
describe('ChannelsService', () => {
  const me = 'user-me';
  const other = 'user-other';
  const workspaceId = 'ws-1';
  const projectId = 'pr-1';
  const channelId = 'ch-1';
  const workspace = { id: workspaceId, name: 'Dev team' };
  const project = { id: projectId, name: 'Site', description: '' };
  const createdAt = new Date('2026-12-01T10:00:00Z');
  const channelRow = (overrides: object = {}) => ({
    id: channelId,
    workspaceId,
    projectId,
    name: 'General',
    isPrivate: true,
    lastSeq: '0',
    lastMessageAt: null,
    createdAt,
    ...overrides,
  });
  const systemMessage = (text = 'Ann присоединился', seq = '1') => ({
    id: `m-${seq}`,
    conversationId: channelId,
    seq,
    changeSeq: seq,
    clientId: '00000000-0000-4000-8000-000000000001',
    kind: 'system' as const,
    userId: null,
    text,
    createdAt: '2026-12-01T12:00:00.000Z',
  });
  const signedInAs = (role: WorkspaceRole) => [[workspace], [{ role }]];
  const access = (
    workspaceRole: WorkspaceRole,
    projectRole: 'project_admin' | 'developer' | null,
  ) => [{ ...project, workspaceRole, projectRole }];

  const addSystemMessage = vi.fn(
    (_tx: unknown, _conversationId: string, text: string) =>
      Promise.resolve(systemMessage(text)),
  );
  const messages = { addSystemMessage };
  const rooms = {
    join: vi.fn(),
    leave: vi.fn(),
    emitNewMessage: vi.fn(),
    clearRoom: vi.fn(),
  };

  let queries: FakeQuery[];
  let transactions: Record<string, string>[];
  let txDb: Database;
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    transactions = fake.transactions;
    txDb = fake.db;
    return new ChannelsService(
      fake.db,
      messages as unknown as MessagesService,
      rooms as unknown as RealtimeRooms,
    );
  }
  const writes = () =>
    queries.filter((query) =>
      ['insert', 'update', 'delete'].includes(query.kind),
    );
  const dialect = new PgDialect();
  const querySql = (query: FakeQuery) => {
    for (const arg of Object.values(query.args)) {
      if (arg && typeof arg === 'object' && 'queryChunks' in arg) {
        return dialect.sqlToQuery(arg as SQL);
      }
    }
    return undefined;
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  async function errorOf(promise: Promise<unknown>) {
    const error: unknown = await promise.then(
      () => undefined,
      (err: unknown) => err,
    );
    if (!(error instanceof HttpException)) throw new Error('No HttpException');
    return { status: error.getStatus(), body: error.getResponse() };
  }

  describe('findAll', () => {
    it('shows a Project Admin every channel, isMember false for a closed one they are not in', async () => {
      const channels = service([
        access('member', 'project_admin'),
        [
          { ...channelRow(), memberUserId: me },
          {
            ...channelRow({
              id: 'ch-2',
              name: 'Secret',
              lastMessageAt: new Date('2026-12-01T11:00:00Z'),
            }),
            memberUserId: null,
          },
          {
            ...channelRow({
              id: 'ch-3',
              name: DEFAULT_CHANNEL_NAME,
              isPrivate: false,
            }),
            memberUserId: null,
          },
        ],
        [
          {
            conversationId: channelId,
            lastReadSeq: '4',
            unreadCount: 2,
            mentionCount: 1,
            firstUnreadSeq: '5',
          },
          {
            conversationId: 'ch-3',
            lastReadSeq: '0',
            unreadCount: 0,
            mentionCount: 0,
            firstUnreadSeq: null,
          },
        ],
      ]);

      const list = await channels.findAll(me, workspaceId, projectId);

      expect(list.map((c) => [c.id, c.isMember, c.isPrivate])).toEqual([
        [channelId, true, true],
        ['ch-2', false, true],
        ['ch-3', true, false],
      ]);
      expect(list[1].lastMessageAt).toBe('2026-12-01T11:00:00.000Z');
      expect(list[0]).toMatchObject({
        lastReadSeq: '4',
        unreadCount: 2,
        mentionCount: 1,
        firstUnreadSeq: '5',
      });
      // A non-member who only sees the closed channel card gets empty counters.
      expect(list[1]).toMatchObject({
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
      });
      expect(transactions).toEqual([
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      ]);
    });

    it('shows a Developer open channels and only the closed ones they are in', async () => {
      const channels = service([
        access('member', 'developer'),
        [
          { ...channelRow(), memberUserId: me },
          {
            ...channelRow({
              id: 'ch-2',
              name: DEFAULT_CHANNEL_NAME,
              isPrivate: false,
            }),
            memberUserId: me,
          },
        ],
        [],
      ]);

      const list = await channels.findAll(me, workspaceId, projectId);

      expect(list.map((c) => [c.id, c.isMember])).toEqual([
        [channelId, true],
        ['ch-2', true],
      ]);
    });

    it('answers 403 to a workspace Owner or Admin who has not joined', async () => {
      const channels = service([access('owner', null)]);

      expect(
        await errorOf(channels.findAll(me, workspaceId, projectId)),
      ).toMatchObject({ status: 403 });
    });

    it('answers 404 when the project is not visible', async () => {
      const channels = service([[]]);

      expect(
        await errorOf(channels.findAll(me, workspaceId, projectId)),
      ).toMatchObject({ status: 404 });
    });

    it('does not write when the project has no default channel yet', async () => {
      const channels = service([access('member', 'project_admin'), []]);

      expect(await channels.findAll(me, workspaceId, projectId)).toEqual([]);
      expect(writes()).toEqual([]);
      expect(rooms.join).not.toHaveBeenCalled();
    });
  });

  describe('findOne', () => {
    it('gives a Project Admin a closed channel card with isMember', async () => {
      const channels = service([
        access('member', 'project_admin'),
        [{ ...channelRow(), memberUserId: null }],
        [],
      ]);

      expect(
        await channels.findOne(me, workspaceId, projectId, channelId),
      ).toMatchObject({
        id: channelId,
        name: 'General',
        isPrivate: true,
        isMember: false,
        lastChangeSeq: '0',
        lastMessageAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
      });
      expect(transactions).toEqual([
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      ]);
    });

    it('answers 404 to a Developer for a closed channel they are not in', async () => {
      const channels = service([
        access('member', 'developer'),
        [{ ...channelRow(), memberUserId: null }],
      ]);

      expect(
        await errorOf(channels.findOne(me, workspaceId, projectId, channelId)),
      ).toMatchObject({ status: 404 });
    });

    it('shows an open channel to a Developer as a member', async () => {
      const channels = service([
        access('member', 'developer'),
        [
          {
            ...channelRow({ isPrivate: false }),
            memberUserId: null,
          },
        ],
        [],
      ]);

      expect(
        await channels.findOne(me, workspaceId, projectId, channelId),
      ).toMatchObject({ isPrivate: false, isMember: true });
    });

    it('answers 404 when the channel is missing', async () => {
      const channels = service([access('member', 'project_admin'), []]);

      expect(
        await errorOf(channels.findOne(me, workspaceId, projectId, channelId)),
      ).toMatchObject({ status: 404 });
    });

    it('answers 403 to a workspace Admin who has not joined', async () => {
      const channels = service([access('admin', null)]);

      expect(
        await errorOf(channels.findOne(me, workspaceId, projectId, channelId)),
      ).toMatchObject({ status: 403 });
    });
  });

  describe('create', () => {
    it('creates an open channel with every project member and joins their rooms', async () => {
      const open = channelRow({ name: 'News', isPrivate: false });
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [open],
        [{ userId: me }, { userId: other }],
        [],
        [{ userId: me }, { userId: other }],
        [{ userId: me }, { userId: other }],
      ]);

      const result = await channels.create(me, workspaceId, projectId, {
        name: 'News',
        isPrivate: false,
      });

      expect(result).toMatchObject({
        id: channelId,
        name: 'News',
        isPrivate: false,
        isMember: true,
      });
      expect(writes().map((query) => query.args.values)).toEqual([
        {
          workspaceId,
          kind: 'channel',
          projectId,
          name: 'News',
          isPrivate: false,
        },
        [
          { conversationId: channelId, userId: me },
          { conversationId: channelId, userId: other },
        ],
      ]);
      expect(rooms.join).toHaveBeenCalledWith([me, other], ['chat:ch-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('takes out a member removed between the project check and the room join', async () => {
      const open = channelRow({ name: 'News', isPrivate: false });
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [open],
        [{ userId: me }, { userId: other }],
        [],
        [{ userId: me }, { userId: other }],
        [{ userId: me }],
        [],
      ]);

      await channels.create(me, workspaceId, projectId, {
        name: 'News',
        isPrivate: false,
      });

      expect(rooms.join).toHaveBeenCalledWith([me, other], ['chat:ch-1']);
      expect(rooms.leave).toHaveBeenCalledWith(other, ['chat:ch-1']);
    });

    it('joins only project members still in the project at the access check', async () => {
      const open = channelRow({ name: 'News', isPrivate: false });
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [open],
        [{ userId: me }, { userId: other }],
        [],
        [{ userId: me }],
        [{ userId: me }],
      ]);

      await channels.create(me, workspaceId, projectId, {
        name: 'News',
        isPrivate: false,
      });

      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('creates a closed channel with its creator as the only member and joins their room', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [],
        [{ id: channelId }],
        [{ id: channelId }],
      ]);

      const result = await channels.create(me, workspaceId, projectId, {
        name: 'General',
        isPrivate: true,
      });

      expect(result).toMatchObject({ isPrivate: true, isMember: true });
      expect(writes().map((query) => query.args.values)).toEqual([
        {
          workspaceId,
          kind: 'channel',
          projectId,
          name: 'General',
          isPrivate: true,
        },
        [{ conversationId: channelId, userId: me }],
      ]);
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('answers 403 to a Developer', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'developer'),
      ]);

      expect(
        await errorOf(
          channels.create(me, workspaceId, projectId, {
            name: 'News',
            isPrivate: false,
          }),
        ),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('answers 403 to a workspace Owner who has not joined the project', async () => {
      const channels = service([...signedInAs('owner'), access('owner', null)]);

      expect(
        await errorOf(
          channels.create(me, workspaceId, projectId, {
            name: 'News',
            isPrivate: false,
          }),
        ),
      ).toMatchObject({ status: 403 });
    });

    it('answers 409 channel_name_taken for a repeated name in any case', async () => {
      const cause = new DatabaseError('duplicate key value', 0, 'error');
      cause.code = '23505';
      cause.constraint = 'conversations_project_name_unique';
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        transaction: () =>
          Promise.reject(new DrizzleQueryError('insert …', [], cause)),
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      expect(
        await errorOf(
          channels.create(me, workspaceId, projectId, {
            name: 'general',
            isPrivate: false,
          }),
        ),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'channel_name_taken' },
      });
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('reserves the default channel name for the startup backfill in any case', async () => {
      for (const name of [DEFAULT_CHANNEL_NAME, 'обсуждения']) {
        const channels = service([
          ...signedInAs('member'),
          access('member', 'project_admin'),
        ]);

        expect(
          await errorOf(
            channels.create(me, workspaceId, projectId, {
              name,
              isPrivate: true,
            }),
          ),
        ).toMatchObject({
          status: 409,
          body: { errorCode: 'channel_name_taken' },
        });
        expect(writes()).toEqual([]);
        expect(rooms.join).not.toHaveBeenCalled();
      }
    });

    it('rejects on any other database error', async () => {
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        transaction: () => Promise.reject(new Error('connection refused')),
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      await expect(
        channels.create(me, workspaceId, projectId, {
          name: 'News',
          isPrivate: false,
        }),
      ).rejects.toThrow('connection refused');
    });
  });

  describe('join', () => {
    it('lets a Project Admin join a closed channel, adds the system message and broadcasts it', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [],
        [],
        [{ name: 'Olga Owner' }],
        [
          {
            conversationId: channelId,
            lastReadSeq: '0',
            unreadCount: 0,
            mentionCount: 0,
            firstUnreadSeq: null,
          },
        ],
        [{ id: channelId }],
        [{ id: channelId }],
      ]);

      const result = await channels.join(me, workspaceId, projectId, channelId);

      expect(result).toMatchObject({
        id: channelId,
        isMember: true,
        lastChangeSeq: '1',
        lastReadSeq: '0',
        unreadCount: 0,
        mentionCount: 0,
        firstUnreadSeq: null,
        lastMessageAt: '2026-12-01T12:00:00.000Z',
      });
      expect(writes().map((query) => query.kind)).toEqual(['insert']);
      expect(addSystemMessage).toHaveBeenCalledWith(
        expect.anything(),
        channelId,
        'Olga Owner присоединился',
      );
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
      expect(rooms.emitNewMessage).toHaveBeenCalledWith(
        channelId,
        systemMessage('Olga Owner присоединился'),
      );
    });

    it('answers 409 already_channel_member when already in', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [{ userId: me }],
      ]);

      expect(
        await errorOf(channels.join(me, workspaceId, projectId, channelId)),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'already_channel_member' },
      });
      expect(addSystemMessage).not.toHaveBeenCalled();
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('answers 409 already_channel_member when another request joins at the same time', async () => {
      const cause = new DatabaseError('duplicate key value', 0, 'error');
      cause.code = '23505';
      cause.constraint = 'conversation_members_pk';
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        transaction: () =>
          Promise.reject(new DrizzleQueryError('insert …', [], cause)),
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      expect(
        await errorOf(channels.join(me, workspaceId, projectId, channelId)),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'already_channel_member' },
      });
      expect(rooms.join).not.toHaveBeenCalled();
      expect(rooms.emitNewMessage).not.toHaveBeenCalled();
    });

    it('answers 404 to a Developer who is not in the closed channel', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'developer'),
        [{ ...channelRow(), memberUserId: null }],
      ]);

      expect(
        await errorOf(channels.join(me, workspaceId, projectId, channelId)),
      ).toMatchObject({ status: 404 });
      expect(rooms.emitNewMessage).not.toHaveBeenCalled();
    });

    it('answers 403 to a Developer who is already a member of the closed channel', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'developer'),
        [{ ...channelRow(), memberUserId: me }],
      ]);

      expect(
        await errorOf(channels.join(me, workspaceId, projectId, channelId)),
      ).toMatchObject({ status: 403 });
      expect(rooms.emitNewMessage).not.toHaveBeenCalled();
    });

    it('answers 400 for an open channel', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow({ isPrivate: false })],
      ]);

      expect(
        await errorOf(channels.join(me, workspaceId, projectId, channelId)),
      ).toMatchObject({ status: 400 });
    });

    it('answers 404 when the channel is missing', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [],
      ]);

      expect(
        await errorOf(channels.join(me, workspaceId, projectId, channelId)),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('addMember', () => {
    const targetId = other;
    const target = { userId: other, name: 'Ann' };
    const joinedAt = new Date('2026-12-01T12:00:00Z');

    it('adds a project member to a closed channel, adds the system message and broadcasts it', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [target],
        [],
        [{ createdAt: joinedAt }],
        [{ id: channelId }],
        [{ id: channelId }],
      ]);

      const result = await channels.addMember(
        me,
        workspaceId,
        projectId,
        channelId,
        targetId,
      );

      expect(result).toEqual({
        userId: other,
        name: 'Ann',
        joinedAt: '2026-12-01T12:00:00.000Z',
      });
      expect(addSystemMessage).toHaveBeenCalledWith(
        expect.anything(),
        channelId,
        'Ann присоединился',
      );
      expect(rooms.join).toHaveBeenCalledWith([other], ['chat:ch-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
      expect(rooms.emitNewMessage).toHaveBeenCalledWith(
        channelId,
        systemMessage('Ann присоединился'),
      );
    });

    it('answers 403 to a Developer', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'developer'),
      ]);

      expect(
        await errorOf(
          channels.addMember(me, workspaceId, projectId, channelId, targetId),
        ),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });

    it('answers 404 when the user is not in the project', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [],
      ]);

      expect(
        await errorOf(
          channels.addMember(me, workspaceId, projectId, channelId, targetId),
        ),
      ).toMatchObject({ status: 404 });
    });

    it('answers 409 already_channel_member when in the channel already', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [target],
        [{ userId: other }],
      ]);

      expect(
        await errorOf(
          channels.addMember(me, workspaceId, projectId, channelId, targetId),
        ),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'already_channel_member' },
      });
    });

    it('answers 409 already_channel_member when another request adds the same user at the same time', async () => {
      const cause = new DatabaseError('duplicate key value', 0, 'error');
      cause.code = '23505';
      cause.constraint = 'conversation_members_pk';
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        transaction: () =>
          Promise.reject(new DrizzleQueryError('insert …', [], cause)),
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      expect(
        await errorOf(
          channels.addMember(me, workspaceId, projectId, channelId, targetId),
        ),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'already_channel_member' },
      });
      expect(rooms.join).not.toHaveBeenCalled();
      expect(rooms.emitNewMessage).not.toHaveBeenCalled();
    });

    it('answers 400 for an open channel', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow({ isPrivate: false })],
      ]);

      expect(
        await errorOf(
          channels.addMember(me, workspaceId, projectId, channelId, targetId),
        ),
      ).toMatchObject({ status: 400 });
    });

    it('answers 404 when the channel is missing', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [],
      ]);

      expect(
        await errorOf(
          channels.addMember(me, workspaceId, projectId, channelId, targetId),
        ),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('removeMember', () => {
    it('removes another member, adds a system message, takes their sockets out and broadcasts', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [{ userId: other, name: 'Ann' }],
        [],
        [],
      ]);
      addSystemMessage.mockResolvedValueOnce(
        systemMessage('Ann исключён из канала'),
      );

      await channels.removeMember(me, workspaceId, projectId, channelId, other);

      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(addSystemMessage).toHaveBeenCalledWith(
        expect.anything(),
        channelId,
        'Ann исключён из канала',
      );
      expect(rooms.leave).toHaveBeenCalledWith(other, ['chat:ch-1']);
      expect(rooms.emitNewMessage).toHaveBeenCalledWith(
        channelId,
        systemMessage('Ann исключён из канала'),
      );
    });

    it('lets a Project Admin remove themselves, the channel staying empty', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [{ userId: me, name: 'Olga' }],
        [],
        [],
      ]);
      addSystemMessage.mockResolvedValueOnce(
        systemMessage('Olga покинул канал'),
      );

      await channels.removeMember(me, workspaceId, projectId, channelId, me);

      expect(addSystemMessage).toHaveBeenCalledWith(
        expect.anything(),
        channelId,
        'Olga покинул канал',
      );
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-1']);
    });

    it('answers 403 to a Developer', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'developer'),
      ]);

      expect(
        await errorOf(
          channels.removeMember(me, workspaceId, projectId, channelId, other),
        ),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });

    it('answers 404 when the user is not in the channel', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow()],
        [],
      ]);

      expect(
        await errorOf(
          channels.removeMember(me, workspaceId, projectId, channelId, other),
        ),
      ).toMatchObject({ status: 404 });
    });

    it('answers 400 for an open channel', async () => {
      const channels = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [channelRow({ isPrivate: false })],
      ]);

      expect(
        await errorOf(
          channels.removeMember(me, workspaceId, projectId, channelId, other),
        ),
      ).toMatchObject({ status: 400 });
    });
  });

  describe('project and workspace hooks', () => {
    it('backfills missing default channels under the workspace lock and inserts members from the database', async () => {
      const channels = service([
        [{ workspaceId }],
        [],
        [workspace],
        [{ id: projectId }],
        [{ id: channelId }],
        [],
        [
          { projectId, userId: me },
          { projectId, userId: other },
        ],
        [{ userId: me }, { userId: other }],
        [{ userId: me }, { userId: other }],
      ]);

      await channels.backfillDefaultChannels();

      const lockIndex = queries.findIndex(
        (query) => query.args.for === 'update',
      );
      expect(lockIndex).toBeGreaterThanOrEqual(0);
      const timeoutIndex = queries.findIndex(
        (query) => query.kind === 'execute',
      );
      expect(timeoutIndex).toBeGreaterThanOrEqual(0);
      expect(timeoutIndex).toBeLessThan(lockIndex);
      // Lock and statement waits are bounded by the remaining startup budget
      // before the workspace lock query runs.
      const timeoutQuery = querySql(queries[timeoutIndex]);
      expect(timeoutQuery?.sql).toContain('set_config');
      expect(timeoutQuery?.sql).toContain('lock_timeout');
      expect(timeoutQuery?.sql).toContain('statement_timeout');
      expect(timeoutQuery?.sql).toContain('transaction_timeout');
      expect(timeoutQuery?.params).toHaveLength(3);
      for (const param of timeoutQuery?.params ?? []) {
        expect(param).toMatch(/^\d+ms$/);
        const ms = Number.parseInt(String(param), 10);
        expect(ms).toBeGreaterThan(0);
        expect(ms).toBeLessThanOrEqual(BACKFILL_STARTUP_BUDGET_MS);
      }
      const inserts = writes();
      expect(inserts.map((query) => query.kind)).toEqual(['insert', 'insert']);
      expect(inserts[0].args.values).toEqual({
        workspaceId,
        kind: 'channel',
        projectId,
        name: DEFAULT_CHANNEL_NAME,
        isPrivate: false,
      });
      // Missing members are inserted with INSERT … SELECT, not a list of
      // parameters whose count grows with the rows.
      expect(inserts[1].args.select).toBeTypeOf('function');
      expect(inserts[1].args.values).toBeUndefined();
      // Open tabs of the project members see messages of the restored
      // channel without reconnecting.
      expect(rooms.join).toHaveBeenCalledWith(
        [me, other],
        [`chat:${channelId}`],
      );
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('adds missing project members to existing open channels', async () => {
      const channels = service([[], [{ workspaceId }], [workspace], [], []]);

      await channels.backfillDefaultChannels();

      const inserts = writes();
      expect(inserts).toHaveLength(1);
      expect(inserts[0].kind).toBe('insert');
      expect(inserts[0].args.select).toBeTypeOf('function');
      // No channel was restored: existing tabs are subscribed already or
      // receive their membership through the normal hooks.
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('writes nothing when default channels and open-channel members are complete', async () => {
      const channels = service([[], []]);

      await channels.backfillDefaultChannels();

      expect(writes()).toEqual([]);
    });

    it('skips a project whose default name is taken by a closed channel and logs it', async () => {
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const channels = service([
        [{ workspaceId }],
        [],
        [workspace],
        [{ id: projectId }],
        [],
        [],
        [],
      ]);

      await channels.backfillDefaultChannels();

      expect(writes().map((query) => query.kind)).toEqual(['insert', 'insert']);
      expect(String(warn.mock.calls[0][0])).toContain(projectId);
      warn.mockRestore();
    });

    it('skips a workspace deleted before the backfill locks it', async () => {
      const channels = service([[{ workspaceId }], [], []]);

      await channels.backfillDefaultChannels();

      expect(writes()).toEqual([]);
    });

    it('logs a failed workspace, still backfills the others and retries the failed one', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([
        [{ workspaceId: 'ws-1' }, { workspaceId: 'ws-2' }],
        [],
        [workspace],
        [{ id: projectId }],
        [{ id: channelId }],
        [],
        [{ projectId, userId: me }],
        [{ userId: me }],
        [{ userId: me }],
      ]);
      const originalTransaction = fake.db.transaction.bind(fake.db);
      let transactions = 0;
      Object.assign(fake.db, {
        transaction: (run: (tx: Database) => Promise<unknown>) => {
          transactions += 1;
          // 1 — discovery, 2 — the failed workspace, 3 — the next workspace,
          // 4 and 5 — its project membership checks around the room join.
          return transactions === 2
            ? Promise.reject(new Error('deadlock detected'))
            : originalTransaction(run);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await expect(
          channels.backfillDefaultChannels(),
        ).resolves.toBeUndefined();
        expect(transactions).toBe(5);
        expect(String(error.mock.calls[0][0])).toContain('ws-1');
        // The second workspace was really restored (not just attempted).
        const inserts = fake.queries.filter((query) => query.kind === 'insert');
        expect(inserts[0].args.values).toMatchObject({
          workspaceId: 'ws-2',
          projectId,
        });
        expect(rooms.join).toHaveBeenCalledWith([me], [`chat:${channelId}`]);
      } finally {
        channels.onModuleDestroy();
        error.mockRestore();
      }
    });

    it('retries a failed backfill in the background until it succeeds', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([
        [{ workspaceId }],
        [],
        [{ workspaceId }],
        [],
        [workspace],
        [{ id: projectId }],
        [{ id: channelId }],
        [],
        [{ projectId, userId: me }],
        [{ userId: me }],
        [{ userId: me }],
      ]);
      const originalTransaction = fake.db.transaction.bind(fake.db);
      let transactions = 0;
      Object.assign(fake.db, {
        transaction: (run: (tx: Database) => Promise<unknown>) => {
          transactions += 1;
          // 1 — discovery, 2 — the failed workspace transaction.
          return transactions === 2
            ? Promise.reject(new Error('deadlock detected'))
            : originalTransaction(run);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await channels.backfillDefaultChannels();
        expect(transactions).toBe(2);
        const inserts = () =>
          fake.queries.filter((query) => query.kind === 'insert');
        expect(inserts()).toEqual([]);

        await vi.advanceTimersByTimeAsync(BACKFILL_RETRY_MS);

        // Retry: discovery, the workspace, then two project membership checks
        // around the room join.
        expect(transactions).toBe(6);
        expect(inserts()[0].args.values).toMatchObject({
          workspaceId,
          projectId,
        });
        expect(rooms.join).toHaveBeenCalledWith([me], [`chat:${channelId}`]);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        channels.onModuleDestroy();
        error.mockRestore();
        vi.useRealTimers();
      }
    });

    it('opens the port after the startup budget and defers the rest to a retry', async () => {
      vi.useFakeTimers({ now: new Date('2026-12-18T00:00:00Z') });
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([
        [{ workspaceId: 'ws-1' }, { workspaceId: 'ws-2' }],
        [],
      ]);
      const originalTransaction = fake.db.transaction.bind(fake.db);
      let transactions = 0;
      Object.assign(fake.db, {
        transaction: (run: (tx: Database) => Promise<unknown>) => {
          transactions += 1;
          // 1 — discovery, 2 — a transaction with a silent server: it never
          // settles on its own, so the client-side deadline must end it.
          if (transactions === 2) {
            return new Promise(() => undefined);
          }
          return originalTransaction(run);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        const running = channels.backfillDefaultChannels();
        await vi.waitFor(() => expect(transactions).toBe(2));
        await vi.advanceTimersByTimeAsync(BACKFILL_STARTUP_BUDGET_MS);
        await expect(running).resolves.toBeUndefined();

        expect(transactions).toBe(2);
        expect(String(error.mock.calls[0][0])).toContain('ws-1');
        expect(String(warn.mock.calls[0][0])).toContain('startup budget');
        expect(
          fake.queries.filter((query) =>
            ['insert', 'update', 'delete'].includes(query.kind),
          ),
        ).toEqual([]);
        // The deferred workspace is picked up by the scheduled retry.
        expect(vi.getTimerCount()).toBe(1);
      } finally {
        channels.onModuleDestroy();
        error.mockRestore();
        warn.mockRestore();
        vi.useRealTimers();
      }
    });

    it('tries workspaces deferred by the budget before workspaces that used it on retry', async () => {
      vi.useFakeTimers({ now: new Date('2026-12-18T00:00:00Z') });
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([
        [{ workspaceId: 'ws-1' }, { workspaceId: 'ws-2' }],
        [],
        [{ workspaceId: 'ws-1' }, { workspaceId: 'ws-2' }],
        [],
        [{ id: 'ws-2', name: 'Second' }],
        [],
        [],
        [],
      ]);
      const originalTransaction = fake.db.transaction.bind(fake.db);
      let transactions = 0;
      Object.assign(fake.db, {
        transaction: (run: (tx: Database) => Promise<unknown>) => {
          transactions += 1;
          // 1 — discovery, 2 — ws-1 holding the lock until the budget ends.
          if (transactions === 2) {
            return new Promise(() => undefined);
          }
          return originalTransaction(run);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        const running = channels.backfillDefaultChannels();
        await vi.waitFor(() => expect(transactions).toBe(2));
        await vi.advanceTimersByTimeAsync(BACKFILL_STARTUP_BUDGET_MS);
        await expect(running).resolves.toBeUndefined();

        await vi.advanceTimersByTimeAsync(BACKFILL_RETRY_MS);

        expect(transactions).toBe(5);
        const lockedWorkspaces = fake.queries
          .filter((query) => query.args.for === 'update')
          .map((query) => querySql(query)?.params[0]);
        expect(lockedWorkspaces).toEqual(['ws-2', 'ws-1']);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        channels.onModuleDestroy();
        error.mockRestore();
        warn.mockRestore();
        vi.useRealTimers();
      }
    });

    it('does not schedule or leave a retry timer after shutdown', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([[{ workspaceId }], []]);
      const originalTransaction = fake.db.transaction.bind(fake.db);
      let transactions = 0;
      Object.assign(fake.db, {
        transaction: (run: (tx: Database) => Promise<unknown>) => {
          transactions += 1;
          // 1 — discovery, 2 — the workspace transaction.
          return transactions === 2
            ? Promise.reject(new Error('deadlock detected'))
            : originalTransaction(run);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        channels.onModuleDestroy();
        await expect(
          channels.backfillDefaultChannels(),
        ).resolves.toBeUndefined();

        expect(error).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        error.mockRestore();
        vi.useRealTimers();
      }
    });

    it('backfills missing task discussions under the workspace lock, adds members and joins rooms', async () => {
      const taskId = 'task-1';
      const discussionId = 'task-discussion-1';
      const channels = service([
        [{ workspaceId }],
        [],
        [workspace],
        [{ id: taskId, projectId }],
        [{ id: discussionId }],
        [],
        [
          { projectId, userId: me },
          { projectId, userId: other },
        ],
        [{ userId: me }, { userId: other }],
        [{ userId: me }, { userId: other }],
      ]);

      await channels.backfillTaskDiscussions();

      const lockIndex = queries.findIndex(
        (query) => query.args.for === 'update',
      );
      expect(lockIndex).toBeGreaterThanOrEqual(0);
      const timeoutIndex = queries.findIndex(
        (query) => query.kind === 'execute',
      );
      expect(timeoutIndex).toBeGreaterThanOrEqual(0);
      expect(timeoutIndex).toBeLessThan(lockIndex);
      const inserts = writes();
      expect(inserts.map((query) => query.kind)).toEqual(['insert', 'insert']);
      expect(inserts[0].args.values).toEqual({
        workspaceId,
        kind: 'task',
        projectId,
        taskId,
      });
      // Missing members are inserted with INSERT … SELECT, not a list of
      // parameters whose count grows with the rows.
      expect(inserts[1].args.select).toBeTypeOf('function');
      expect(inserts[1].args.values).toBeUndefined();
      expect(rooms.join).toHaveBeenCalledWith(
        [me, other],
        [`chat:${discussionId}`],
      );
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('adds missing project members to existing task discussions', async () => {
      const channels = service([[], [{ workspaceId }], [workspace], [], []]);

      await channels.backfillTaskDiscussions();

      const inserts = writes();
      expect(inserts).toHaveLength(1);
      expect(inserts[0].kind).toBe('insert');
      expect(inserts[0].args.select).toBeTypeOf('function');
      // No discussion was restored: existing tabs are subscribed already or
      // receive their membership through the normal hooks.
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('writes nothing when task discussions and their members are complete', async () => {
      const channels = service([[], []]);

      await channels.backfillTaskDiscussions();

      expect(writes()).toEqual([]);
    });

    it('retries a failed task discussion backfill in the background until it succeeds', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const taskId = 'task-1';
      const discussionId = 'task-discussion-1';
      const fake = fakeDatabase([
        [{ workspaceId }],
        [],
        [{ workspaceId }],
        [],
        [workspace],
        [{ id: taskId, projectId }],
        [{ id: discussionId }],
        [],
        [{ projectId, userId: me }],
        [{ userId: me }],
        [{ userId: me }],
      ]);
      const originalTransaction = fake.db.transaction.bind(fake.db);
      let transactions = 0;
      Object.assign(fake.db, {
        transaction: (run: (tx: Database) => Promise<unknown>) => {
          transactions += 1;
          // 1 — discovery, 2 — the failed workspace transaction.
          return transactions === 2
            ? Promise.reject(new Error('deadlock detected'))
            : originalTransaction(run);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await channels.backfillTaskDiscussions();
        expect(transactions).toBe(2);
        const inserts = () =>
          fake.queries.filter((query) => query.kind === 'insert');
        expect(inserts()).toEqual([]);

        await vi.advanceTimersByTimeAsync(BACKFILL_RETRY_MS);

        // Retry: discovery, the workspace, then two project membership checks
        // around the room join.
        expect(transactions).toBe(6);
        expect(inserts()[0].args.values).toMatchObject({
          workspaceId,
          kind: 'task',
          projectId,
          taskId,
        });
        expect(rooms.join).toHaveBeenCalledWith([me], [`chat:${discussionId}`]);
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        channels.onModuleDestroy();
        error.mockRestore();
        vi.useRealTimers();
      }
    });

    it('reconciles sockets when the deadline rejects after the transaction prepared discussions', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const taskId = 'task-1';
      const discussionId = 'task-discussion-1';
      const fake = fakeDatabase([
        [{ workspaceId }],
        [],
        [workspace],
        [{ id: taskId, projectId }],
        [{ id: discussionId }],
        [],
        [{ projectId, userId: me }],
        // The reconciliation re-check after the rejected commit: accessible
        // ids, then the two project membership checks around the room join.
        [{ id: discussionId }],
        [{ id: discussionId }],
        [{ id: discussionId }],
      ]);
      const originalTransaction = fake.db.transaction.bind(fake.db);
      let transactions = 0;
      Object.assign(fake.db, {
        transaction: async (
          run: (tx: Database) => Promise<unknown>,
          options?: Record<string, string>,
        ) => {
          transactions += 1;
          const result = await originalTransaction(run, options);
          // The rows are prepared (COMMIT may still succeed on the server),
          // but the client deadline rejects the awaited transaction.
          if (transactions === 2) {
            throw new Error('Startup backfill budget is exhausted');
          }
          return result;
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        await channels.backfillTaskDiscussions();
        expect(String(error.mock.calls[0][0])).toContain(workspaceId);
        expect(rooms.join).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(ROOM_RECONCILE_RETRY_MS);

        expect(rooms.join).toHaveBeenCalledWith([me], [`chat:${discussionId}`]);
      } finally {
        channels.onModuleDestroy();
        error.mockRestore();
        vi.useRealTimers();
      }
    });

    it('creates the default open channel with all the given members', async () => {
      const channels = service([[{ id: channelId }], []]);

      const id = await channels.createDefaultChannel(
        txDb,
        projectId,
        workspaceId,
        [me, other],
      );

      expect(id).toBe(channelId);
      expect(writes().map((query) => query.args.values)).toEqual([
        {
          workspaceId,
          kind: 'channel',
          projectId,
          name: DEFAULT_CHANNEL_NAME,
          isPrivate: false,
        },
        [
          { conversationId: channelId, userId: me },
          { conversationId: channelId, userId: other },
        ],
      ]);
    });

    it('creates no member rows for a project without members', async () => {
      const channels = service([[{ id: channelId }]]);

      await channels.createDefaultChannel(txDb, projectId, workspaceId, []);

      expect(writes()).toHaveLength(1);
    });

    it('adds a new project member to every open channel', async () => {
      const channels = service([[{ id: 'ch-1' }, { id: 'ch-2' }], []]);

      const ids = await channels.addToPublicChannels(txDb, projectId, other);

      expect(ids).toEqual(['ch-1', 'ch-2']);
      const values = writes()[0].args.values as Array<{
        conversationId: string;
        userId: string;
        lastReadSeq: SQL;
      }>;
      expect(
        values.map(({ conversationId, userId }) => ({
          conversationId,
          userId,
        })),
      ).toEqual([
        { conversationId: 'ch-1', userId: other },
        { conversationId: 'ch-2', userId: other },
      ]);
      for (const value of values) {
        const { sql: text, params } = dialect.sqlToQuery(value.lastReadSeq);
        expect(text).toContain('select');
        expect(text).toContain('last_seq');
        expect(text).toMatch(/for update/i);
        expect(params).toContain(value.conversationId);
      }
    });

    it('writes nothing when the project has no open channels', async () => {
      const channels = service([[]]);

      expect(
        await channels.addToPublicChannels(txDb, projectId, other),
      ).toEqual([]);
      expect(writes()).toEqual([]);
    });

    it('removes a user from every channel of a project', async () => {
      const channels = service([
        [{ conversationId: 'ch-1' }, { conversationId: 'ch-2' }],
        [],
      ]);

      const ids = await channels.removeFromProjectChannels(
        txDb,
        projectId,
        other,
      );

      expect(ids).toEqual(['ch-1', 'ch-2']);
      expect(writes().map((query) => query.kind)).toEqual(['delete']);
    });

    it('takes every socket out of a deleted task discussion room', () => {
      const channels = service([]);

      channels.clearConversationRoom('task-conversation-1');

      expect(rooms.clearRoom).toHaveBeenCalledWith('chat:task-conversation-1');
    });

    it('removes a user from every channel of a workspace', async () => {
      const channels = service([[{ conversationId: 'ch-1' }], []]);

      const ids = await channels.removeFromWorkspaceChannels(
        txDb,
        workspaceId,
        other,
      );

      expect(ids).toEqual(['ch-1']);
      expect(writes().map((query) => query.kind)).toEqual(['delete']);
    });

    it('joins only the channels the user can access now and re-checks after joining', async () => {
      const channels = service([[{ id: 'ch-1' }], [{ id: 'ch-1' }]]);

      await channels.joinChannelRooms(me, ['ch-1', 'ch-2']);

      expect(rooms.join).toHaveBeenCalledOnce();
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1']);
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('does not join a channel when a delayed subscription runs after removal', async () => {
      const channels = service([[]]);

      await channels.joinChannelRooms(me, ['ch-1']);

      expect(rooms.join).not.toHaveBeenCalled();
      expect(rooms.leave).not.toHaveBeenCalled();
    });

    it('leaves a channel lost between the access check and the after-join re-check', async () => {
      const channels = service([
        [{ id: 'ch-1' }, { id: 'ch-2' }],
        [{ id: 'ch-1' }],
        [{ id: 'ch-1' }],
      ]);

      await channels.joinChannelRooms(me, ['ch-1', 'ch-2']);

      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1', 'chat:ch-2']);
      expect(rooms.join).toHaveBeenCalledOnce();
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-2']);
    });

    it('restores a lost channel room when access returned before the compensating re-check', async () => {
      const channels = service([
        [{ id: 'ch-1' }, { id: 'ch-2' }],
        [{ id: 'ch-1' }],
        [{ id: 'ch-1' }, { id: 'ch-2' }],
        [{ id: 'ch-1' }, { id: 'ch-2' }],
        [{ id: 'ch-1' }, { id: 'ch-2' }],
      ]);

      await channels.joinChannelRooms(me, ['ch-1', 'ch-2']);

      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1', 'chat:ch-2']);
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-2']);
      expect(rooms.join).toHaveBeenLastCalledWith([me], ['chat:ch-2']);
    });

    it('logs a failed access check without parameters and does not join', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        select: () => {
          throw new DrizzleQueryError('select …', [me], new Error('timeout'));
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      await expect(
        channels.joinChannelRooms(me, ['ch-1']),
      ).resolves.toBeUndefined();
      expect(rooms.join).not.toHaveBeenCalled();
      expect(rooms.leave).not.toHaveBeenCalled();
      expect(String(error.mock.calls[0][0])).toContain('Query failed: timeout');
      expect(String(error.mock.calls[0][0])).not.toContain(me);
      channels.onModuleDestroy();
      error.mockRestore();
    });

    it('leaves a joined room when the after-join re-check fails', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([[{ id: 'ch-1' }]]);
      const select = fake.db.select.bind(fake.db);
      let calls = 0;
      Object.assign(fake.db, {
        select: (...args: Parameters<Database['select']>) => {
          calls += 1;
          if (calls === 2) {
            throw new DrizzleQueryError('select …', [me], new Error('timeout'));
          }
          return select(...args);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      await expect(
        channels.joinChannelRooms(me, ['ch-1']),
      ).resolves.toBeUndefined();
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1']);
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-1']);
      expect(String(error.mock.calls[0][0])).toContain('Query failed: timeout');
      channels.onModuleDestroy();
      error.mockRestore();
    });

    it('does not join project members when the first project check fails', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        select: () => {
          throw new DrizzleQueryError('select …', [me], new Error('timeout'));
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      await expect(
        channels.joinProjectChannelRooms(projectId, channelId, [me, other]),
      ).resolves.toBeUndefined();
      expect(rooms.join).not.toHaveBeenCalled();
      expect(rooms.leave).not.toHaveBeenCalled();
      expect(String(error.mock.calls[0][0])).toContain('Query failed: timeout');
      channels.onModuleDestroy();
      error.mockRestore();
    });

    it('leaves every user out of the new channel room when the project re-check fails', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([[{ userId: me }, { userId: other }]]);
      const select = fake.db.select.bind(fake.db);
      let calls = 0;
      Object.assign(fake.db, {
        select: (...args: Parameters<Database['select']>) => {
          calls += 1;
          if (calls === 2) {
            throw new DrizzleQueryError('select …', [me], new Error('timeout'));
          }
          return select(...args);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      await expect(
        channels.joinProjectChannelRooms(projectId, channelId, [me, other]),
      ).resolves.toBeUndefined();
      expect(rooms.join).toHaveBeenCalledWith([me, other], ['chat:ch-1']);
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-1']);
      expect(rooms.leave).toHaveBeenCalledWith(other, ['chat:ch-1']);
      expect(String(error.mock.calls[0][0])).toContain('Query failed: timeout');
      channels.onModuleDestroy();
      error.mockRestore();
    });

    it('takes sockets out of the given channel rooms', async () => {
      const channels = service([[]]);

      await channels.leaveChannelRooms(me, ['ch-1', 'ch-2']);
      await channels.leaveChannelRooms(me, []);

      expect(rooms.leave).toHaveBeenCalledOnce();
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-1', 'chat:ch-2']);
      expect(rooms.join).not.toHaveBeenCalled();
    });

    it('puts the sockets back when a membership was restored before the re-check', async () => {
      const channels = service([
        [{ id: 'ch-1' }],
        [{ id: 'ch-1' }],
        [{ id: 'ch-1' }],
      ]);

      await channels.leaveChannelRooms(me, ['ch-1', 'ch-2']);

      expect(rooms.leave).toHaveBeenCalledOnce();
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-1', 'chat:ch-2']);
      expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1']);
    });

    it('leaves the sockets out and logs a failed exit re-check without parameters', async () => {
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([]);
      Object.assign(fake.db, {
        select: () => {
          throw new DrizzleQueryError('select …', [me], new Error('timeout'));
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      await expect(
        channels.leaveChannelRooms(me, ['ch-1']),
      ).resolves.toBeUndefined();
      expect(rooms.leave).toHaveBeenCalledWith(me, ['chat:ch-1']);
      expect(rooms.join).not.toHaveBeenCalled();
      expect(String(error.mock.calls[0][0])).toContain('Query failed: timeout');
      expect(String(error.mock.calls[0][0])).not.toContain(me);
      channels.onModuleDestroy();
      error.mockRestore();
    });

    it('retries a failed room re-check and restores the rooms of accessible channels', async () => {
      vi.useFakeTimers();
      const error = vi
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const fake = fakeDatabase([
        [{ id: 'ch-1' }],
        [{ id: 'ch-1' }],
        [{ id: 'ch-1' }],
        [{ id: 'ch-1' }],
      ]);
      const select = fake.db.select.bind(fake.db);
      let failNext = true;
      Object.assign(fake.db, {
        select: (...args: Parameters<Database['select']>) => {
          if (failNext) {
            failNext = false;
            throw new DrizzleQueryError('select …', [], new Error('timeout'));
          }
          return select(...args);
        },
      });
      const channels = new ChannelsService(
        fake.db,
        messages as unknown as MessagesService,
        rooms as unknown as RealtimeRooms,
      );

      try {
        // A stale leave takes the sockets out, then the re-check fails.
        await channels.leaveChannelRooms(me, ['ch-1', 'ch-2']);
        expect(rooms.leave).toHaveBeenCalledWith(me, [
          'chat:ch-1',
          'chat:ch-2',
        ]);
        expect(rooms.join).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(ROOM_RECONCILE_RETRY_MS);

        // The membership is still there: the next check puts it back.
        expect(rooms.join).toHaveBeenCalledWith([me], ['chat:ch-1']);
        expect(error).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        channels.onModuleDestroy();
        error.mockRestore();
        vi.useRealTimers();
      }
    });
  });
});
