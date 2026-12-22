import { HttpException } from '@nestjs/common';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { ChannelsService } from '../conversations/channels.service.js';
import type { ConversationsService } from '../conversations/conversations.service.js';
import type { GroupsService } from '../conversations/groups.service.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import { MembersService } from './members.service.js';
import type { WorkspaceRole } from './workspaces.schema.js';

// The database is fake (test/fake-database.ts): what the queries find and lock
// is checked against real PostgreSQL in test/workspace-members.e2e-spec.ts.
// Here — the answer the service picks from the rows it gets, and what it writes.
describe('MembersService', () => {
  const me = 'user-me';
  const other = 'user-other';
  const workspace = { id: 'ws-1', name: 'Dev team' };
  // The answers of lockMembership(): the workspace row, then the caller's role.
  const signedInAs = (role: WorkspaceRole) => [[workspace], [{ role }]];
  // lockMember() of the target: their role, or no row.
  const target = (role?: WorkspaceRole) => (role ? [{ role }] : []);

  const leaveWorkspaceRooms = vi.fn(() => Promise.resolve());
  const workspaceRoomNames = vi.fn(() => Promise.resolve([] as string[]));
  const removeFromWorkspaceChannels = vi.fn(() =>
    Promise.resolve([] as string[]),
  );
  const leaveChannelRooms = vi.fn(() => Promise.resolve());
  const channels = {
    removeFromWorkspaceChannels,
    leaveChannelRooms,
  };
  const removeFromWorkspaceGroups = vi.fn(() =>
    Promise.resolve([] as string[]),
  );
  const groups = { removeFromWorkspaceGroups };
  const workspaceMemberProjectIds = vi.fn(() =>
    Promise.resolve([] as string[]),
  );
  const leaveProjectRooms = vi.fn(() => Promise.resolve());
  const emitTaskUpdated = vi.fn();
  const projectRooms = {
    workspaceMemberProjectIds,
    leaveProjectRooms,
    emitTaskUpdated,
  };
  let queries: FakeQuery[];
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    return new MembersService(
      fake.db,
      {
        leaveWorkspaceRooms,
        workspaceRoomNames,
      } as unknown as ConversationsService,
      channels as unknown as ChannelsService,
      groups as unknown as GroupsService,
      projectRooms as unknown as ProjectRoomsService,
    );
  }

  beforeEach(() => {
    leaveWorkspaceRooms.mockClear();
    workspaceRoomNames.mockClear();
    removeFromWorkspaceChannels.mockClear();
    leaveChannelRooms.mockClear();
    removeFromWorkspaceGroups.mockClear();
    workspaceMemberProjectIds.mockClear();
    leaveProjectRooms.mockClear();
    emitTaskUpdated.mockClear();
  });
  const writes = () => queries.filter((query) => query.kind !== 'select');

  async function errorOf(promise: Promise<unknown>) {
    const error: unknown = await promise.then(
      () => undefined,
      (err: unknown) => err,
    );
    if (!(error instanceof HttpException)) throw new Error('No HttpException');
    return { status: error.getStatus(), body: error.getResponse() };
  }

  describe('findAll', () => {
    const row = (userId: string) => ({
      userId,
      name: 'Ann',
      email: 'ann@example.test',
      role: 'member',
      joinedAt: new Date('2026-11-30T10:00:00Z'),
    });

    it('answers 404 when the caller is not in the list', async () => {
      const members = service([[row(other)]]);

      expect(await errorOf(members.findAll(me, workspace.id))).toMatchObject({
        status: 404,
      });
    });

    it('gives joinedAt as an ISO string', async () => {
      const members = service([[row(me)]]);

      expect(await members.findAll(me, workspace.id)).toEqual([
        { ...row(me), joinedAt: '2026-11-30T10:00:00.000Z' },
      ]);
    });
  });

  describe('updateRole', () => {
    it('answers 404 when the target is not a member', async () => {
      const members = service([...signedInAs('owner'), target()]);

      const error = await errorOf(
        members.updateRole(me, workspace.id, other, 'admin'),
      );

      expect(error.status).toBe(404);
      expect(writes()).toEqual([]);
    });

    it.each([
      ['an Admin', 'admin', 'member'],
      ['the Owner, of the Owner', 'owner', 'owner'],
    ] as const)('answers 403 to %s', async (_, actor, targetRole) => {
      const members = service([...signedInAs(actor), target(targetRole)]);

      const error = await errorOf(
        members.updateRole(me, workspace.id, other, 'admin'),
      );

      expect(error.status).toBe(403);
      expect(writes()).toEqual([]);
    });
  });

  describe('remove', () => {
    it('answers 403 to an Admin removing an Admin, and deletes nothing', async () => {
      const members = service([...signedInAs('admin'), target('admin')]);

      const error = await errorOf(members.remove(me, workspace.id, other));

      expect(error.status).toBe(403);
      expect(writes()).toEqual([]);
      expect(leaveWorkspaceRooms).not.toHaveBeenCalled();
    });

    it('takes the removed member out of the conversation rooms', async () => {
      const members = service([
        ...signedInAs('owner'),
        target('member'),
        [{ name: 'Target member' }],
        [],
        [],
      ]);

      await members.remove(me, workspace.id, other);

      expect(writes().map((query) => query.kind)).toEqual(['update', 'delete']);
      expect(leaveWorkspaceRooms).toHaveBeenCalledWith(other, workspace.id, []);
      expect(removeFromWorkspaceChannels).toHaveBeenCalledWith(
        expect.anything(),
        workspace.id,
        other,
      );
      expect(leaveChannelRooms).not.toHaveBeenCalled();
    });

    it('takes the removed member out of every channel room of the workspace', async () => {
      removeFromWorkspaceChannels.mockResolvedValueOnce(['ch-1', 'ch-2']);
      const members = service([
        ...signedInAs('owner'),
        target('member'),
        [{ name: 'Target member' }],
        [],
        [],
      ]);

      await members.remove(me, workspace.id, other);

      expect(removeFromWorkspaceGroups).toHaveBeenCalledWith(
        expect.anything(),
        workspace.id,
        other,
      );
      expect(leaveChannelRooms).toHaveBeenCalledWith(other, ['ch-1', 'ch-2']);
    });

    it('removes the member from workspace groups and their rooms too', async () => {
      removeFromWorkspaceGroups.mockResolvedValueOnce(['g-1']);
      const members = service([
        ...signedInAs('owner'),
        target('member'),
        [{ name: 'Target member' }],
        [],
        [],
      ]);

      await members.remove(me, workspace.id, other);

      expect(leaveChannelRooms).toHaveBeenCalledWith(other, ['g-1']);
    });

    it('clears the removed member as assignee in every project and writes automatic history', async () => {
      const members = service([
        ...signedInAs('owner'),
        target('member'),
        [{ name: 'Target member' }],
        [{ id: 'task-1' }],
        [],
        [],
        [],
      ]);

      await members.remove(me, workspace.id, other);

      const [update, history, deletion] = writes();
      expect(update.args.set).toEqual({
        assigneeId: null,
        updatedAt: expect.any(Date),
      });
      expect(history.args.values).toEqual([
        {
          taskId: 'task-1',
          userId: null,
          field: 'assignee',
          oldValue: { id: other, label: 'Target member' },
          newValue: null,
        },
      ]);
      expect(deletion.kind).toBe('delete');
    });

    it('passes the personal rooms read before the deletion and starts channel removal without waiting for the personal reconciliation', async () => {
      workspaceRoomNames.mockResolvedValueOnce(['chat:c-1', 'chat:s-1']);
      removeFromWorkspaceChannels.mockResolvedValueOnce(['ch-1']);
      let finishPersonal!: () => void;
      leaveWorkspaceRooms.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishPersonal = resolve;
          }),
      );
      const members = service([
        ...signedInAs('owner'),
        target('member'),
        [{ name: 'Target member' }],
        [],
        [],
      ]);

      const removing = members.remove(me, workspace.id, other);
      await vi.waitFor(() => expect(leaveWorkspaceRooms).toHaveBeenCalled());

      expect(workspaceRoomNames).toHaveBeenCalledWith(
        expect.anything(),
        workspace.id,
        other,
      );
      expect(leaveWorkspaceRooms).toHaveBeenCalledWith(other, workspace.id, [
        'chat:c-1',
        'chat:s-1',
      ]);
      expect(leaveChannelRooms).toHaveBeenCalledWith(other, ['ch-1']);

      finishPersonal();
      await removing;
    });
  });

  describe('leave', () => {
    it('answers 409 owner_cannot_leave to the Owner', async () => {
      const members = service(signedInAs('owner'));

      expect(await errorOf(members.leave(me, workspace.id))).toMatchObject({
        status: 409,
        body: { errorCode: 'owner_cannot_leave' },
      });
      expect(writes()).toEqual([]);
      expect(leaveWorkspaceRooms).not.toHaveBeenCalled();
    });

    it('takes the member who left out of the conversation rooms', async () => {
      const members = service([
        ...signedInAs('member'),
        [{ name: 'Lena Member' }],
        [],
        [],
      ]);

      await members.leave(me, workspace.id);

      expect(leaveWorkspaceRooms).toHaveBeenCalledWith(me, workspace.id, []);
      expect(removeFromWorkspaceChannels).toHaveBeenCalledWith(
        expect.anything(),
        workspace.id,
        me,
      );
    });

    it('takes a member who left out of every channel room of the workspace', async () => {
      removeFromWorkspaceChannels.mockResolvedValueOnce(['ch-1']);
      const members = service([
        ...signedInAs('member'),
        [{ name: 'Lena Member' }],
        [],
        [],
      ]);

      await members.leave(me, workspace.id);

      expect(removeFromWorkspaceGroups).toHaveBeenCalledWith(
        expect.anything(),
        workspace.id,
        me,
      );
      expect(leaveChannelRooms).toHaveBeenCalledWith(me, ['ch-1']);
    });

    it('takes a member who left out of their group rooms too', async () => {
      removeFromWorkspaceGroups.mockResolvedValueOnce(['g-1']);
      const members = service([
        ...signedInAs('member'),
        [{ name: 'Lena Member' }],
        [],
        [],
      ]);

      await members.leave(me, workspace.id);

      expect(leaveChannelRooms).toHaveBeenCalledWith(me, ['g-1']);
    });

    it('clears the leaving member as assignee in every project and writes automatic history', async () => {
      const members = service([
        ...signedInAs('member'),
        [{ name: 'Lena Member' }],
        [{ id: 'task-1' }],
        [],
        [],
        [],
      ]);

      await members.leave(me, workspace.id);

      const [update, history, deletion] = writes();
      expect(update.args.set).toEqual({
        assigneeId: null,
        updatedAt: expect.any(Date),
      });
      expect(history.args.values).toEqual([
        {
          taskId: 'task-1',
          userId: null,
          field: 'assignee',
          oldValue: { id: me, label: 'Lena Member' },
          newValue: null,
        },
      ]);
      expect(deletion.kind).toBe('delete');
    });

    it('passes the personal rooms read before the deletion and starts channel removal without waiting for the personal reconciliation', async () => {
      workspaceRoomNames.mockResolvedValueOnce(['chat:s-1']);
      removeFromWorkspaceGroups.mockResolvedValueOnce(['g-1']);
      let finishPersonal!: () => void;
      leaveWorkspaceRooms.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishPersonal = resolve;
          }),
      );
      const members = service([
        ...signedInAs('member'),
        [{ name: 'Lena Member' }],
        [],
        [],
      ]);

      const leaving = members.leave(me, workspace.id);
      await vi.waitFor(() => expect(leaveWorkspaceRooms).toHaveBeenCalled());

      expect(workspaceRoomNames).toHaveBeenCalledWith(
        expect.anything(),
        workspace.id,
        me,
      );
      expect(leaveWorkspaceRooms).toHaveBeenCalledWith(me, workspace.id, [
        'chat:s-1',
      ]);
      expect(leaveChannelRooms).toHaveBeenCalledWith(me, ['g-1']);

      finishPersonal();
      await leaving;
    });
  });

  describe('transferOwnership', () => {
    it('answers 400 for the caller before touching the database', async () => {
      const members = service([]);

      expect(
        await errorOf(members.transferOwnership(me, workspace.id, me)),
      ).toMatchObject({
        status: 400,
        body: { errors: [{ path: 'userId', code: 'custom' }] },
      });
      expect(queries).toEqual([]);
    });

    it('answers 403 to an Admin and 404 for a non-member', async () => {
      const byAdmin = service(signedInAs('admin'));
      expect(
        await errorOf(byAdmin.transferOwnership(me, workspace.id, other)),
      ).toMatchObject({ status: 403 });

      const toStranger = service([...signedInAs('owner'), target()]);
      expect(
        await errorOf(toStranger.transferOwnership(me, workspace.id, other)),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    // The unique index `workspace_members_one_owner` allows one Owner at any
    // moment: promoting first would fail.
    it('demotes the old Owner before it promotes the new one', async () => {
      const members = service([
        ...signedInAs('owner'),
        target('admin'),
        [],
        [],
      ]);

      expect(await members.transferOwnership(me, workspace.id, other)).toEqual({
        ...workspace,
        role: 'member',
      });
      expect(writes().map((query) => query.args.set)).toEqual([
        { role: 'member' },
        { role: 'owner' },
      ]);
    });
  });
});
