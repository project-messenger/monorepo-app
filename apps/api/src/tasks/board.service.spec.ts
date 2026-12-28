import { HttpException } from '@nestjs/common';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { ProjectRole } from '../projects/projects.schema.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import type { WorkspaceRole } from '../workspaces/workspaces.schema.js';
import { BoardService } from './board.service.js';

// The database is fake (test/fake-database.ts): what the SQL finds, filters,
// locks and cascades is checked in test/board.e2e-spec.ts. Here we check what
// the service picks from rows and what it writes.
describe('BoardService', () => {
  const me = 'user-me';
  const workspace = { id: 'ws-1', name: 'Dev team' };
  const project = { id: 'pr-1', key: 'SITE', name: 'Site', description: '' };
  const status1 = { id: 'status-1', name: 'Нужно сделать', position: '1024' };
  const status2 = { id: 'status-2', name: 'В работе', position: '2048' };

  const access = (
    workspaceRole: WorkspaceRole = 'member',
    projectRole: ProjectRole | null = 'project_admin',
  ) => [{ ...project, workspaceRole, projectRole }];

  // workspace lock, membership lock, project access, project row lock.
  const locked = [
    [workspace],
    [{ role: 'member' }],
    access(),
    [{ id: project.id }],
  ];

  const projectRooms = {
    emitBoardColumnsUpdated: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  let queries: FakeQuery[];
  let transactions: Record<string, string>[];
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    transactions = fake.transactions;
    return new BoardService(
      fake.db,
      projectRooms as unknown as ProjectRoomsService,
    );
  }
  const writes = () => queries.filter((query) => query.kind !== 'select');

  async function errorOf(promise: Promise<unknown>) {
    const error: unknown = await promise.then(
      () => undefined,
      (err: unknown) => err,
    );
    if (!(error instanceof HttpException)) throw new Error('No HttpException');
    return { status: error.getStatus(), body: error.getResponse() };
  }

  function taskRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'task-1',
      projectId: project.id,
      projectKey: project.key,
      number: 1,
      title: 'Task',
      statusId: status1.id,
      statusName: status1.name,
      authorId: me,
      authorName: 'Olga Owner',
      assigneeId: null,
      assigneeName: null,
      priority: 'medium',
      dueDate: null,
      position: '1024',
      blockedReason: null,
      sourceConversationId: null,
      sourceMessageId: null,
      archivedAt: null,
      createdAt: new Date('2026-12-20T10:00:00.000Z'),
      updatedAt: new Date('2026-12-20T10:00:00.000Z'),
      ...overrides,
    };
  }

  describe('findBoard', () => {
    it('returns every column including empty ones with its active cards in one snapshot', async () => {
      const tasks = service([
        access(),
        [status1, status2],
        [taskRow(), taskRow({ id: 'task-2', position: '2048' })],
      ]);

      const board = await tasks.findBoard(me, workspace.id, project.id, {});

      const selectedTaskFields = queries
        .map((query) => query.args.select)
        .find(
          (fields): fields is Record<string, unknown> =>
            typeof fields === 'object' &&
            fields !== null &&
            'title' in fields &&
            'number' in fields &&
            'statusName' in fields,
        );
      expect(selectedTaskFields).toBeDefined();
      expect(selectedTaskFields).not.toHaveProperty('description');
      expect(transactions).toEqual([
        { isolationLevel: 'repeatable read', accessMode: 'read only' },
      ]);
      expect(board).toEqual([
        {
          ...status1,
          tasks: [
            expect.objectContaining({
              id: 'task-1',
              key: 'SITE-1',
              blockedReason: null,
            }),
            expect.objectContaining({ id: 'task-2', position: '2048' }),
          ],
        },
        { ...status2, tasks: [] },
      ]);
    });

    it('answers 404 to a workspace Admin who has not joined the project', async () => {
      const tasks = service([access('admin', null)]);

      expect(
        await errorOf(tasks.findBoard(me, workspace.id, project.id, {})),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('createColumn', () => {
    it('appends a column after the maximum position and broadcasts the board columns', async () => {
      const created = { id: 'status-3', name: 'Review', position: '3072' };
      const columns = [status1, status2, created];
      const tasks = service([
        ...locked,
        [{ max: status2.position }],
        [created],
        columns,
      ]);

      const result = await tasks.createColumn(me, workspace.id, project.id, {
        name: 'Review',
      });

      expect(result).toEqual(created);
      expect(writes()[0].args.values).toMatchObject({
        projectId: project.id,
        name: 'Review',
        position: '3072',
      });
      expect(projectRooms.emitBoardColumnsUpdated).toHaveBeenCalledWith(
        project.id,
        columns,
      );
    });

    it('starts at 1024 when the project has no columns yet', async () => {
      const created = { id: 'status-3', name: 'Review', position: '1024' };
      const tasks = service([...locked, [{ max: null }], [created], [created]]);

      await tasks.createColumn(me, workspace.id, project.id, {
        name: 'Review',
      });

      expect(writes()[0].args.values).toMatchObject({ position: '1024' });
    });

    it('answers 403 to a Developer', async () => {
      const tasks = service([
        [workspace],
        [{ role: 'member' }],
        access('member', 'developer'),
      ]);

      expect(
        await errorOf(
          tasks.createColumn(me, workspace.id, project.id, { name: 'Review' }),
        ),
      ).toMatchObject({ status: 403 });
      expect(writes()).toEqual([]);
      expect(projectRooms.emitBoardColumnsUpdated).not.toHaveBeenCalled();
    });
  });

  describe('updateColumn', () => {
    it('renames a column, records updatedAt and broadcasts the columns', async () => {
      const current = { id: status1.id, name: status1.name, position: '1024' };
      const updated = { ...current, name: 'Todo' };
      const columns = [updated, status2];
      const tasks = service([...locked, [current], [updated], columns]);

      const result = await tasks.updateColumn(
        me,
        workspace.id,
        project.id,
        current.id,
        { name: 'Todo' },
      );

      expect(result).toEqual(updated);
      expect(writes()[0].args.set).toMatchObject({
        name: 'Todo',
        updatedAt: expect.any(Date),
      });
      expect(projectRooms.emitBoardColumnsUpdated).toHaveBeenCalledWith(
        project.id,
        columns,
      );
    });

    it('is a no-op without a board event when the name is the same', async () => {
      const current = { id: status1.id, name: status1.name, position: '1024' };
      const tasks = service([...locked, [current]]);

      const result = await tasks.updateColumn(
        me,
        workspace.id,
        project.id,
        current.id,
        { name: status1.name },
      );

      expect(result).toEqual(current);
      expect(writes()).toEqual([]);
      expect(projectRooms.emitBoardColumnsUpdated).not.toHaveBeenCalled();
    });

    it('answers 404 for a column of another project', async () => {
      const tasks = service([...locked, []]);

      expect(
        await errorOf(
          tasks.updateColumn(me, workspace.id, project.id, 'foreign', {
            name: 'Todo',
          }),
        ),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('reorderColumns', () => {
    it('updates positions in the given order and broadcasts the columns', async () => {
      const current = [status1, status2];
      const reordered = [
        { ...status2, position: '1024' },
        { ...status1, position: '2048' },
      ];
      const tasks = service([...locked, current, [], [], reordered]);

      const result = await tasks.reorderColumns(me, workspace.id, project.id, {
        columnIds: [status2.id, status1.id],
      });

      expect(result).toEqual(reordered);
      expect(writes().map((query) => query.args.set)).toEqual([
        { position: '1024', updatedAt: expect.any(Date) },
        { position: '2048', updatedAt: expect.any(Date) },
      ]);
      expect(projectRooms.emitBoardColumnsUpdated).toHaveBeenCalledWith(
        project.id,
        reordered,
      );
    });

    it('answers 400 when the list does not contain every column of the project', async () => {
      const tasks = service([...locked, [status1, status2]]);

      expect(
        await errorOf(
          tasks.reorderColumns(me, workspace.id, project.id, {
            columnIds: [status1.id],
          }),
        ),
      ).toMatchObject({ status: 400 });
      expect(writes()).toEqual([]);
      expect(projectRooms.emitBoardColumnsUpdated).not.toHaveBeenCalled();
    });

    it('answers 400 when the list repeats a column even with the same length', async () => {
      const tasks = service([...locked, [status1, status2]]);

      expect(
        await errorOf(
          tasks.reorderColumns(me, workspace.id, project.id, {
            columnIds: [status1.id, status1.id],
          }),
        ),
      ).toMatchObject({ status: 400 });
      expect(writes()).toEqual([]);
      expect(projectRooms.emitBoardColumnsUpdated).not.toHaveBeenCalled();
    });
  });

  describe('removeColumn', () => {
    it('deletes an empty column, clears GitHub transition references and broadcasts the remaining columns', async () => {
      const columns = [status1];
      const tasks = service([
        ...locked,
        [status1, status2],
        [],
        [],
        [],
        columns,
      ]);

      await tasks.removeColumn(me, workspace.id, project.id, status2.id);

      expect(writes().map((query) => query.kind)).toEqual(['update', 'delete']);
      expect(writes()[0].args.set).toMatchObject({
        version: expect.anything(),
        openedStatusId: expect.anything(),
        reopenedStatusId: expect.anything(),
        mergedStatusId: expect.anything(),
        closedStatusId: expect.anything(),
      });
      expect(projectRooms.emitBoardColumnsUpdated).toHaveBeenCalledWith(
        project.id,
        columns,
      );
    });

    it('answers 409 last_column to deleting the only column, even with tasks', async () => {
      const tasks = service([...locked, [status1]]);

      expect(
        await errorOf(
          tasks.removeColumn(me, workspace.id, project.id, status1.id),
        ),
      ).toMatchObject({ status: 409, body: { errorCode: 'last_column' } });
      expect(writes()).toEqual([]);
      expect(projectRooms.emitBoardColumnsUpdated).not.toHaveBeenCalled();
    });

    it('answers 409 column_not_empty when tasks (active or archived) remain', async () => {
      const tasks = service([
        ...locked,
        [status1, status2],
        [{ id: 'task-1' }],
      ]);

      expect(
        await errorOf(
          tasks.removeColumn(me, workspace.id, project.id, status2.id),
        ),
      ).toMatchObject({ status: 409, body: { errorCode: 'column_not_empty' } });
      expect(writes()).toEqual([]);
    });

    it('answers 404 for a column that is not in the project', async () => {
      const tasks = service([...locked, [status1, status2]]);

      expect(
        await errorOf(
          tasks.removeColumn(me, workspace.id, project.id, 'foreign'),
        ),
      ).toMatchObject({ status: 404 });
    });
  });
});
