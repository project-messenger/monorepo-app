import { HttpException } from '@nestjs/common';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { ChannelsService } from '../conversations/channels.service.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import type { WorkspaceRole } from '../workspaces/workspaces.schema.js';
import type { ProjectRole } from './projects.schema.js';
import { ProjectsService } from './projects.service.js';

// The database is fake (test/fake-database.ts): what the queries find and lock
// is checked against real PostgreSQL in test/projects.e2e-spec.ts. Here — the
// answer the service picks from the rows it gets, and what it writes.
describe('ProjectsService', () => {
  const me = 'user-me';
  const other = 'user-other';
  const workspace = { id: 'ws-1', name: 'Dev team' };
  const project = { id: 'pr-1', key: 'SITE', name: 'Site', description: '' };
  // The answers of lockMembership(): the workspace row, then the caller's role.
  const signedInAs = (role: WorkspaceRole) => [[workspace], [{ role }]];
  // The answer of findProjectAccess(): the project with the caller's roles.
  const access = (
    workspaceRole: WorkspaceRole,
    projectRole: ProjectRole | null,
  ) => [{ ...project, workspaceRole, projectRole }];

  const createDefaultChannel = vi.fn(() => Promise.resolve('channel-1'));
  const joinProjectChannelRooms = vi.fn(() => Promise.resolve());
  const channels = { createDefaultChannel, joinProjectChannelRooms };
  const joinProjectRooms = vi.fn(() => Promise.resolve());
  const clearProjectRoom = vi.fn();
  const projectRooms = { joinProjectRooms, clearProjectRoom };

  let queries: FakeQuery[];
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    return new ProjectsService(
      fake.db,
      channels as unknown as ChannelsService,
      projectRooms as unknown as ProjectRoomsService,
    );
  }
  const writes = () => queries.filter((query) => query.kind !== 'select');

  beforeEach(() => {
    createDefaultChannel.mockClear();
    joinProjectChannelRooms.mockClear();
    joinProjectRooms.mockClear();
    clearProjectRoom.mockClear();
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
    it('answers 404 to a non-member of the workspace', async () => {
      const projects = service([[]]);

      expect(await errorOf(projects.findAll(me, workspace.id))).toMatchObject({
        status: 404,
      });
    });

    it('gives a Member only their projects: an inner join', async () => {
      const projects = service([[{ role: 'member' }], []]);

      await projects.findAll(me, workspace.id);

      expect(queries[1].args).toHaveProperty('innerJoin');
      expect(queries[1].args).not.toHaveProperty('leftJoin');
    });

    it.each(['owner', 'admin'] as const)(
      'gives the %s every project: a left join',
      async (role) => {
        const rows = [{ ...project, role: null }];
        const projects = service([[{ role }], rows]);

        expect(await projects.findAll(me, workspace.id)).toEqual(rows);
        expect(queries[1].args).toHaveProperty('leftJoin');
      },
    );
  });

  describe('create', () => {
    const created = [project];

    it('makes the creator Project Admin and adds the members', async () => {
      const projects = service([
        ...signedInAs('admin'),
        [{ userId: other }],
        created,
        [],
        [],
      ]);

      const result = await projects.create(me, workspace.id, {
        key: 'SITE',
        name: 'Site',
        members: [{ userId: other, role: 'developer' }],
      });

      expect(result).toEqual({ ...project, role: 'project_admin' });
      expect(createDefaultChannel).toHaveBeenCalledWith(
        expect.anything(),
        project.id,
        workspace.id,
        [me, other],
      );
      expect(joinProjectChannelRooms).toHaveBeenCalledWith(
        project.id,
        'channel-1',
        [me, other],
      );
      expect(joinProjectRooms).toHaveBeenCalledWith(project.id, [me, other]);
      expect(writes().map((query) => query.args.values)).toEqual([
        {
          workspaceId: workspace.id,
          key: 'SITE',
          name: 'Site',
          description: '',
        },
        [
          { projectId: project.id, name: 'Нужно сделать', position: '1024' },
          { projectId: project.id, name: 'В работе', position: '2048' },
          { projectId: project.id, name: 'На проверке', position: '3072' },
          { projectId: project.id, name: 'Готово', position: '4096' },
        ],
        [
          {
            projectId: project.id,
            workspaceId: workspace.id,
            userId: me,
            role: 'project_admin',
          },
          {
            projectId: project.id,
            workspaceId: workspace.id,
            userId: other,
            role: 'developer',
          },
        ],
      ]);
    });

    it('does not look the members up when there are none', async () => {
      const projects = service([...signedInAs('owner'), created, [], []]);

      await projects.create(me, workspace.id, { key: 'SITE', name: 'Site' });

      expect(queries.map((query) => query.kind)).toEqual([
        'select',
        'select',
        'insert',
        'insert',
        'insert',
      ]);
      expect(createDefaultChannel).toHaveBeenCalledWith(
        expect.anything(),
        project.id,
        workspace.id,
        [me],
      );
      expect(joinProjectChannelRooms).toHaveBeenCalledWith(
        project.id,
        'channel-1',
        [me],
      );
    });

    it('answers 403 to a Member', async () => {
      const projects = service(signedInAs('member'));

      expect(
        await errorOf(
          projects.create(me, workspace.id, { key: 'SITE', name: 'Site' }),
        ),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });

    it('answers 404 when a user from members is not in the workspace', async () => {
      const projects = service([...signedInAs('owner'), []]);

      const error = await errorOf(
        projects.create(me, workspace.id, {
          key: 'SITE',
          name: 'Site',
          members: [{ userId: other, role: 'developer' }],
        }),
      );

      expect(error.status).toBe(404);
      expect(writes()).toEqual([]);
    });

    it('answers 400 when the creator is in members, after the role check', async () => {
      const projects = service(signedInAs('owner'));

      const error = await errorOf(
        projects.create(me, workspace.id, {
          key: 'SITE',
          name: 'Site',
          members: [{ userId: me, role: 'developer' }],
        }),
      );

      expect(error.status).toBe(400);
      expect(queries).toHaveLength(2);
      expect(writes()).toEqual([]);
    });

    it('answers 404, not 400, to a stranger who lists themselves', async () => {
      const projects = service([[workspace], []]);

      expect(
        await errorOf(
          projects.create(me, workspace.id, {
            key: 'SITE',
            name: 'Site',
            members: [{ userId: me, role: 'developer' }],
          }),
        ),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('findOne', () => {
    it('gives the caller’s project role, null when not in it', async () => {
      const projects = service([access('owner', null)]);

      expect(await projects.findOne(me, workspace.id, project.id)).toEqual({
        ...project,
        role: null,
      });
    });

    it('answers 404 to a Member who is not in the project', async () => {
      const projects = service([access('member', null)]);

      expect(
        await errorOf(projects.findOne(me, workspace.id, project.id)),
      ).toMatchObject({ status: 404 });
    });

    it('answers 404 when there is no such project', async () => {
      const projects = service([[]]);

      expect(
        await errorOf(projects.findOne(me, workspace.id, project.id)),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('update', () => {
    it('changes only the given fields and updatedAt', async () => {
      const projects = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [{ id: project.id, key: project.key }],
        [{ ...project, description: 'New' }],
      ]);

      const result = await projects.update(me, workspace.id, project.id, {
        description: 'New',
      });

      expect(result).toEqual({
        ...project,
        description: 'New',
        role: 'project_admin',
      });
      const [update] = writes();
      expect(update.args.set).toEqual({
        description: 'New',
        updatedAt: expect.any(Date),
      });
    });

    it('changes the key and resets numbering when there are no tasks', async () => {
      const projects = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [
          {
            id: project.id,
            key: project.key,
            name: project.name,
            description: project.description,
          },
        ],
        [],
        [{ ...project, key: 'NEW' }],
      ]);

      const result = await projects.update(me, workspace.id, project.id, {
        key: 'NEW',
      });

      expect(result).toEqual({ ...project, key: 'NEW', role: 'project_admin' });
      expect(writes()[0].args.set).toEqual({
        key: 'NEW',
        nextTaskNumber: 1,
        updatedAt: expect.any(Date),
      });
    });

    it('refuses to change the key while the project has tasks', async () => {
      const projects = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [{ id: project.id, key: project.key }],
        [{ id: 'task-1' }],
      ]);

      expect(
        await errorOf(
          projects.update(me, workspace.id, project.id, { key: 'NEW' }),
        ),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'project_key_locked' },
      });
      expect(writes()).toEqual([]);
    });

    it('treats the same normalized key as a no-op even while tasks exist', async () => {
      const projects = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
        [
          {
            id: project.id,
            key: project.key,
            name: project.name,
            description: project.description,
          },
        ],
      ]);

      const result = await projects.update(me, workspace.id, project.id, {
        key: 'SITE',
      });

      expect(result).toEqual({ ...project, role: 'project_admin' });
      // No task lookup and no UPDATE: the response keeps the stored values.
      expect(queries).toHaveLength(4);
      expect(writes()).toEqual([]);
    });

    it.each([
      ['a Developer', 'member', 'developer'],
      ['an Owner who has not joined', 'owner', null],
    ] as const)('answers 403 to %s', async (_, ws, pr) => {
      const projects = service([...signedInAs(ws), access(ws, pr)]);

      expect(
        await errorOf(
          projects.update(me, workspace.id, project.id, { name: 'X' }),
        ),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });
  });

  describe('remove', () => {
    it('lets an Admin who is not in the project delete it', async () => {
      const projects = service([
        ...signedInAs('admin'),
        access('admin', null),
        [],
      ]);

      await projects.remove(me, workspace.id, project.id);

      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(clearProjectRoom).toHaveBeenCalledWith(project.id);
    });

    it('answers 403 to a Project Admin who is a workspace Member', async () => {
      const projects = service([
        ...signedInAs('member'),
        access('member', 'project_admin'),
      ]);

      expect(
        await errorOf(projects.remove(me, workspace.id, project.id)),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
    });

    it('answers 404, not 403, to a Member who is not in the project', async () => {
      const projects = service([
        ...signedInAs('member'),
        access('member', null),
      ]);

      expect(
        await errorOf(projects.remove(me, workspace.id, project.id)),
      ).toMatchObject({ status: 404 });
    });
  });
});
