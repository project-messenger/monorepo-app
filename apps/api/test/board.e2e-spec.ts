import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { asc, eq, inArray } from 'drizzle-orm';
import type { Server } from 'node:http';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { connectWebSockets, setupApp } from './../src/app.setup.js';
import type { Database } from './../src/database/database.js';
import { RealtimeRooms } from './../src/realtime/realtime-rooms.js';
import { taskStatuses, tasks } from './../src/tasks/tasks.table.js';
import { users } from './../src/users/users.table.js';
import type { WorkspaceRole } from './../src/workspaces/workspaces.schema.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// KAN-121: kanban board columns, board filters, task moves, blocked reason and
// project rooms with realtime events on two instances connected through Redis.
// Needs PostgreSQL with migrations and Redis (`pnpm infra:up`,
// `pnpm --filter api db:migrate`).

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

interface TaskBody {
  id: string;
  key: string;
  number: number;
  projectId: string;
  title: string;
  status: { id: string; name: string };
  priority: string;
  dueDate: string | null;
  position: string;
  assignee: { id: string; name: string } | null;
  author: { id: string; name: string };
  blockedReason: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface ColumnBody {
  id: string;
  name: string;
  position: string;
}

interface BoardColumnBody extends ColumnBody {
  tasks: TaskBody[];
}

interface HistoryBody {
  author: { id: string; name: string } | null;
  field: string;
  oldValue: unknown;
  newValue: unknown;
}

interface MoveBody {
  task: TaskBody;
  positions: { taskId: string; position: string }[];
}

describe('Board, moves and blocked tasks (e2e, PostgreSQL, Redis)', () => {
  const origin = 'http://localhost:3000';
  let first: Instance;
  let second: Instance;
  let db: Database;
  const started: INestApplication<Server>[] = [];
  const openSockets: TestSocket[] = [];
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  let owner: TestUser;
  let admin: TestUser;
  let lead: TestUser;
  let dev: TestUser;
  let outsider: TestUser;
  let stranger: TestUser;
  let workspaceId: string;
  let projectId: string;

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
    await db.insert(workspaceMembers).values(
      (
        [
          [admin, 'admin'],
          [lead, 'member'],
          [dev, 'member'],
          [outsider, 'member'],
        ] as const
      ).map(([user, role]: readonly [TestUser, WorkspaceRole]) => ({
        workspaceId,
        userId: user.id,
        role,
      })),
    );
    projectId = await createProject({
      key: 'SITE',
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
      if (first) {
        if (workspaceIds.length > 0) {
          await db
            .delete(workspaces)
            .where(inArray(workspaces.id, workspaceIds));
        }
        await db.delete(users).where(inArray(users.id, userIds));
      }
    } finally {
      await Promise.all(started.map((app) => app.close()));
    }
  });

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `board-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await first.app.get(SessionService).create(user.id);
    return { id: user.id, name, cookie: issued.cookie.split(';')[0] };
  }

  function http(user: TestUser) {
    return request.agent(first.app.getHttpServer()).set('Cookie', user.cookie);
  }

  const projectsPath = () => `/api/workspaces/${workspaceId}/projects`;
  const projectPath = (id = projectId) => `${projectsPath()}/${id}`;
  const boardPath = (id = projectId) => `${projectPath(id)}/board`;
  const columnsPath = (id = projectId) => `${boardPath(id)}/columns`;
  const columnPath = (columnId: string, id = projectId) =>
    `${columnsPath(id)}/${columnId}`;
  const tasksPath = (id = projectId) => `${projectPath(id)}/tasks`;
  const taskPath = (taskId: string, id = projectId) =>
    `${tasksPath(id)}/${taskId}`;
  const historyPath = (taskId: string, id = projectId) =>
    `${taskPath(taskId, id)}/history`;

  async function createProject(body: {
    key: string;
    name: string;
    members?: { userId: string; role: 'project_admin' | 'developer' }[];
  }): Promise<string> {
    const response = await http(owner)
      .post(projectsPath())
      .send(body)
      .expect(201);
    return response.body.id as string;
  }

  async function statusesOf(project = projectId) {
    return db
      .select({
        id: taskStatuses.id,
        name: taskStatuses.name,
        position: taskStatuses.position,
      })
      .from(taskStatuses)
      .where(eq(taskStatuses.projectId, project))
      .orderBy(asc(taskStatuses.position), asc(taskStatuses.id));
  }

  async function createTask(
    user: TestUser,
    body: Record<string, unknown>,
    project = projectId,
  ): Promise<TaskBody> {
    const response = await http(user)
      .post(tasksPath(project))
      .send(body)
      .expect(201);
    return response.body as TaskBody;
  }

  async function getBoard(
    user: TestUser,
    query: Record<string, string> = {},
    project = projectId,
  ): Promise<BoardColumnBody[]> {
    const response = await http(user)
      .get(boardPath(project))
      .query(query)
      .expect(200);
    return response.body as BoardColumnBody[];
  }

  async function historyOf(
    taskId: string,
    user: TestUser = owner,
  ): Promise<HistoryBody[]> {
    const response = await http(user).get(historyPath(taskId)).expect(200);
    return response.body as HistoryBody[];
  }

  function socketOf(
    user: TestUser,
    instance: Instance = first,
  ): Promise<TestSocket> {
    return connectSocket(instance.port, {
      cookie: user.cookie,
      origin,
    }).then(async (result) => {
      if (!result.connected) {
        throw new Error(`Expected a connection, got "${result.error}"`);
      }
      openSockets.push(result.socket);
      // The ack waits for the room joins (RealtimeGateway.ready).
      await result.socket.emitWithAck('message:sync', {
        conversationId: randomUUID(),
        afterChangeSeq: null,
      });
      return result.socket;
    });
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
  ) {
    return waitForSocketRoom(instance, socket, room, true);
  }

  function waitForSocketToLeave(
    instance: Instance,
    socket: TestSocket,
    room: string,
  ) {
    return waitForSocketRoom(instance, socket, room, false);
  }

  function settle(ms = 250) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  const projectRoom = (id = projectId) => `project:${id}`;

  describe('GET board and filters', () => {
    it('lists every column in order, including empty ones, and only active cards', async () => {
      const [firstStatus, second] = await statusesOf();
      const created = await createTask(owner, {
        title: 'Active',
        statusId: firstStatus!.id,
      });
      const archived = await createTask(owner, {
        title: 'Archived',
        statusId: firstStatus!.id,
      });
      await http(lead)
        .post(`${taskPath(archived.id)}/archive`)
        .expect(200);

      const board = await getBoard(dev);
      expect(board.map((column) => column.name)).toEqual([
        'Нужно сделать',
        'В работе',
        'На проверке',
        'Готово',
      ]);
      expect(board.every((column) => Array.isArray(column.tasks))).toBe(true);
      expect(board[0]!.tasks.map((task) => task.id)).toEqual([created.id]);
      expect(board[0]!.tasks[0]).toMatchObject({
        title: 'Active',
        blockedReason: null,
      });
      expect(board[1]!.tasks).toEqual([]);
      expect(board[2]!.tasks).toEqual([]);
      expect(board[3]!.tasks).toEqual([]);
      expect(second?.id).toBe(board[1]!.id);

      for (const user of [admin, outsider, stranger]) {
        await http(user).get(boardPath()).expect(404);
      }
      await http(dev)
        .get(boardPath())
        .query({ assigneeId: 'nope' })
        .expect(400);
      await http(dev)
        .get(boardPath())
        .query({ priority: 'critical' })
        .expect(400);
      await http(dev)
        .get(boardPath())
        .query({ dueFrom: '0000-01-01' })
        .expect(400);
    });

    it('combines assigneeId (a UUID or none), priority, dueFrom and dueTo with AND without hiding columns', async () => {
      const [firstStatus, second] = await statusesOf();
      const t1 = await createTask(owner, {
        title: 'Dev high early',
        statusId: firstStatus!.id,
        assigneeId: dev.id,
        priority: 'high',
        dueDate: '2026-12-10',
      });
      const t2 = await createTask(owner, {
        title: 'Dev low later',
        statusId: firstStatus!.id,
        assigneeId: dev.id,
        priority: 'low',
        dueDate: '2026-12-20',
      });
      const t3 = await createTask(owner, {
        title: 'Unassigned high',
        statusId: second!.id,
        priority: 'high',
      });
      const t4 = await createTask(owner, {
        title: 'Owner urgent middle',
        statusId: second!.id,
        assigneeId: owner.id,
        priority: 'urgent',
        dueDate: '2026-12-15',
      });
      const archived = await createTask(owner, {
        title: 'Archived dev high',
        statusId: second!.id,
        assigneeId: dev.id,
        priority: 'high',
        dueDate: '2026-12-10',
      });
      await http(lead)
        .post(`${taskPath(archived.id)}/archive`)
        .expect(200);

      const byAssignee = await getBoard(dev, { assigneeId: dev.id });
      expect(byAssignee).toHaveLength(4);
      expect(byAssignee[0]!.tasks.map((task) => task.id)).toEqual([
        t1.id,
        t2.id,
      ]);
      expect(byAssignee[1]!.tasks).toEqual([]);

      const unassigned = await getBoard(dev, { assigneeId: 'none' });
      expect(unassigned[0]!.tasks).toEqual([]);
      expect(unassigned[1]!.tasks.map((task) => task.id)).toEqual([t3.id]);

      const high = await getBoard(dev, { priority: 'high' });
      expect(high[0]!.tasks.map((task) => task.id)).toEqual([t1.id]);
      expect(high[1]!.tasks.map((task) => task.id)).toEqual([t3.id]);

      const window = await getBoard(dev, {
        dueFrom: '2026-12-12',
        dueTo: '2026-12-18',
      });
      expect(window[0]!.tasks).toEqual([]);
      expect(window[1]!.tasks.map((task) => task.id)).toEqual([t4.id]);

      const combined = await getBoard(dev, {
        assigneeId: dev.id,
        priority: 'low',
      });
      expect(combined[0]!.tasks.map((task) => task.id)).toEqual([t2.id]);
      expect(combined[1]!.tasks).toEqual([]);

      // Cards with the same position are ordered by id.
      await db
        .update(tasks)
        .set({ position: '1024' })
        .where(inArray(tasks.id, [t1.id, t2.id]));
      const tied = await getBoard(dev, { priority: 'high' });
      expect(tied[0]!.tasks.map((task) => task.id)).toEqual([t1.id]);
      const both = await getBoard(dev);
      expect(both[0]!.tasks.map((task) => task.id)).toEqual(
        [t1.id, t2.id].sort(),
      );
    });
  });

  describe('board columns', () => {
    it('creates, renames, reorders and deletes columns for a Project Admin only', async () => {
      await http(dev).post(columnsPath()).send({ name: 'Review' }).expect(403);
      await http(dev)
        .patch(columnPath((await statusesOf())[1]!.id))
        .send({ name: 'Review' })
        .expect(403);
      await http(dev)
        .put(`${columnsPath()}/order`)
        .send({ columnIds: (await statusesOf()).map((column) => column.id) })
        .expect(403);
      await http(dev)
        .delete(columnPath((await statusesOf())[1]!.id))
        .expect(403);
      for (const user of [admin, outsider, stranger]) {
        await http(user)
          .post(columnsPath())
          .send({ name: 'Review' })
          .expect(404);
      }

      await http(lead)
        .post(columnsPath())
        .send({ name: '  Review  ' })
        .expect(201)
        .expect((response) => {
          expect(response.body).toMatchObject({
            name: 'Review',
            position: '5120',
          });
        });
      const duplicate = await http(lead)
        .post(columnsPath())
        .send({ name: 'review' })
        .expect(409);
      expect(duplicate.body.errorCode).toBe('column_name_taken');
      for (const name of ['', '   ', 'a'.repeat(101)]) {
        await http(lead).post(columnsPath()).send({ name }).expect(400);
      }

      const before = await getBoard(lead);
      const column = before[before.length - 1]!;
      const renamed = await http(lead)
        .patch(columnPath(column.id))
        .send({ name: '  In review  ' })
        .expect(200);
      expect(renamed.body).toMatchObject({ id: column.id, name: 'In review' });
      const conflict = await http(lead)
        .patch(columnPath(column.id))
        .send({ name: 'IN REVIEW' })
        .expect(200);
      expect(conflict.body.name).toBe('IN REVIEW');
      const taken = await http(lead)
        .patch(columnPath(column.id))
        .send({ name: '  нужно сделать ' })
        .expect(409);
      expect(taken.body.errorCode).toBe('column_name_taken');
      await http(lead)
        .patch(columnPath(MISSING_ID))
        .send({ name: 'Missing' })
        .expect(404);
      const otherProject = await createProject({
        key: 'OTHER',
        name: 'Other',
      });
      const otherColumn = (await statusesOf(otherProject))[0]!;
      await http(lead)
        .patch(columnPath(otherColumn.id))
        .send({ name: 'Foreign' })
        .expect(404);

      const current = await getBoard(lead);
      const reversedIds = current.map((item) => item.id).reverse();
      const invalidOrder = await http(lead)
        .put(`${columnsPath()}/order`)
        .send({ columnIds: reversedIds.slice(1) })
        .expect(400);
      expect(invalidOrder.body.errorCode).toBeUndefined();
      await http(lead)
        .put(`${columnsPath()}/order`)
        .send({ columnIds: [reversedIds[0], reversedIds[0]] })
        .expect(400);
      await http(lead)
        .put(`${columnsPath()}/order`)
        .send({
          columnIds: [reversedIds[0], reversedIds[0], ...reversedIds.slice(2)],
        })
        .expect(400);
      const reordered = await http(lead)
        .put(`${columnsPath()}/order`)
        .send({ columnIds: reversedIds })
        .expect(200);
      expect(reordered.body.map((item: ColumnBody) => item.id)).toEqual(
        reversedIds,
      );
      expect(reordered.body.map((item: ColumnBody) => item.position)).toEqual([
        '1024',
        '2048',
        '3072',
        '4096',
        '5120',
      ]);

      // The first column after reorder is the default status for new tasks.
      const newDefault = reordered.body[0] as ColumnBody;
      const created = await createTask(owner, { title: 'Default column' });
      expect(created.status.id).toBe(newDefault.id);

      // Delete an empty column (the original first column is empty now).
      const emptyColumn = current[0]!;
      await http(lead).delete(columnPath(emptyColumn.id)).expect(204);
      const afterDelete = await getBoard(lead);
      expect(afterDelete.map((item) => item.id)).not.toContain(emptyColumn.id);
      await http(lead).delete(columnPath(MISSING_ID)).expect(404);
      await http(lead).delete(columnPath(otherColumn.id)).expect(404);
    });

    it('keeps columns with tasks (active or archived) and always keeps the last column', async () => {
      const firstStatus = (await statusesOf())[0]!;
      const task = await createTask(owner, {
        title: 'Task',
        statusId: firstStatus.id,
      });
      await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      const notEmpty = await http(lead)
        .delete(columnPath(firstStatus.id))
        .expect(409);
      expect(notEmpty.body.errorCode).toBe('column_not_empty');

      const columns = await getBoard(lead);
      for (const column of columns.slice(1)) {
        await http(lead).delete(columnPath(column.id)).expect(204);
      }
      // Only the first column remains and it has an archived task: the last
      // column rule is checked before the non-empty rule.
      const last = await http(lead)
        .delete(columnPath(firstStatus.id))
        .expect(409);
      expect(last.body.errorCode).toBe('last_column');
    });

    it('keeps the last column even when it is empty', async () => {
      const columns = await getBoard(lead);
      for (const column of columns.slice(1)) {
        await http(lead).delete(columnPath(column.id)).expect(204);
      }
      const last = await http(lead)
        .delete(columnPath(columns[0]!.id))
        .expect(409);
      expect(last.body.errorCode).toBe('last_column');
    });
  });

  describe('PATCH task move', () => {
    it('moves tasks between and within columns, records status history only on column change and treats the same position as a no-op', async () => {
      const [firstStatus, second] = await statusesOf();
      const A = await createTask(owner, {
        title: 'A',
        statusId: firstStatus!.id,
      });
      const B = await createTask(owner, {
        title: 'B',
        statusId: firstStatus!.id,
      });
      const C = await createTask(owner, {
        title: 'C',
        statusId: firstStatus!.id,
      });
      const D = await createTask(owner, {
        title: 'D',
        statusId: second!.id,
      });
      const E = await createTask(owner, {
        title: 'E',
        statusId: second!.id,
      });

      const firstMove = await http(dev)
        .patch(`${taskPath(C.id)}/move`)
        .send({ statusId: firstStatus!.id, beforeTaskId: A.id })
        .expect(200);
      expect((firstMove.body as MoveBody).task.id).toBe(C.id);
      expect((firstMove.body as MoveBody).positions).toEqual([]);
      let board = await getBoard(dev);
      expect(board[0]!.tasks.map((task) => task.id)).toEqual([
        C.id,
        A.id,
        B.id,
      ]);
      expect(await historyOf(C.id)).toEqual([]);

      // Same-column reorder to the end: no status history.
      const reorder = await http(dev)
        .patch(`${taskPath(A.id)}/move`)
        .send({ statusId: firstStatus!.id, beforeTaskId: null })
        .expect(200);
      expect((reorder.body as MoveBody).positions).toEqual([]);
      board = await getBoard(dev);
      expect(board[0]!.tasks.map((task) => task.id)).toEqual([
        C.id,
        B.id,
        A.id,
      ]);
      expect(await historyOf(A.id)).toEqual([]);

      // Move to another column appends to its end and writes status history.
      const cross = await http(dev)
        .patch(`${taskPath(B.id)}/move`)
        .send({ statusId: second!.id, beforeTaskId: null })
        .expect(200);
      expect((cross.body as MoveBody).task).toMatchObject({
        id: B.id,
        status: { id: second!.id, name: second!.name },
        position: '3072',
      });
      expect((cross.body as MoveBody).positions).toEqual([]);
      const statusHistory = await historyOf(B.id);
      expect(statusHistory).toHaveLength(1);
      expect(statusHistory[0]).toMatchObject({
        author: { id: dev.id, name: 'Denis Dev' },
        field: 'status',
        oldValue: { id: firstStatus!.id, label: firstStatus!.name },
        newValue: { id: second!.id, label: second!.name },
      });

      // Move before the first card of the target column.
      const beforeFirst = await http(dev)
        .patch(`${taskPath(A.id)}/move`)
        .send({ statusId: second!.id, beforeTaskId: D.id })
        .expect(200);
      expect((beforeFirst.body as MoveBody).positions).toEqual([]);
      board = await getBoard(dev);
      expect(board[0]!.tasks.map((task) => task.id)).toEqual([C.id]);
      expect(board[1]!.tasks.map((task) => task.id)).toEqual([
        A.id,
        D.id,
        E.id,
        B.id,
      ]);
      expect(await historyOf(A.id)).toHaveLength(1);

      // Moving to the position it already occupies is a no-op.
      const beforeNoop = await historyOf(B.id);
      const noop = await http(dev)
        .patch(`${taskPath(B.id)}/move`)
        .send({ statusId: second!.id, beforeTaskId: null })
        .expect(200);
      expect((noop.body as MoveBody).task.position).toBe('3072');
      expect((noop.body as MoveBody).positions).toEqual([]);
      expect(await historyOf(B.id)).toEqual(beforeNoop);
    });

    it('rebalances only the target column when there is no gap between neighbors', async () => {
      const [firstStatus, second] = await statusesOf();
      const stay = await createTask(owner, {
        title: 'Stay',
        statusId: firstStatus!.id,
      });
      const source = await createTask(owner, {
        title: 'Source',
        statusId: firstStatus!.id,
      });
      const a = await createTask(owner, {
        title: 'A',
        statusId: second!.id,
      });
      const b = await createTask(owner, {
        title: 'B',
        statusId: second!.id,
      });
      await db
        .update(tasks)
        .set({ position: '1024' })
        .where(eq(tasks.id, a.id));
      await db
        .update(tasks)
        .set({ position: '1025' })
        .where(eq(tasks.id, b.id));

      const response = await http(owner)
        .patch(`${taskPath(source.id)}/move`)
        .send({ statusId: second!.id, beforeTaskId: b.id })
        .expect(200);
      const body = response.body as MoveBody;
      expect(body.task).toMatchObject({
        id: source.id,
        status: { id: second!.id, name: second!.name },
        position: '2048',
      });
      expect(body.positions).toEqual([
        { taskId: a.id, position: '1024' },
        { taskId: source.id, position: '2048' },
        { taskId: b.id, position: '3072' },
      ]);
      const board = await getBoard(owner);
      // The source column was not rebalanced: its remaining card is untouched.
      expect(board[0]!.tasks.map((task) => [task.id, task.position])).toEqual([
        [stay.id, '1024'],
      ]);
      expect(board[1]!.tasks.map((task) => [task.id, task.position])).toEqual([
        [a.id, '1024'],
        [source.id, '2048'],
        [b.id, '3072'],
      ]);
    });

    it('validates status and beforeTaskId references and archive state', async () => {
      const [firstStatus, second] = await statusesOf();
      const task = await createTask(owner, {
        title: 'Task',
        statusId: firstStatus!.id,
      });
      const otherColumn = await createTask(owner, {
        title: 'Other column',
        statusId: firstStatus!.id,
      });
      const archivedTarget = await createTask(owner, {
        title: 'Archived target',
        statusId: second!.id,
      });
      await http(lead)
        .post(`${taskPath(archivedTarget.id)}/archive`)
        .expect(200);

      for (const body of [
        { statusId: MISSING_ID, beforeTaskId: null },
        { statusId: second!.id, beforeTaskId: otherColumn.id },
        { statusId: second!.id, beforeTaskId: archivedTarget.id },
        { statusId: second!.id, beforeTaskId: task.id },
        { statusId: second!.id, beforeTaskId: MISSING_ID },
      ]) {
        await http(owner)
          .patch(`${taskPath(task.id)}/move`)
          .send(body)
          .expect(400);
      }
      await http(owner)
        .patch(`${taskPath(task.id)}/move`)
        .send({ statusId: 'not-a-uuid', beforeTaskId: null })
        .expect(400);
      await http(owner)
        .patch(`${taskPath(MISSING_ID)}/move`)
        .send({ statusId: second!.id, beforeTaskId: null })
        .expect(404);
      await http(owner)
        .patch(`${taskPath(archivedTarget.id)}/move`)
        .send({ statusId: firstStatus!.id, beforeTaskId: null })
        .expect(409)
        .expect((response) => {
          expect(response.body.errorCode).toBe('task_archived');
        });
      await http(admin)
        .patch(`${taskPath(task.id)}/move`)
        .send({ statusId: second!.id, beforeTaskId: null })
        .expect(404);
      await http(outsider)
        .patch(`${taskPath(task.id)}/move`)
        .send({ statusId: second!.id, beforeTaskId: null })
        .expect(404);
      await http(stranger)
        .patch(`${taskPath(task.id)}/move`)
        .send({ statusId: second!.id, beforeTaskId: null })
        .expect(404);

      // A status of another project is not a valid target.
      const otherProject = await createProject({
        key: 'OTHER',
        name: 'Other',
      });
      const foreignStatus = (await statusesOf(otherProject))[0]!;
      await http(owner)
        .patch(`${taskPath(task.id)}/move`)
        .send({ statusId: foreignStatus.id, beforeTaskId: null })
        .expect(400);
    });

    it('serializes parallel moves without losing cards or reusing positions', async () => {
      const [firstStatus, second] = await statusesOf();
      const created = await Promise.all(
        Array.from({ length: 12 }, (_, index) =>
          createTask(owner, {
            title: `Parallel ${index}`,
            statusId: firstStatus!.id,
          }),
        ),
      );
      const responses = await Promise.all(
        created.map((task) =>
          http(dev)
            .patch(`${taskPath(task.id)}/move`)
            .send({ statusId: second!.id, beforeTaskId: null }),
        ),
      );
      expect(responses.map((response) => response.status)).toEqual(
        Array(12).fill(200),
      );
      const board = await getBoard(dev);
      expect(board[0]!.tasks).toEqual([]);
      expect(board[1]!.tasks).toHaveLength(12);
      expect(new Set(board[1]!.tasks.map((task) => task.id)).size).toBe(12);
      expect(board[1]!.tasks.map((task) => task.id).sort()).toEqual(
        created.map((task) => task.id).sort(),
      );
      expect(new Set(board[1]!.tasks.map((task) => task.position)).size).toBe(
        12,
      );
    });

    it('returns a restored task to the end of its column', async () => {
      const [firstStatus] = await statusesOf();
      const archived = await createTask(owner, {
        title: 'Archived',
        statusId: firstStatus!.id,
      });
      const later = await createTask(owner, {
        title: 'Later',
        statusId: firstStatus!.id,
      });
      await http(lead)
        .post(`${taskPath(archived.id)}/archive`)
        .expect(200);
      let board = await getBoard(owner);
      expect(board[0]!.tasks.map((task) => task.id)).toEqual([later.id]);

      const restored = await http(lead)
        .post(`${taskPath(archived.id)}/restore`)
        .expect(200);
      expect(restored.body.position).toBe('3072');
      board = await getBoard(owner);
      expect(board[0]!.tasks.map((task) => task.id)).toEqual([
        later.id,
        archived.id,
      ]);
      expect(new Set(board[0]!.tasks.map((task) => task.position)).size).toBe(
        2,
      );
    });
  });

  describe('blocked reason', () => {
    it('lets Project Admin and Developer set and clear it with blocked history for real changes only', async () => {
      const task = await createTask(owner, {
        title: 'Blocked task',
        blockedReason: 'ignored on create',
      });
      expect(task.blockedReason).toBeNull();

      const blocked = await http(dev)
        .patch(taskPath(task.id))
        .send({ blockedReason: '  Waiting for API  ' })
        .expect(200);
      expect(blocked.body.blockedReason).toBe('Waiting for API');
      let history = await historyOf(task.id);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        author: { id: dev.id, name: 'Denis Dev' },
        field: 'blocked',
        oldValue: null,
        newValue: 'Waiting for API',
      });

      await http(lead)
        .patch(taskPath(task.id))
        .send({ blockedReason: 'Waiting for API' })
        .expect(200);
      expect(await historyOf(task.id)).toHaveLength(1);

      const unblocked = await http(lead)
        .patch(taskPath(task.id))
        .send({ blockedReason: null })
        .expect(200);
      expect(unblocked.body.blockedReason).toBeNull();
      history = await historyOf(task.id);
      expect(history).toHaveLength(2);
      expect(history[1]).toMatchObject({
        author: { id: lead.id, name: 'Lena Lead' },
        field: 'blocked',
        oldValue: 'Waiting for API',
        newValue: null,
      });

      const list = await http(dev).get(tasksPath()).expect(200);
      expect(list.body[0]).toMatchObject({ id: task.id, blockedReason: null });
      for (const blockedReason of ['', '   ', 'a'.repeat(201)]) {
        await http(dev)
          .patch(taskPath(task.id))
          .send({ blockedReason })
          .expect(400);
      }
      for (const user of [admin, outsider, stranger]) {
        await http(user)
          .patch(taskPath(task.id))
          .send({ blockedReason: 'No access' })
          .expect(404);
      }

      await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      await http(dev)
        .patch(taskPath(task.id))
        .send({ blockedReason: 'Archived' })
        .expect(409)
        .expect((response) => {
          expect(response.body.errorCode).toBe('task_archived');
        });
    });
  });

  describe('realtime events and project rooms', () => {
    it('sends board and task events to project members on another instance, with no events on no-ops', async () => {
      const leadTab = await socketOf(lead, second);
      const devTab = await socketOf(dev, second);
      const outsiderTab = await socketOf(outsider, first);

      const task = await createTask(owner, { title: 'Realtime' });
      expect(await leadTab.waitFor('task:created')).toMatchObject({
        id: task.id,
        title: 'Realtime',
      });
      expect(await devTab.waitFor('task:created')).toEqual(
        await leadTab.waitFor('task:created'),
      );

      await http(lead)
        .patch(taskPath(task.id))
        .send({ title: 'Renamed' })
        .expect(200);
      expect(await leadTab.waitFor('task:updated')).toMatchObject({
        id: task.id,
        title: 'Renamed',
      });
      await http(lead)
        .patch(taskPath(task.id))
        .send({ title: 'Renamed' })
        .expect(200);

      const [firstStatus, secondStatus] = await statusesOf();
      const secondTask = await createTask(owner, {
        title: 'Second',
        statusId: firstStatus!.id,
      });
      expect(await leadTab.waitFor('task:created', 2)).toMatchObject({
        id: secondTask.id,
      });
      expect(await devTab.waitFor('task:created', 2)).toMatchObject({
        id: secondTask.id,
      });

      const statusChanged = await http(lead)
        .patch(taskPath(task.id))
        .send({ statusId: secondStatus!.id })
        .expect(200);
      expect(await leadTab.waitFor('task:updated', 2)).toMatchObject({
        id: task.id,
        status: { id: secondStatus!.id, name: secondStatus!.name },
        position: statusChanged.body.position,
      });

      await http(lead)
        .patch(taskPath(task.id))
        .send({ blockedReason: 'Blocked' })
        .expect(200);
      expect(await devTab.waitFor('task:updated', 3)).toMatchObject({
        id: task.id,
        blockedReason: 'Blocked',
      });

      const moved = await http(dev)
        .patch(`${taskPath(task.id)}/move`)
        .send({ statusId: firstStatus!.id, beforeTaskId: null })
        .expect(200);
      expect(await leadTab.waitFor('task:moved')).toEqual(moved.body);
      expect(await devTab.waitFor('task:moved')).toEqual(moved.body);
      // Same position: no task:moved event.
      await http(dev)
        .patch(`${taskPath(task.id)}/move`)
        .send({ statusId: firstStatus!.id, beforeTaskId: null })
        .expect(200);

      await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      expect(await leadTab.waitFor('task:archived')).toMatchObject({
        id: task.id,
        archivedAt: expect.any(String),
      });
      await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      await http(lead)
        .post(`${taskPath(task.id)}/restore`)
        .expect(200);
      expect(await leadTab.waitFor('task:restored')).toMatchObject({
        id: task.id,
        archivedAt: null,
        position: '4096',
      });
      await http(lead)
        .post(`${taskPath(task.id)}/restore`)
        .expect(200);

      await http(lead).delete(taskPath(task.id)).expect(204);
      expect(await leadTab.waitFor('task:deleted')).toEqual({
        taskId: task.id,
      });

      const createdColumn = await http(lead)
        .post(columnsPath())
        .send({ name: 'Review' })
        .expect(201);
      const createdEvent = (await leadTab.waitFor(
        'board:columns_updated',
      )) as ColumnBody[];
      expect(createdEvent.map((column) => column.id)).toContain(
        createdColumn.body.id,
      );
      expect(createdEvent[createdEvent.length - 1]).toEqual(createdColumn.body);
      await http(lead)
        .patch(columnPath(createdColumn.body.id))
        .send({ name: 'Review' })
        .expect(200);
      await http(lead)
        .patch(columnPath(createdColumn.body.id))
        .send({ name: 'In review' })
        .expect(200);
      const renamedEvent = (await leadTab.waitFor(
        'board:columns_updated',
        2,
      )) as ColumnBody[];
      expect(
        renamedEvent.find((column) => column.id === createdColumn.body.id),
      ).toMatchObject({ name: 'In review' });
      const columns = await getBoard(lead);
      const reversedIds = columns.map((column) => column.id).reverse();
      await http(lead)
        .put(`${columnsPath()}/order`)
        .send({ columnIds: reversedIds })
        .expect(200);
      const reorderedEvent = (await leadTab.waitFor(
        'board:columns_updated',
        3,
      )) as ColumnBody[];
      expect(reorderedEvent.map((column) => column.id)).toEqual(reversedIds);
      // Same-name rename is a no-op without an event.
      await http(lead)
        .patch(columnPath(createdColumn.body.id))
        .send({ name: 'In review' })
        .expect(200);
      await http(lead).delete(columnPath(createdColumn.body.id)).expect(204);
      const deletedEvent = (await leadTab.waitFor(
        'board:columns_updated',
        4,
      )) as ColumnBody[];
      expect(deletedEvent.map((column) => column.id)).not.toContain(
        createdColumn.body.id,
      );
      expect(deletedEvent).toEqual(
        (await getBoard(lead)).map(({ id, name, position }) => ({
          id,
          name,
          position,
        })),
      );

      await settle();
      // The no-op mutations above added no events.
      expect(devTab.received('task:updated')).toHaveLength(3);
      expect(devTab.received('task:moved')).toHaveLength(1);
      expect(devTab.received('board:columns_updated')).toHaveLength(4);
      for (const event of [
        'task:created',
        'task:updated',
        'task:archived',
        'task:restored',
        'task:deleted',
        'task:moved',
        'board:columns_updated',
      ]) {
        expect(outsiderTab.received(event)).toEqual([]);
      }
    });

    it('joins project rooms on project creation and membership add, and leaves on member removal with task:updated for auto-unassign', async () => {
      const ownerTab = await socketOf(owner, second);
      const leadTab = await socketOf(lead, second);
      const devTab = await socketOf(dev, second);
      const outsiderTab = await socketOf(outsider, second);

      const secondProject = await createProject({
        key: 'NEXT',
        name: 'Next',
        members: [
          { userId: lead.id, role: 'project_admin' },
          { userId: dev.id, role: 'developer' },
        ],
      });
      await waitForSocketToJoin(second, ownerTab, projectRoom(secondProject));
      await waitForSocketToJoin(second, leadTab, projectRoom(secondProject));
      await waitForSocketToJoin(second, devTab, projectRoom(secondProject));
      expect(
        socketRooms(second, outsiderTab)?.has(projectRoom(secondProject)),
      ).toBe(false);

      const created = await createTask(
        owner,
        { title: 'Second project task' },
        secondProject,
      );
      expect(await leadTab.waitFor('task:created')).toMatchObject({
        id: created.id,
      });
      expect(await devTab.waitFor('task:created')).toMatchObject({
        id: created.id,
      });
      expect(await ownerTab.waitFor('task:created')).toMatchObject({
        id: created.id,
      });

      // Add an existing workspace member to the original project.
      expect(socketRooms(second, devTab)?.has(projectRoom())).toBe(true);
      expect(socketRooms(second, outsiderTab)?.has(projectRoom())).toBe(false);
      await http(owner)
        .post(`${projectPath()}/members`)
        .send({ userId: outsider.id, role: 'developer' })
        .expect(201);
      await waitForSocketToJoin(second, outsiderTab, projectRoom());
      const added = await createTask(owner, { title: 'After add' });
      expect(await outsiderTab.waitFor('task:created')).toMatchObject({
        id: added.id,
      });

      // Removing dev auto-unassigns their tasks; the removed local socket no
      // longer receives project events while remaining members do.
      const assigned = await createTask(owner, {
        title: 'Assigned to dev',
        assigneeId: dev.id,
      });
      const devLocalTab = await socketOf(dev, first);
      const remainingTab = await socketOf(lead, second);
      await http(owner)
        .delete(`${projectPath()}/members/${dev.id}`)
        .expect(204);
      await waitForSocketToLeave(first, devLocalTab, projectRoom());
      const updated = (await remainingTab.waitFor('task:updated')) as TaskBody;
      expect(updated).toMatchObject({
        id: assigned.id,
        assignee: null,
      });
      const history = await historyOf(assigned.id);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        author: null,
        field: 'assignee',
        oldValue: { id: dev.id, label: 'Denis Dev' },
        newValue: null,
      });
      await createTask(owner, { title: 'After removal' });
      expect(await remainingTab.waitFor('task:created')).toMatchObject({
        title: 'After removal',
      });
      await settle();
      expect(devLocalTab.received('task:updated')).toEqual([]);
      expect(devLocalTab.received('task:created')).toEqual([]);
    });

    it('leaves project rooms and emits task:updated when a workspace member is removed or leaves', async () => {
      const assignedToDev = await createTask(owner, {
        title: 'Dev task',
        assigneeId: dev.id,
      });
      const ownerTab = await socketOf(owner, second);
      const devTab = await socketOf(dev, first);
      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${dev.id}`)
        .expect(204);
      await waitForSocketToLeave(first, devTab, projectRoom());
      expect(await ownerTab.waitFor('task:updated')).toMatchObject({
        id: assignedToDev.id,
        assignee: null,
      });
      expect(await historyOf(assignedToDev.id)).toEqual([
        expect.objectContaining({
          author: null,
          field: 'assignee',
          newValue: null,
        }),
      ]);
      await settle();
      expect(devTab.received('task:updated')).toEqual([]);
      await http(dev).get(boardPath()).expect(404);

