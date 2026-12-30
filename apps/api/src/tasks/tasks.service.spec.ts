import { HttpException } from '@nestjs/common';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { ChannelsService } from '../conversations/channels.service.js';
import type { ProjectRole } from '../projects/projects.schema.js';
import type { WorkspaceRole } from '../workspaces/workspaces.schema.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import { TasksService } from './tasks.service.js';

// The database is fake (test/fake-database.ts): what the SQL finds, filters,
// locks and cascades is checked in test/tasks.e2e-spec.ts. Here we check what
// the service picks from rows and what it writes.
describe('TasksService', () => {
  const me = 'user-me';
  const other = 'user-other';
  const workspace = { id: 'ws-1', name: 'Dev team' };
  const project = { id: 'pr-1', key: 'SITE', name: 'Site', description: '' };
  const status1 = { id: 'status-1', name: 'Нужно сделать' };
  const status2 = { id: 'status-2', name: 'В работе' };
  const conversationId = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
  const discussionId = '7a2e3d4c-5b6f-4a71-9c8d-0e1f2a3b4c5d';

  const access = (
    workspaceRole: WorkspaceRole = 'member',
    projectRole: ProjectRole | null = 'project_admin',
  ) => [{ ...project, workspaceRole, projectRole }];

  function taskRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'task-1',
      projectId: project.id,
      projectKey: project.key,
      number: 1,
      discussionConversationId: discussionId,
      title: 'Task',
      description: '',
      statusId: status1.id,
      statusName: status1.name,
      authorId: me,
      authorName: 'Olga Owner',
      assigneeId: null as string | null,
      assigneeName: null as string | null,
      priority: 'medium' as 'low' | 'medium' | 'high' | 'urgent',
      dueDate: null as string | null,
      position: '1024',
      blockedReason: null as string | null,
      sourceConversationId: null as string | null,
      sourceMessageId: null as string | null,
      archivedAt: null as Date | null,
      createdAt: new Date('2026-12-20T10:00:00.000Z'),
      updatedAt: new Date('2026-12-20T10:00:00.000Z'),
      ...overrides,
    };
  }

  function checklistRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'item-1',
      text: 'Step',
      isDone: false,
      position: '1024',
      createdAt: new Date('2026-12-20T10:00:00.000Z'),
      updatedAt: new Date('2026-12-20T10:00:00.000Z'),
      ...overrides,
    };
  }

  // workspace lock, membership lock, project access, project row lock.
  const locked = [
    [workspace],
    [{ role: 'member' }],
    access(),
    [{ id: project.id }],
  ];

  const projectRooms = {
    emitTaskCreated: vi.fn(),
    emitTaskUpdated: vi.fn(),
    emitTaskArchived: vi.fn(),
    emitTaskRestored: vi.fn(),
    emitTaskDeleted: vi.fn(),
    emitTaskMoved: vi.fn(),
  };
  const channels = {
    joinProjectChannelRooms: vi.fn(() => Promise.resolve()),
    clearConversationRoom: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  let queries: FakeQuery[];
  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    return new TasksService(
      fake.db,
      projectRooms as unknown as ProjectRoomsService,
      channels as unknown as ChannelsService,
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

  describe('findStatuses', () => {
    it('returns every status of the project with its name', async () => {
      const rows = [
        { id: status1.id, name: status1.name },
        { id: status2.id, name: status2.name },
      ];
      const tasks = service([access(), rows]);

      expect(await tasks.findStatuses(me, workspace.id, project.id)).toEqual(
        rows,
      );
    });

    it('answers 404 to a non-member of the project', async () => {
      const tasks = service([access('member', null)]);

      expect(
        await errorOf(tasks.findStatuses(me, workspace.id, project.id)),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('findAll', () => {
    it('returns short cards with the project key and without description', async () => {
      const tasks = service([
        access(),
        [
          taskRow({
            description: 'Secret description',
            assigneeId: other,
            assigneeName: 'Denis Dev',
            dueDate: '2026-12-31',
            sourceConversationId: conversationId,
            sourceMessageId: '9001',
          }),
        ],
      ]);

      const result = await tasks.findAll(me, workspace.id, project.id, {});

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
      expect(result).toEqual([
        {
          id: 'task-1',
          key: 'SITE-1',
          number: 1,
          projectId: project.id,
          discussionConversationId: discussionId,
          title: 'Task',
          status: { id: status1.id, name: status1.name },
          priority: 'medium',
          dueDate: '2026-12-31',
          position: '1024',
          assignee: { id: other, name: 'Denis Dev' },
          author: { id: me, name: 'Olga Owner' },
          source: { conversationId, messageId: '9001' },
          blockedReason: null,
          archivedAt: null,
          createdAt: '2026-12-20T10:00:00.000Z',
          updatedAt: '2026-12-20T10:00:00.000Z',
        },
      ]);
      expect(result[0]).not.toHaveProperty('description');
      expect(result[0]).not.toHaveProperty('checklist');
    });

    it('answers 404 to a workspace Admin who has not joined the project', async () => {
      const tasks = service([access('admin', null)]);

      expect(
        await errorOf(tasks.findAll(me, workspace.id, project.id, {})),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('findOne', () => {
    it('returns the full task with description, source and checklist', async () => {
      const tasks = service([
        access(),
        [
          taskRow({
            description: 'Details',
            sourceConversationId: conversationId,
            sourceMessageId: '9001',
          }),
        ],
        [checklistRow(), checklistRow({ id: 'item-2', position: '2048' })],
      ]);

      expect(
        await tasks.findOne(me, workspace.id, project.id, 'task-1'),
      ).toMatchObject({
        id: 'task-1',
        key: 'SITE-1',
        description: 'Details',
        source: { conversationId, messageId: '9001' },
        checklist: [
          {
            id: 'item-1',
            text: 'Step',
            isDone: false,
            position: '1024',
            createdAt: '2026-12-20T10:00:00.000Z',
            updatedAt: '2026-12-20T10:00:00.000Z',
          },
          { id: 'item-2', position: '2048' },
        ],
      });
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
      expect(selectedTaskFields).toHaveProperty('description');
    });

    it('answers 404 for a missing task', async () => {
      const tasks = service([access(), []]);

      expect(
        await errorOf(tasks.findOne(me, workspace.id, project.id, 'missing')),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('create', () => {
    it('takes the number from the project counter, appends to the status and saves checklist in order', async () => {
      const tasks = service([
        ...locked,
        [status1],
        [{ id: other, name: 'Denis Dev' }],
        [{ id: conversationId }],
        [{ id: '9001' }],
        [{ next: 6 }],
        [{ max: '2048' }],
        [{ id: 'task-1' }],
        [{ id: discussionId }],
        [{ userId: me }, { userId: other }],
        [{ id: 'row-1' }, { id: 'row-2' }],
        [{ id: 'item-1' }],
        [
          taskRow({
            number: 5,
            title: 'New',
            description: 'Details',
            assigneeId: other,
            assigneeName: 'Denis Dev',
            priority: 'high',
            dueDate: '2026-12-31',
            position: '3072',
            sourceConversationId: conversationId,
            sourceMessageId: '9001',
            discussionConversationId: discussionId,
          }),
        ],
        [
          checklistRow(),
          checklistRow({
            id: 'item-2',
            text: 'Second',
            isDone: true,
            position: '2048',
          }),
        ],
      ]);

      const result = await tasks.create(me, workspace.id, project.id, {
        title: 'New',
        description: 'Details',
        assigneeId: other,
        priority: 'high',
        dueDate: '2026-12-31',
        source: { conversationId, messageId: '9001' },
        checklist: [{ text: 'First' }, { text: 'Second', isDone: true }],
      });

      expect(result).toMatchObject({
        id: 'task-1',
        key: 'SITE-5',
        number: 5,
        status: { id: status1.id, name: status1.name },
        position: '3072',
        source: { conversationId, messageId: '9001' },
        checklist: [
          { id: 'item-1', text: 'Step', position: '1024' },
          { id: 'item-2', text: 'Second', position: '2048' },
        ],
      });
      // Counter update, task insert, discussion and its members, checklist.
      expect(writes()[0].kind).toBe('update');
      expect(writes()[1].kind).toBe('insert');
      expect(writes()[1].args.values).toEqual({
        projectId: project.id,
        number: 5,
        title: 'New',
        description: 'Details',
        statusId: status1.id,
        authorId: me,
        assigneeId: other,
        priority: 'high',
        dueDate: '2026-12-31',
        position: '3072',
        sourceConversationKind: 'channel',
        sourceConversationId: conversationId,
        sourceMessageId: '9001',
      });
      expect(writes()[2].args.values).toEqual({
        workspaceId: workspace.id,
        kind: 'task',
        projectId: project.id,
        taskId: 'task-1',
      });
      expect(writes()[3].args.values).toEqual([
        { conversationId: discussionId, userId: me },
        { conversationId: discussionId, userId: other },
      ]);
      expect(writes()[4].args.values).toEqual([
        {
          taskId: 'task-1',
          text: 'First',
          isDone: false,
          position: '1024',
        },
        {
          taskId: 'task-1',
          text: 'Second',
          isDone: true,
          position: '2048',
        },
      ]);
      expect(channels.joinProjectChannelRooms).toHaveBeenCalledWith(
        project.id,
        discussionId,
        [me, other],
      );
    });

    it('uses the first status, medium priority, empty description and the first position by default', async () => {
      const tasks = service([
        ...locked,
        [status1],
        [{ next: 2 }],
        [{ max: null }],
        [{ id: 'task-1' }],
        [{ id: discussionId }],
        [{ userId: me }],
        [{ id: 'row-1' }],
        [taskRow({ discussionConversationId: discussionId })],
        [],
      ]);

      const result = await tasks.create(me, workspace.id, project.id, {
        title: 'Task',
      });

      expect(result).toMatchObject({
        key: 'SITE-1',
        number: 1,
        description: '',
        priority: 'medium',
        dueDate: null,
        assignee: null,
        source: null,
        position: '1024',
        checklist: [],
      });
      expect(writes()[1].args.values).toMatchObject({
        number: 1,
        description: '',
        statusId: status1.id,
        priority: 'medium',
        dueDate: null,
        assigneeId: null,
        position: '1024',
        sourceConversationId: null,
        sourceMessageId: null,
      });
      // No checklist insert: task, discussion and member row only.
      expect(writes().map((query) => query.kind)).toEqual([
        'update',
        'insert',
        'insert',
        'insert',
      ]);
    });

    it('answers 400 when statusId is not a status of the project, before taking a number', async () => {
      const tasks = service([...locked, []]);

      expect(
        await errorOf(
          tasks.create(me, workspace.id, project.id, {
            title: 'Task',
            statusId: 'foreign-status',
          }),
        ),
      ).toMatchObject({ status: 400 });
      expect(writes()).toEqual([]);
    });

    it('answers 400 when the assignee is not a member of the project', async () => {
      const tasks = service([...locked, [status1], []]);

      expect(
        await errorOf(
          tasks.create(me, workspace.id, project.id, {
            title: 'Task',
            assigneeId: other,
          }),
        ),
      ).toMatchObject({ status: 400 });
      expect(writes()).toEqual([]);
    });

    it('answers 404 when the source message is not accessible and creates nothing', async () => {
      const tasks = service([...locked, [status1], []]);

      expect(
        await errorOf(
          tasks.create(me, workspace.id, project.id, {
            title: 'Task',
            source: { conversationId, messageId: '9001' },
          }),
        ),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });
  });

  describe('update', () => {
    it('writes history only for changed fields and moves the task to the end on status change', async () => {
      const current = taskRow({
        title: 'Old',
        description: 'Old description',
        priority: 'low',
        dueDate: '2026-12-20',
        assigneeId: other,
        assigneeName: 'Denis Dev',
      });
      const updated = taskRow({
        title: 'New',
        description: 'New description',
        priority: 'high',
        dueDate: null,
        assigneeId: me,
        assigneeName: 'Olga Owner',
        statusId: status2.id,
        statusName: status2.name,
        position: '5120',
      });
      const tasks = service([
        ...locked,
        [current],
        [{ id: me, name: 'Olga Owner' }],
        [status2],
        [{ max: '4096' }],
        [],
        [],
        [updated],
        [],
      ]);

      const result = await tasks.update(
        me,
        workspace.id,
        project.id,
        'task-1',
        {
          title: 'New',
          description: 'New description',
          priority: 'high',
          dueDate: null,
          assigneeId: me,
          statusId: status2.id,
        },
      );

      expect(result).toMatchObject({
        title: 'New',
        description: 'New description',
        priority: 'high',
        dueDate: null,
        assignee: { id: me, name: 'Olga Owner' },
        status: { id: status2.id, name: status2.name },
        position: '5120',
      });
      // Task update + six history entries.
      expect(writes()[0].args.set).toMatchObject({
        title: 'New',
        description: 'New description',
        priority: 'high',
        dueDate: null,
        assigneeId: me,
        statusId: status2.id,
        position: '5120',
        updatedAt: expect.any(Date),
      });
      expect(writes()[1].args.values).toEqual([
        {
          taskId: 'task-1',
          userId: me,
          field: 'title',
          oldValue: 'Old',
          newValue: 'New',
        },
        {
          taskId: 'task-1',
          userId: me,
          field: 'description',
          oldValue: 'Old description',
          newValue: 'New description',
        },
        {
          taskId: 'task-1',
          userId: me,
          field: 'priority',
          oldValue: 'low',
          newValue: 'high',
        },
        {
          taskId: 'task-1',
          userId: me,
          field: 'dueDate',
          oldValue: '2026-12-20',
          newValue: null,
        },
        {
          taskId: 'task-1',
          userId: me,
          field: 'assignee',
          oldValue: { id: other, label: 'Denis Dev' },
          newValue: { id: me, label: 'Olga Owner' },
        },
        {
          taskId: 'task-1',
          userId: me,
          field: 'status',
          oldValue: { id: status1.id, label: status1.name },
          newValue: { id: status2.id, label: status2.name },
        },
      ]);
    });

    it('writes nothing for a no-op update', async () => {
      const current = taskRow({
        title: 'Same',
        description: 'Same description',
        priority: 'medium',
        dueDate: null,
        statusId: status1.id,
      });
      const tasks = service([...locked, [current], [current], []]);

      const result = await tasks.update(
        me,
        workspace.id,
        project.id,
        'task-1',
        {
          title: 'Same',
          description: 'Same description',
          priority: 'medium',
          dueDate: null,
          assigneeId: null,
          statusId: status1.id,
        },
      );

      expect(result).toMatchObject({ id: 'task-1', key: 'SITE-1' });
      expect(writes()).toEqual([]);
    });

    it('answers 400 when statusId is not a status of the project', async () => {
      const tasks = service([...locked, [taskRow()], []]);

      expect(
        await errorOf(
          tasks.update(me, workspace.id, project.id, 'task-1', {
            statusId: 'foreign-status',
          }),
        ),
      ).toMatchObject({ status: 400 });
      expect(writes()).toEqual([]);
    });

    it('answers 400 when the new assignee is not a project member', async () => {
      const tasks = service([...locked, [taskRow()], []]);

      expect(
        await errorOf(
          tasks.update(me, workspace.id, project.id, 'task-1', {
            assigneeId: other,
          }),
        ),
      ).toMatchObject({ status: 400 });
      expect(writes()).toEqual([]);
    });

    it('answers 404 for a missing task', async () => {
      const tasks = service([...locked, []]);

      expect(
        await errorOf(
          tasks.update(me, workspace.id, project.id, 'missing', {
            title: 'New',
          }),
        ),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    it('answers 409 task_archived for an archived task and changes nothing', async () => {
      const archived = taskRow({
        archivedAt: new Date('2026-12-21T09:00:00Z'),
      });
      const tasks = service([...locked, [archived]]);

      expect(
        await errorOf(
          tasks.update(me, workspace.id, project.id, 'task-1', {
            title: 'New',
          }),
        ),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'task_archived' },
      });
      expect(writes()).toEqual([]);
    });
  });

  describe('archive, restore and delete', () => {
    it('archives a task and records history', async () => {
      const archived = taskRow({
        archivedAt: new Date('2026-12-21T09:00:00.000Z'),
      });
      const tasks = service([...locked, [taskRow()], [], [], [archived], []]);

      const result = await tasks.archive(
        me,
        workspace.id,
        project.id,
        'task-1',
      );

      expect(result.archivedAt).toBe('2026-12-21T09:00:00.000Z');
      expect(writes()[0].args.set).toMatchObject({
        archivedAt: expect.any(Date),
        updatedAt: expect.any(Date),
      });
      expect(writes()[1].args.values).toEqual({
        taskId: 'task-1',
        userId: me,
        field: 'archived',
        oldValue: false,
        newValue: true,
      });
    });

    it('does not write history when archiving an archived task', async () => {
      const archived = taskRow({
        archivedAt: new Date('2026-12-21T09:00:00.000Z'),
      });
      const tasks = service([...locked, [archived], [archived], []]);

      const result = await tasks.archive(
        me,
        workspace.id,
        project.id,
        'task-1',
      );

      expect(result.archivedAt).toBe('2026-12-21T09:00:00.000Z');
      expect(writes()).toEqual([]);
    });

    it('restores an archived task to the end of its column and records history', async () => {
      const archived = taskRow({
        archivedAt: new Date('2026-12-21T09:00:00.000Z'),
      });
      const tasks = service([
        ...locked,
        [archived],
        [{ max: '4096' }],
        [],
        [],
        [taskRow({ position: '5120' })],
        [],
      ]);

      const result = await tasks.restore(
        me,
        workspace.id,
        project.id,
        'task-1',
      );

      expect(result.archivedAt).toBeNull();
      expect(result.position).toBe('5120');
      expect(writes()[0].args.set).toMatchObject({
        archivedAt: null,
        position: '5120',
        updatedAt: expect.any(Date),
      });
      expect(projectRooms.emitTaskRestored).toHaveBeenCalledTimes(1);
      expect(writes()[1].args.values).toEqual({
        taskId: 'task-1',
        userId: me,
        field: 'archived',
        oldValue: true,
        newValue: false,
      });
    });

    it('does not write history when restoring an active task', async () => {
      const tasks = service([...locked, [taskRow()], [taskRow()], []]);

      const result = await tasks.restore(
        me,
        workspace.id,
        project.id,
        'task-1',
      );

      expect(result.archivedAt).toBeNull();
      expect(writes()).toEqual([]);
    });

    it.each([
      ['archive', 'archive'],
      ['restore', 'restore'],
      ['delete', 'remove'],
    ] as const)(
      'lets only a Project Admin %s and answers 404 to a non-member',
      async (_, method) => {
        const developer = service([
          [workspace],
          [{ role: 'member' }],
          access('member', 'developer'),
          [{ id: project.id }],
          [taskRow()],
        ]);
        expect(
          await errorOf(
            developer[method](me, workspace.id, project.id, 'task-1'),
          ),
        ).toMatchObject({ status: 403 });
        expect(writes()).toEqual([]);

        const developerMissing = service([
          [workspace],
          [{ role: 'member' }],
          access('member', 'developer'),
          [{ id: project.id }],
          [],
        ]);
        expect(
          await errorOf(
            developerMissing[method](me, workspace.id, project.id, 'missing'),
          ),
        ).toMatchObject({ status: 404 });
        expect(writes()).toEqual([]);

        const outsider = service([
          [workspace],
          [{ role: 'admin' }],
          access('admin', null),
        ]);
        expect(
          await errorOf(
            outsider[method](me, workspace.id, project.id, 'task-1'),
          ),
        ).toMatchObject({ status: 404 });
      },
    );

    it('permanently deletes a task and answers 404 when it is already gone', async () => {
      const tasks = service([...locked, [taskRow()], []]);

      await tasks.remove(me, workspace.id, project.id, 'task-1');
      expect(writes().map((query) => query.kind)).toEqual(['delete']);
      expect(channels.clearConversationRoom).toHaveBeenCalledWith(discussionId);
      expect(projectRooms.emitTaskDeleted).toHaveBeenCalledWith(project.id, {
        taskId: 'task-1',
      });

      const missing = service([...locked, []]);
      expect(
        await errorOf(missing.remove(me, workspace.id, project.id, 'missing')),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('move (KAN-121)', () => {
    const target = { id: status2.id, name: status2.name };

    it('moves a task to the end of another column and writes status history', async () => {
      const current = taskRow();
      const updated = taskRow({
        statusId: status2.id,
        statusName: status2.name,
        position: '3072',
      });
      const tasks = service([
        ...locked,
        [current],
        [target],
        [{ id: 'other', position: '2048' }],
        [],
        [],
        [updated],
      ]);

      const result = await tasks.move(me, workspace.id, project.id, 'task-1', {
        statusId: status2.id,
        beforeTaskId: null,
      });

      expect(result).toMatchObject({
        task: {
          id: 'task-1',
          status: { id: status2.id, name: status2.name },
          position: '3072',
        },
        positions: [],
      });
      expect(writes()[0].args.set).toMatchObject({
        statusId: status2.id,
        position: '3072',
        updatedAt: expect.any(Date),
      });
      expect(writes()[1].args.values).toEqual({
        taskId: 'task-1',
        userId: me,
        field: 'status',
        oldValue: { id: status1.id, label: status1.name },
        newValue: { id: status2.id, label: status2.name },
      });
      expect(projectRooms.emitTaskMoved).toHaveBeenCalledWith(
        project.id,
        result,
      );
    });

    it('is a no-op at the same position inside the same column', async () => {
      const tasks = service([
        ...locked,
        [taskRow()],
        [status1],
        [
          { id: 'task-1', position: '1024' },
          { id: 'other', position: '2048' },
        ],
      ]);

      const result = await tasks.move(me, workspace.id, project.id, 'task-1', {
        statusId: status1.id,
        beforeTaskId: 'other',
      });

      expect(result).toMatchObject({
        task: { id: 'task-1', position: '1024' },
        positions: [],
      });
      expect(writes()).toEqual([]);
      expect(projectRooms.emitTaskMoved).not.toHaveBeenCalled();
    });

    it('reorders inside the same column without status history', async () => {
      const updated = taskRow({ position: '3072' });
      const tasks = service([
        ...locked,
        [taskRow()],
        [status1],
        [
          { id: 'task-1', position: '1024' },
          { id: 'other', position: '2048' },
        ],
        [],
        [updated],
      ]);

      const result = await tasks.move(me, workspace.id, project.id, 'task-1', {
        statusId: status1.id,
        beforeTaskId: null,
      });

      expect(result.task.position).toBe('3072');
      expect(writes().map((query) => query.kind)).toEqual(['update']);
      expect(projectRooms.emitTaskMoved).toHaveBeenCalledTimes(1);
    });

    it('rebalances the target column when there is no room between neighbors', async () => {
      const updated = taskRow({
        statusId: status2.id,
        statusName: status2.name,
        position: '2048',
      });
      const tasks = service([
        ...locked,
        [taskRow()],
        [target],
        [
          { id: 'a', position: '1024' },
          { id: 'b', position: '1025' },
        ],
        [],
        [],
        [],
        [],
        [updated],
      ]);

      const result = await tasks.move(me, workspace.id, project.id, 'task-1', {
        statusId: status2.id,
        beforeTaskId: 'b',
      });

      expect(result.positions).toEqual([
        { taskId: 'a', position: '1024' },
        { taskId: 'task-1', position: '2048' },
        { taskId: 'b', position: '3072' },
      ]);
      expect(writes()).toHaveLength(4);
      expect(writes()[0].args.set).toEqual({ position: '1024' });
      expect(writes()[1].args.set).toEqual({ position: '3072' });
      expect(writes()[2].args.set).toMatchObject({
        statusId: status2.id,
        position: '2048',
      });
      expect(writes()[3].args.values).toEqual({
        taskId: 'task-1',
        userId: me,
        field: 'status',
        oldValue: { id: status1.id, label: status1.name },
        newValue: { id: status2.id, label: status2.name },
      });
    });

    it('answers 409 for an archived task, 404 for a missing one and 400 for bad references', async () => {
      const archived = taskRow({
        archivedAt: new Date('2026-12-21T09:00:00Z'),
      });
      const archivedTasks = service([...locked, [archived]]);
      expect(
        await errorOf(
          archivedTasks.move(me, workspace.id, project.id, 'task-1', {
            statusId: status2.id,
            beforeTaskId: null,
          }),
        ),
      ).toMatchObject({ status: 409, body: { errorCode: 'task_archived' } });

      const missingTasks = service([...locked, []]);
      expect(
        await errorOf(
          missingTasks.move(me, workspace.id, project.id, 'missing', {
            statusId: status2.id,
            beforeTaskId: null,
          }),
        ),
      ).toMatchObject({ status: 404 });

      const selfTasks = service([...locked, [taskRow()], [target]]);
      expect(
        await errorOf(
          selfTasks.move(me, workspace.id, project.id, 'task-1', {
            statusId: status2.id,
            beforeTaskId: 'task-1',
          }),
        ),
      ).toMatchObject({ status: 400 });

      const foreignTasks = service([
        ...locked,
        [taskRow()],
        [target],
        [{ id: 'other', position: '1024' }],
      ]);
      expect(
        await errorOf(
          foreignTasks.move(me, workspace.id, project.id, 'task-1', {
            statusId: status2.id,
            beforeTaskId: 'foreign',
          }),
        ),
      ).toMatchObject({ status: 400 });

      const statusTasks = service([...locked, [taskRow()], []]);
      expect(
        await errorOf(
          statusTasks.move(me, workspace.id, project.id, 'task-1', {
            statusId: 'foreign',
            beforeTaskId: null,
          }),
        ),
      ).toMatchObject({ status: 400 });
    });
  });

  describe('blockedReason (KAN-121)', () => {
    it('records history for a blocked reason change and emits task:updated', async () => {
      const updated = taskRow({ blockedReason: 'Waiting for API' });
      const tasks = service([...locked, [taskRow()], [], [], [updated], []]);

      const result = await tasks.update(
        me,
        workspace.id,
        project.id,
        'task-1',
        { blockedReason: 'Waiting for API' },
      );

      expect(result.blockedReason).toBe('Waiting for API');
      expect(writes()[0].args.set).toMatchObject({
        blockedReason: 'Waiting for API',
        updatedAt: expect.any(Date),
      });
      expect(writes()[1].args.values).toEqual([
        {
          taskId: 'task-1',
          userId: me,
          field: 'blocked',
          oldValue: null,
          newValue: 'Waiting for API',
        },
      ]);
      expect(projectRooms.emitTaskUpdated).toHaveBeenCalledWith(
        project.id,
        expect.objectContaining({ blockedReason: 'Waiting for API' }),
      );
    });

    it('does not write history or emit when the blocked reason is unchanged', async () => {
      const tasks = service([
        ...locked,
        [taskRow({ blockedReason: 'Same' })],
        [taskRow({ blockedReason: 'Same' })],
        [],
      ]);

      await tasks.update(me, workspace.id, project.id, 'task-1', {
        blockedReason: 'Same',
      });

      expect(writes()).toEqual([]);
      expect(projectRooms.emitTaskUpdated).not.toHaveBeenCalled();
    });
  });

  describe('findHistory', () => {
    it('maps authors and values, keeping null for automatic changes', async () => {
      const tasks = service([
        access(),
        [{ id: 'task-1' }],
        [
          {
            id: 'h1',
            field: 'title',
            oldValue: 'Old',
            newValue: 'New',
            createdAt: new Date('2026-12-20T10:00:00.000Z'),
            authorId: me,
            authorName: 'Olga Owner',
          },
          {
            id: 'h2',
            field: 'assignee',
            oldValue: { id: other, label: 'Denis Dev' },
            newValue: null,
            createdAt: new Date('2026-12-20T10:00:01.000Z'),
            authorId: null,
            authorName: null,
          },
        ],
      ]);

      expect(
        await tasks.findHistory(me, workspace.id, project.id, 'task-1'),
      ).toEqual([
        {
          id: 'h1',
          author: { id: me, name: 'Olga Owner' },
          field: 'title',
          oldValue: 'Old',
          newValue: 'New',
          createdAt: '2026-12-20T10:00:00.000Z',
        },
        {
          id: 'h2',
          author: null,
          field: 'assignee',
          oldValue: { id: other, label: 'Denis Dev' },
          newValue: null,
          createdAt: '2026-12-20T10:00:01.000Z',
        },
      ]);
    });

    it('answers 404 for a missing task', async () => {
      const tasks = service([access(), []]);

      expect(
        await errorOf(
          tasks.findHistory(me, workspace.id, project.id, 'missing'),
        ),
      ).toMatchObject({ status: 404 });
    });
  });

  describe('checklist', () => {
    it('appends a new checklist item after the last position', async () => {
      const tasks = service([
        ...locked,
        [{ id: 'task-1', archivedAt: null }],
        [{ max: '1024' }],
        [checklistRow({ id: 'item-2', text: 'Next', position: '2048' })],
      ]);

      const result = await tasks.addChecklistItem(
        me,
        workspace.id,
        project.id,
        'task-1',
        { text: 'Next' },
      );

      expect(result).toMatchObject({
        id: 'item-2',
        text: 'Next',
        isDone: false,
        position: '2048',
      });
      expect(writes()[0].args.values).toEqual({
        taskId: 'task-1',
        text: 'Next',
        isDone: false,
        position: '2048',
      });
    });

    it('answers 404 when adding an item to a missing task', async () => {
      const tasks = service([...locked, []]);

      expect(
        await errorOf(
          tasks.addChecklistItem(me, workspace.id, project.id, 'missing', {
            text: 'Next',
          }),
        ),
      ).toMatchObject({ status: 404 });
      expect(writes()).toEqual([]);
    });

    it('changes only the given checklist fields', async () => {
      const item = checklistRow();
      const updated = checklistRow({ text: 'Edited', isDone: true });
      const tasks = service([
        ...locked,
        [{ id: 'task-1', archivedAt: null }],
        [item],
        [updated],
      ]);

      const result = await tasks.updateChecklistItem(
        me,
        workspace.id,
        project.id,
        'task-1',
        'item-1',
        { text: 'Edited', isDone: true },
      );

      expect(result).toMatchObject({
        id: 'item-1',
        text: 'Edited',
        isDone: true,
      });
      expect(writes()[0].args.set).toEqual({
        text: 'Edited',
        isDone: true,
        updatedAt: expect.any(Date),
      });
    });

    it('does not update a checklist item for a no-op', async () => {
      const item = checklistRow();
      const tasks = service([
        ...locked,
        [{ id: 'task-1', archivedAt: null }],
        [item],
      ]);

      const result = await tasks.updateChecklistItem(
        me,
        workspace.id,
        project.id,
        'task-1',
        'item-1',
        { text: 'Step' },
      );

      expect(result).toMatchObject({ id: 'item-1', text: 'Step' });
      expect(writes()).toEqual([]);
    });

    it('answers 404 when the checklist item is not in the task', async () => {
      const tasks = service([
        ...locked,
        [{ id: 'task-1', archivedAt: null }],
        [],
      ]);

      expect(
        await errorOf(
          tasks.updateChecklistItem(
            me,
            workspace.id,
            project.id,
            'task-1',
            'missing',
            { isDone: true },
          ),
        ),
      ).toMatchObject({ status: 404 });
    });

    it.each([
      'addChecklistItem',
      'updateChecklistItem',
      'removeChecklistItem',
    ] as const)(
      'answers 409 task_archived when %s is called on an archived task',
      async (method) => {
        const archived = {
          id: 'task-1',
          archivedAt: new Date('2026-12-21T09:00:00Z'),
        };
        const tasks = service([...locked, [archived]]);
        const args =
          method === 'addChecklistItem'
            ? [me, workspace.id, project.id, 'task-1', { text: 'Step' }]
            : method === 'updateChecklistItem'
              ? [
                  me,
                  workspace.id,
                  project.id,
                  'task-1',
                  'item-1',
                  { isDone: true },
                ]
              : [me, workspace.id, project.id, 'task-1', 'item-1'];
        const call = (
          tasks[method] as (...callArgs: unknown[]) => Promise<unknown>
        ).bind(tasks);
        expect(await errorOf(call(...args))).toMatchObject({
          status: 409,
          body: { errorCode: 'task_archived' },
        });
        expect(writes()).toEqual([]);
      },
    );

    it('deletes a checklist item and answers 404 when it is already gone', async () => {
      const tasks = service([
        ...locked,
        [{ id: 'task-1', archivedAt: null }],
        [{ id: 'item-1' }],
      ]);

      await tasks.removeChecklistItem(
        me,
        workspace.id,
        project.id,
        'task-1',
        'item-1',
      );
      expect(writes().map((query) => query.kind)).toEqual(['delete']);

      const missing = service([
        ...locked,
        [{ id: 'task-1', archivedAt: null }],
        [],
      ]);
      expect(
        await errorOf(
          missing.removeChecklistItem(
            me,
            workspace.id,
            project.id,
            'task-1',
            'missing',
          ),
        ),
      ).toMatchObject({ status: 404 });
    });
  });
});
