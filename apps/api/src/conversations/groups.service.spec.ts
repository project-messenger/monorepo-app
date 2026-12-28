import { HttpException } from '@nestjs/common';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { Database } from '../database/database.js';
import type { RealtimeRooms } from '../realtime/realtime-rooms.js';
import type { ChannelsService } from './channels.service.js';
import { GROUP_MAX_MEMBERS, GroupsService } from './groups.service.js';
import type { MessagesService } from './messages.service.js';

// The database is fake (test/fake-database.ts): real SQL, locks, cascades and
// constraints are checked in test/groups.e2e-spec.ts. Here — what the service
// does with the rows it gets, which errors it picks and which sockets move.
describe('GroupsService', () => {
  const me = 'user-me';
  const other = 'user-other';
  const third = 'user-third';
  const workspaceId = 'ws-1';
  const groupId = 'g-1';
  const workspace = { id: workspaceId, name: 'Dev team' };
  const createdAt = new Date('2026-12-01T10:00:00Z');
  const joinedAt = new Date('2026-12-01T10:00:00Z');
  const groupRow = (overrides: object = {}) => ({
    id: groupId,
    workspaceId,
    ownerId: me,
    name: 'Team',
    lastSeq: '0',
    lastMessageAt: null,
    createdAt,
    ...overrides,
  });
  const memberRow = (
    userId: string,
    name: string,
    conversationId = groupId,
    date = joinedAt,
  ) => ({
    conversationId,
    userId,
    name,
    joinedAt: date,
  });
  const signedInAs = (role = 'member') => [[workspace], [{ role }]];
  const lockedGroup = (
    overrides: object = {},
    memberUserId: string | null = me,
  ) => [{ ...groupRow(overrides), memberUserId }];

  const addSystemMessage = vi.fn(
    (_tx: unknown, conversationId: string, text: string) =>
      Promise.resolve({
        id: 'm-1',
        conversationId,
        seq: '1',
        changeSeq: '1',
        clientId: '00000000-0000-4000-8000-000000000001',
        kind: 'system' as const,
        userId: null,
        text,
        createdAt: '2026-12-01T12:00:00.000Z',
      }),
  );
  const joinChannelRooms = vi.fn(() => Promise.resolve());
  const leaveChannelRooms = vi.fn(() => Promise.resolve());
  const messages = { addSystemMessage };
  const channels = { joinChannelRooms, leaveChannelRooms };
  const rooms = { join: vi.fn(), leave: vi.fn(), emitNewMessage: vi.fn() };

  let queries: FakeQuery[];
  let transactions: Record<string, string>[];
  let txDb: Database;
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    transactions = fake.transactions;
    txDb = fake.db;
    return new GroupsService(
      fake.db,
      messages as unknown as MessagesService,
      rooms as unknown as RealtimeRooms,
      channels as unknown as ChannelsService,
    );
  }
  const writes = () =>
    queries.filter((query) =>
      ['insert', 'update', 'delete'].includes(query.kind),
    );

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
    it('lists the caller’s groups with their participants', async () => {
      const groups = service([
        [{ userId: me }],
        [
          groupRow(),
          groupRow({
            id: 'g-2',
            name: null,
            lastSeq: '3',
            lastMessageAt: new Date('2026-12-01T11:00:00Z'),
          }),
        ],
        [
          memberRow(me, 'Me'),
          memberRow(other, 'Ann'),
          memberRow(third, 'Bob', 'g-2'),
        ],
        [
          {
            conversationId: groupId,
            lastReadSeq: '0',
            unreadCount: 0,
            mentionCount: 0,
            firstUnreadSeq: null,
          },
        ],
      ]);

      const list = await groups.findAll(me, workspaceId);

      expect(list.map((group) => [group.id, group.name])).toEqual([
        [groupId, 'Team'],
        ['g-2', null],
      ]);
      expect(list[0].members).toEqual([
        { userId: me, name: 'Me', joinedAt: '2026-12-01T10:00:00.000Z' },
        { userId: other, name: 'Ann', joinedAt: '2026-12-01T10:00:00.000Z' },
      ]);
      expect(list[1].lastChangeSeq).toBe('3');
      expect(list[1].members).toEqual([
        { userId: third, name: 'Bob', joinedAt: '2026-12-01T10:00:00.000Z' },
      ]);
      expect(transactions).toEqual([
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      ]);
    });

    it('answers 404 to a non-member of the workspace', async () => {
      const groups = service([[]]);

      expect(await errorOf(groups.findAll(me, workspaceId))).toMatchObject({
        status: 404,
      });
      expect(queries).toHaveLength(1);
    });
  });

  describe('findOne', () => {
    it('returns the card to a participant in one snapshot', async () => {
      const groups = service([
        [groupRow()],
        [memberRow(me, 'Me'), memberRow(other, 'Ann')],
        [
          {
            conversationId: groupId,
            lastReadSeq: '2',
            unreadCount: 3,
            mentionCount: 1,
            firstUnreadSeq: '1',
          },
        ],
      ]);

      expect(await groups.findOne(me, workspaceId, groupId)).toMatchObject({
        id: groupId,
        ownerId: me,
        name: 'Team',
        lastChangeSeq: '0',
        lastReadSeq: '2',
        unreadCount: 3,
        mentionCount: 1,
        firstUnreadSeq: '1',
        lastMessageAt: null,
        createdAt: '2026-12-01T10:00:00.000Z',
      });
      expect(transactions).toEqual([
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      ]);
    });

    it('answers 404 to a non-participant or a stranger', async () => {
      const groups = service([[]]);

      expect(
        await errorOf(groups.findOne(me, workspaceId, groupId)),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('create', () => {
    const people = [
      { userId: me, name: 'Me' },
      { userId: other, name: 'Ann' },
    ];

    it('answers 400 when participantIds includes the creator', async () => {
      const groups = service([]);

      expect(
        await errorOf(
          groups.create(me, workspaceId, {
            participantIds: [other, me],
          }),
        ),
      ).toMatchObject({
        status: 400,
        body: {
          errorCode: 'validation_failed',
          errors: [{ path: 'participantIds' }],
        },
      });
      expect(queries).toEqual([]);
    });

    it('answers 404 when a participant is not a workspace member', async () => {
      const groups = service([...signedInAs(), people.slice(0, 1)]);

      expect(
        await errorOf(
          groups.create(me, workspaceId, { participantIds: [other] }),
        ),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
      expect(joinChannelRooms).not.toHaveBeenCalled();
    });

    it('creates a group with the creator as owner and adds nobody else', async () => {
      const groups = service([
        ...signedInAs(),
        people,
        [groupRow({ name: 'Team' })],
        [
          { userId: me, createdAt: joinedAt },
          { userId: other, createdAt: joinedAt },
        ],
      ]);

      const group = await groups.create(me, workspaceId, {
        name: '  Team  ',
        participantIds: [other],
      });

      expect(group).toMatchObject({
        id: groupId,
        workspaceId,
        ownerId: me,
        name: 'Team',
        lastChangeSeq: '0',
      });
      expect(group.members.map((member) => member.name)).toEqual(['Me', 'Ann']);
      expect(writes().map((query) => query.args.values)).toEqual([
        { workspaceId, kind: 'group', name: 'Team', ownerId: me },
        [
          { conversationId: groupId, userId: me },
          { conversationId: groupId, userId: other },
        ],
      ]);
      expect(addSystemMessage).not.toHaveBeenCalled();
      expect(joinChannelRooms).toHaveBeenCalledWith(me, [groupId]);
      expect(joinChannelRooms).toHaveBeenCalledWith(other, [groupId]);
    });

    it('stores an empty name as null', async () => {
      const groups = service([
        ...signedInAs(),
        people,
        [groupRow({ name: null })],
        [
          { userId: me, createdAt: joinedAt },
          { userId: other, createdAt: joinedAt },
        ],
      ]);

      await groups.create(me, workspaceId, {
        name: '',
        participantIds: [other],
      });

      expect(writes()[0].args.values).toMatchObject({ name: null });
    });
  });

  describe('update', () => {
    it('answers 404 to a non-participant', async () => {
      const groups = service([...signedInAs(), lockedGroup({}, null)]);

      expect(
        await errorOf(groups.update(me, workspaceId, groupId, { name: 'New' })),
      ).toMatchObject({ status: 404 });
    });

    it('answers 403 to a participant who is not the owner', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup({ ownerId: other }),
      ]);

      expect(
        await errorOf(groups.update(me, workspaceId, groupId, { name: 'New' })),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });

    it('lets the owner change or clear the name', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup(),
        [groupRow({ name: null })],
        [memberRow(me, 'Me')],
        [],
      ]);

      const group = await groups.update(me, workspaceId, groupId, {
        name: '',
      });

      expect(writes()[0].args.set).toEqual({ name: null });
      expect(group.name).toBeNull();
    });
  });

  describe('addMember', () => {
    it('answers 403 to a non-owner and 404 to a non-participant', async () => {
      const notOwner = service([
        ...signedInAs(),
        lockedGroup({ ownerId: other }),
      ]);
      expect(
        await errorOf(notOwner.addMember(me, workspaceId, groupId, third)),
      ).toMatchObject({ status: 403 });

      const notMember = service([...signedInAs(), lockedGroup({}, null)]);
      expect(
        await errorOf(notMember.addMember(me, workspaceId, groupId, third)),
      ).toMatchObject({ status: 404 });
    });

    it('answers 404 when the user is not a member of the workspace', async () => {
      const groups = service([...signedInAs(), lockedGroup(), []]);

      expect(
        await errorOf(groups.addMember(me, workspaceId, groupId, third)),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    it('answers 409 already_group_member when the user is already in', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup(),
        [{ userId: third, name: 'Bob' }],
        [{ userId: third }],
      ]);

      expect(
        await errorOf(groups.addMember(me, workspaceId, groupId, third)),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'already_group_member' },
      });
      expect(writes()).toEqual([]);
    });

    it('answers 409 group_member_limit when there are 100 participants', async () => {
      const current = Array.from({ length: GROUP_MAX_MEMBERS }, (_, i) => ({
        userId: `u-${i}`,
      }));
      const groups = service([
        ...signedInAs(),
        lockedGroup(),
        [{ userId: third, name: 'Bob' }],
        [],
        current,
      ]);

      expect(
        await errorOf(groups.addMember(me, workspaceId, groupId, third)),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'group_member_limit' },
      });
      expect(writes()).toEqual([]);
    });

    it('adds the member, writes the system message, joins the room and broadcasts', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup(),
        [{ userId: third, name: 'Bob' }],
        [],
        [{ userId: me }],
        [{ createdAt: joinedAt }],
      ]);

      const member = await groups.addMember(me, workspaceId, groupId, third);

      expect(member).toEqual({
        userId: third,
        name: 'Bob',
        joinedAt: '2026-12-01T10:00:00.000Z',
      });
      expect(addSystemMessage).toHaveBeenCalledWith(
        expect.anything(),
        groupId,
        'Bob присоединился',
      );
      expect(joinChannelRooms).toHaveBeenCalledWith(third, [groupId]);
      expect(rooms.emitNewMessage).toHaveBeenCalledWith(
        groupId,
        expect.objectContaining({ text: 'Bob присоединился' }),
      );
    });
  });

  describe('removeMember', () => {
    it('answers 403 to a non-owner and 400 when the owner removes themselves', async () => {
      const notOwner = service([
        ...signedInAs(),
        lockedGroup({ ownerId: other }),
      ]);
      expect(
        await errorOf(notOwner.removeMember(me, workspaceId, groupId, third)),
      ).toMatchObject({ status: 403 });

      const owner = service([...signedInAs(), lockedGroup()]);
      expect(
        await errorOf(owner.removeMember(me, workspaceId, groupId, me)),
      ).toMatchObject({ status: 400 });
    });

    it('answers 404 when the target is not in the group', async () => {
      const groups = service([...signedInAs(), lockedGroup(), []]);

      expect(
        await errorOf(groups.removeMember(me, workspaceId, groupId, third)),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    it('removes the member, writes the system message and moves the sockets', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup(),
        [{ userId: third, name: 'Bob' }],
        [],
      ]);

      await groups.removeMember(me, workspaceId, groupId, third);

      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(addSystemMessage).toHaveBeenCalledWith(
        expect.anything(),
        groupId,
        'Bob исключён из группы',
      );
      expect(leaveChannelRooms).toHaveBeenCalledWith(third, [groupId]);
      expect(rooms.emitNewMessage).toHaveBeenCalledWith(
        groupId,
        expect.objectContaining({ text: 'Bob исключён из группы' }),
      );
    });
  });

  describe('leave', () => {
    it('answers 404 to a non-member', async () => {
      const groups = service([...signedInAs(), lockedGroup({}, null)]);

      expect(
        await errorOf(groups.leave(me, workspaceId, groupId)),
      ).toMatchObject({ status: 404 });
    });

    it('deletes the group when the last participant leaves, without a system message', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup(),
        [{ name: 'Me' }],
        [],
        [],
        [],
      ]);

      await groups.leave(me, workspaceId, groupId);

      expect(writes().map((query) => query.kind)).toEqual(['delete', 'delete']);
      expect(addSystemMessage).not.toHaveBeenCalled();
      expect(leaveChannelRooms).toHaveBeenCalledWith(me, [groupId]);
      expect(rooms.emitNewMessage).not.toHaveBeenCalled();
    });

    it('passes ownership to the earliest remaining participant when the owner leaves', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup({ ownerId: me }),
        [{ name: 'Me' }],
        [{ userId: other }, { userId: third }],
        [],
        [],
      ]);

      await groups.leave(me, workspaceId, groupId);

      expect(writes().map((query) => query.kind)).toEqual(['delete', 'update']);
      expect(writes()[1].args.set).toEqual({ ownerId: other });
      expect(addSystemMessage).toHaveBeenCalledWith(
        expect.anything(),
        groupId,
        'Me покинул группу',
      );
      expect(rooms.emitNewMessage).toHaveBeenCalledWith(
        groupId,
        expect.objectContaining({ text: 'Me покинул группу' }),
      );
    });

    it('lets a non-owner leave without changing the owner', async () => {
      const groups = service([
        ...signedInAs(),
        lockedGroup({ ownerId: other }),
        [{ name: 'Me' }],
        [{ userId: other }],
        [],
      ]);

      await groups.leave(me, workspaceId, groupId);

      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(leaveChannelRooms).toHaveBeenCalledWith(me, [groupId]);
    });
  });

  describe('removeFromWorkspaceGroups', () => {
    it('returns no groups and writes nothing when the user is in none', async () => {
      const groups = service([[]]);

      expect(
        await groups.removeFromWorkspaceGroups(txDb, workspaceId, other),
      ).toEqual([]);
      expect(writes()).toEqual([]);
    });

    it('removes the user, passes ownership on and deletes empty groups', async () => {
      const groups = service([
        [
          { id: 'g-1', ownerId: other },
          { id: 'g-2', ownerId: me },
        ],
        [],
        [{ conversationId: 'g-1', userId: me }],
        [],
        [],
      ]);

      const ids = await groups.removeFromWorkspaceGroups(
        txDb,
        workspaceId,
        other,
      );

      expect(ids).toEqual(['g-1', 'g-2']);
      expect(writes().map((query) => query.kind)).toEqual([
        'delete',
        'update',
        'delete',
      ]);
      expect(writes()[1].args.set).toEqual({ ownerId: me });
    });
  });
});