      const assignedToLead = await createTask(owner, {
        title: 'Lead task',
        assigneeId: lead.id,
      });
      const leadTab = await socketOf(lead, first);
      const remainingTab = await socketOf(owner, second);
      await http(lead).post(`/api/workspaces/${workspaceId}/leave`).expect(204);
      await waitForSocketToLeave(first, leadTab, projectRoom());
      expect(await remainingTab.waitFor('task:updated')).toMatchObject({
        id: assignedToLead.id,
        assignee: null,
      });
      expect(await historyOf(assignedToLead.id)).toEqual([
        expect.objectContaining({
          author: null,
          field: 'assignee',
          newValue: null,
        }),
      ]);
      await settle();
      expect(leadTab.received('task:updated')).toEqual([]);
      await http(lead).get(boardPath()).expect(404);
    });

    it('clears project rooms when a project or its workspace is deleted', async () => {
      const leadTab = await socketOf(lead, second);
      expect(socketRooms(second, leadTab)?.has(projectRoom())).toBe(true);
      await http(owner).delete(projectPath()).expect(204);
      await waitForSocketToLeave(second, leadTab, projectRoom());

      const nextProject = await createProject({
        key: 'NEXT',
        name: 'Next',
        members: [{ userId: lead.id, role: 'project_admin' }],
      });
      await waitForSocketToJoin(second, leadTab, projectRoom(nextProject));
      await http(owner).delete(`/api/workspaces/${workspaceId}`).expect(204);
      await waitForSocketToLeave(second, leadTab, projectRoom(nextProject));
    });
  });
});
