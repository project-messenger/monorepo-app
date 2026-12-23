import { HttpException } from '@nestjs/common';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { ChannelsService } from '../conversations/channels.service.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import type { WorkspaceRole } from '../workspaces/workspaces.schema.js';
import { ProjectMembersService } from './project-members.service.js';
import type { ProjectRole } from './projects.schema.js';

// The database is fake (test/fake-database.ts): what the queries find and lock
// is checked against real PostgreSQL in test/projects.e2e-spec.ts. Here — the
// answer the service picks from the rows it gets, and what it writes.
describe('ProjectMembersService', () => {
  const me = 'user-me';
  const other = 'user-other';
  const workspace = { id: 'ws-1', name: 'Dev team' };
  const project = { id: 'pr-1', key: 'SITE', name: 'Site', description: '' };
  const signedInAs = (role: WorkspaceRole) => [[workspace], [{ role }]];
  const access = (
    workspaceRole: WorkspaceRole,
    projectRole: ProjectRole | null,
  ) => [{ ...project, workspaceRole, projectRole }];
  // Both steps every change starts with: lockMembership(), findProjectAccess().
  const actingAs = (ws: WorkspaceRole, pr: ProjectRole | null) => [
    ...signedInAs(ws),
    access(ws, pr),
  ];
  const memberRow = (userId: string, role: ProjectRole = 'developer') => ({
    userId,
    name: 'Ann',
    email: 'ann@example.test',
    role,
    joinedAt: new Date('2026-12-01T10:00:00Z'),
  });
  const asJson = (row: ReturnType<typeof memberRow>) => ({
    ...row,
    joinedAt: '2026-12-01T10:00:00.000Z',
  });

  const addToPublicChannels = vi.fn(() => Promise.resolve([] as string[]));
  const removeFromProjectChannels = vi.fn(() =>
    Promise.resolve([] as string[]),
  );
  const joinChannelRooms = vi.fn(() => Promise.resolve());
  const leaveChannelRooms = vi.fn(() => Promise.resolve());
  const channels = {
    addToPublicChannels,
    removeFromProjectChannels,
    joinChannelRooms,
    leaveChannelRooms,
  };
  const joinProjectRooms = vi.fn(() => Promise.resolve());
  const leaveProjectRooms = vi.fn(() => Promise.resolve());
  const emitTaskUpdated = vi.fn();
  const projectRooms = {
    joinProjectRooms,
    leaveProjectRooms,
    emitTaskUpdated,
  };

  let queries: FakeQuery[];
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    return new ProjectMembersService(
      fake.db,
      channels as unknown as ChannelsService,
      projectRooms as unknown as ProjectRoomsService,
    );
  }
  const writes = () => queries.filter((query) => query.kind !== 'select');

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
    it('gives joinedAt as an ISO string', async () => {
      const members = service([access('member', 'developer'), [memberRow(me)]]);

      expect(await members.findAll(me, workspace.id, project.id)).toEqual([
        asJson(memberRow(me)),
      ]);
    });

    it('answers 403 to an Owner who has not joined', async () => {
      const members = service([access('owner', null)]);

      expect(
        await errorOf(members.findAll(me, workspace.id, project.id)),
      ).toMatchObject({ status: 403 });
    });
  });

  describe('add', () => {
    it('lets a Project Admin add a workspace member', async () => {
      const members = service([
        ...actingAs('member', 'project_admin'),
        [{ role: 'member' }],
        [],
        [],
        [memberRow(other)],
      ]);

      expect(
        await members.add(me, workspace.id, project.id, other, 'developer'),
      ).toEqual(asJson(memberRow(other)));
      expect(writes()[0].args.values).toEqual({
        projectId: project.id,
        workspaceId: workspace.id,
        userId: other,
        role: 'developer',
      });
      expect(addToPublicChannels).toHaveBeenCalledWith(
        expect.anything(),
        project.id,
        other,
      );
      expect(joinChannelRooms).not.toHaveBeenCalled();
    });

    it('puts the new member into the public channel rooms after the commit', async () => {
      addToPublicChannels.mockResolvedValueOnce(['ch-1']);
      const members = service([
        ...actingAs('member', 'project_admin'),
        [{ role: 'member' }],
        [],
        [],
        [memberRow(other)],
      ]);

      await members.add(me, workspace.id, project.id, other, 'developer');

      expect(joinChannelRooms).toHaveBeenCalledWith(other, ['ch-1']);
      expect(joinProjectRooms).toHaveBeenCalledWith(project.id, [other]);
    });

    it('lets an Owner who has not joined add themselves', async () => {
      const members = service([
        ...actingAs('owner', null),
        [{ role: 'owner' }],
        [],
        [],
        [memberRow(me, 'project_admin')],
      ]);

      await members.add(me, workspace.id, project.id, me, 'project_admin');

      expect(writes().map((query) => query.kind)).toEqual(['insert']);
    });

    it.each([
      ['an Owner adding someone else', 'owner', null],
      ['a Developer', 'member', 'developer'],
    ] as const)('answers 403 to %s, before the target', async (_, ws, pr) => {
      const members = service(actingAs(ws, pr));

      expect(
        await errorOf(
          members.add(me, workspace.id, project.id, other, 'developer'),
        ),
      ).toMatchObject({ status: 403 });
      expect(queries).toHaveLength(3);
    });

    it('answers 404 when the user is not in the workspace', async () => {
      const members = service([...actingAs('member', 'project_admin'), []]);

      expect(
        await errorOf(
          members.add(me, workspace.id, project.id, other, 'developer'),
        ),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    it('answers 409 already_project_member', async () => {
      const members = service([
        ...actingAs('member', 'project_admin'),
        [{ role: 'member' }],
        [{ role: 'developer' }],
      ]);

      const error = await errorOf(
        members.add(me, workspace.id, project.id, other, 'developer'),
      );

      expect(error).toMatchObject({
        status: 409,
        body: { errorCode: 'already_project_member' },
      });
      expect(writes()).toEqual([]);
    });
  });

  describe('updateRole', () => {
    it('lets a workspace Admin in the project change their own role', async () => {
      const members = service([
        ...actingAs('admin', 'developer'),
        [{ userId: me }],
        [memberRow(me, 'project_admin')],
      ]);

      const result = await members.updateRole(
        me,
        workspace.id,
        project.id,
        me,
        'project_admin',
      );

      expect(result.role).toBe('project_admin');
      expect(writes()[0].args.set).toEqual({ role: 'project_admin' });
    });

    it('answers 403 to a Developer, before the target', async () => {
      const members = service(actingAs('member', 'developer'));

      expect(
        await errorOf(
          members.updateRole(me, workspace.id, project.id, other, 'developer'),
        ),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });

    it('answers 404 when the user is not in the project', async () => {
      const members = service([...actingAs('member', 'project_admin'), []]);

      expect(
        await errorOf(
          members.updateRole(me, workspace.id, project.id, other, 'developer'),
        ),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('remove', () => {
    it('lets a Project Admin remove themselves', async () => {
      const members = service([
        ...actingAs('member', 'project_admin'),
        [{ userId: me }],
        [{ name: 'Olga Owner' }],
        [],
      ]);

      await members.remove(me, workspace.id, project.id, me);

      expect(writes().map((query) => query.kind)).toEqual(['delete', 'update']);
      expect(removeFromProjectChannels).toHaveBeenCalledWith(
        expect.anything(),
        project.id,
        me,
      );
      expect(leaveChannelRooms).not.toHaveBeenCalled();
    });

    it('takes the removed member’s sockets out of the project channel rooms', async () => {
      removeFromProjectChannels.mockResolvedValueOnce(['ch-1', 'ch-2']);
      const members = service([
        ...actingAs('member', 'project_admin'),
        [{ userId: other }],
        [{ name: 'Denis Dev' }],
        [],
      ]);

      await members.remove(me, workspace.id, project.id, other);

      expect(leaveChannelRooms).toHaveBeenCalledWith(other, ['ch-1', 'ch-2']);
    });

    it('clears the removed member as assignee and writes automatic history', async () => {
      const members = service([
        ...actingAs('member', 'project_admin'),
        [{ userId: other }],
        [{ name: 'Denis Dev' }],
        [{ id: 'task-1' }, { id: 'task-2' }],
        [],
        [],
        [],
      ]);

      await members.remove(me, workspace.id, project.id, other);

      const [update, history] = writes().slice(1);
      expect(update.kind).toBe('update');
      expect(update.args.set).toEqual({
        assigneeId: null,
        updatedAt: expect.any(Date),
      });
      expect(history.args.values).toEqual([
        {
          taskId: 'task-1',
          userId: null,
          field: 'assignee',
          oldValue: { id: other, label: 'Denis Dev' },
          newValue: null,
        },
        {
          taskId: 'task-2',
          userId: null,
          field: 'assignee',
          oldValue: { id: other, label: 'Denis Dev' },
          newValue: null,
        },
      ]);
    });

    it('answers 403 to a workspace Owner who is a Developer', async () => {
      const members = service(actingAs('owner', 'developer'));

      expect(
        await errorOf(members.remove(me, workspace.id, project.id, other)),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });

    it('answers 404 when the user is not in the project', async () => {
      const members = service([...actingAs('member', 'project_admin'), []]);

      expect(
        await errorOf(members.remove(me, workspace.id, project.id, other)),
      ).toMatchObject({ status: 404 });
    });
  });
});
