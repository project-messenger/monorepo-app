import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import {
  conversations,
  messages,
} from './../src/conversations/conversations.table.js';
import type { Database } from './../src/database/database.js';
import { projectMembers, projects } from './../src/projects/projects.table.js';
import { DEFAULT_TASK_STATUSES } from './../src/tasks/task-statuses.js';
import {
  taskChecklistItems,
  taskHistory,
  tasks,
  taskStatuses,
} from './../src/tasks/tasks.table.js';
import { users } from './../src/users/users.table.js';
import type { WorkspaceRole } from './../src/workspaces/workspaces.schema.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';

// Contract KAN-122: project key, task statuses, tasks, checklist, history,
// sources and assignee removal.

interface TestUser {
  id: string;
  name: string;
  email: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

describe('Tasks (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  // A new workspace and project for every test:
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

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `tasks-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id, name: users.name, email: users.email });
    userIds.push(user.id);
    const issued = await app.get(SessionService).create(user.id);
    return { ...user, cookie: issued.cookie.split(';')[0] };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());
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
    const workspace = await http(owner)
      .post('/api/workspaces')
      .send({ name: 'Dev team' })
      .expect(201);
    workspaceId = workspace.body.id;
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
    const project = await http(owner)
      .post(projectsPath())
      .send({
        key: 'SITE',
        name: 'Site',
        description: 'The public site',
        members: [
          { userId: lead.id, role: 'project_admin' },
          { userId: dev.id, role: 'developer' },
        ],
      })
      .expect(201);
    projectId = project.body.id;
  });

  afterAll(async () => {
    try {
      if (workspaceIds.length > 0) {
        await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
      }
      await db.delete(users).where(inArray(users.id, userIds));
    } finally {
      await app?.close();
    }
  });

  function http(user: TestUser = owner) {
    return request.agent(app.getHttpServer()).set('Cookie', user.cookie);
  }

  function projectsPath() {
    return `/api/workspaces/${workspaceId}/projects`;
  }

  function projectPath(id = projectId) {
    return `${projectsPath()}/${id}`;
  }

  function tasksPath(id = projectId) {
    return `${projectPath(id)}/tasks`;
  }

  function statusesPath(id = projectId) {
    return `${tasksPath(id)}/statuses`;
  }

  function taskPath(taskId: string, id = projectId) {
    return `${tasksPath(id)}/${taskId}`;
  }

  function historyPath(taskId: string, id = projectId) {
    return `${taskPath(taskId, id)}/history`;
  }

  function checklistPath(taskId: string, id = projectId) {
    return `${taskPath(taskId, id)}/checklist`;
  }

  function checklistItemPath(taskId: string, itemId: string, id = projectId) {
    return `${checklistPath(taskId, id)}/${itemId}`;
  }

  function channelsPath(id = projectId) {
    return `${projectPath(id)}/channels`;
  }

  async function createTask(
    user: TestUser,
    body: Record<string, unknown>,
    project = projectId,
  ) {
    const response = await http(user)
      .post(tasksPath(project))
      .send(body)
      .expect(201);
    return response.body;
  }

  async function createProjectBy(
    user: TestUser,
    body: Record<string, unknown>,
  ): Promise<string> {
    const response = await http(user)
      .post(projectsPath())
      .send(body)
      .expect(201);
    return response.body.id;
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

  async function defaultChannelOf(project = projectId): Promise<string> {
    const [row] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.projectId, project),
          eq(conversations.name, 'Обсуждения'),
        ),
      );
    if (!row) throw new Error('Default channel is missing');
    return row.id;
  }

  async function createMessage(
    conversationId: string,
    userId: string,
    text: string,
  ): Promise<string> {
    const [next] = await db
      .select({
        seq: sql<string>`coalesce(max(${messages.seq}), 0) + 1`,
      })
      .from(messages)
      .where(eq(messages.conversationId, conversationId));
    const seq = String(next?.seq ?? '1');
    const [row] = await db
      .insert(messages)
      .values({
        conversationId,
        kind: 'user',
        userId,
        clientId: randomUUID(),
        seq,
        changeSeq: seq,
        text,
      })
      .returning({ id: messages.id });
    return row.id;
  }

  function settle(ms = 20) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Waits until `count` backends are blocked by the transaction of `pid`. */
  async function waitForBlockedBy(pid: number, count = 1): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const rows = (await db.execute(
        sql`
          select pid, pg_blocking_pids(pid) as blockers
          from pg_stat_activity
          where datname = current_database()
            and pid <> pg_backend_pid()
            and cardinality(pg_blocking_pids(pid)) > 0
        `,
        'objects',
      )) as { pid: number; blockers: number[] }[];
      const blocked = new Set<number>([pid]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const row of rows) {
          if (
            !blocked.has(row.pid) &&
            row.blockers.some((blocker) => blocked.has(blocker))
          ) {
            blocked.add(row.pid);
            grew = true;
          }
        }
      }
      if (blocked.size - 1 >= count) return;
      await settle();
    }
    throw new Error(
      `Fewer than ${count} backends wait for the transaction ${pid}`,
    );
  }

  async function historyOf(
    taskId: string,
    user: TestUser = owner,
    project = projectId,
  ) {
    const response = await http(user)
      .get(historyPath(taskId, project))
      .expect(200);
    return response.body as Array<{
      id: string;
      author: { id: string; name: string } | null;
      field: string;
      oldValue: unknown;
      newValue: unknown;
      createdAt: string;
    }>;
  }

  describe('project key and task statuses', () => {
    it('creates the four default task statuses for a new project', async () => {
      const rows = await statusesOf();
      expect(rows.map(({ name, position }) => ({ name, position }))).toEqual(
        DEFAULT_TASK_STATUSES.map(({ name, position }) => ({
          name,
          position,
        })),
      );
      const [project] = await db
        .select({ nextTaskNumber: projects.nextTaskNumber })
        .from(projects)
        .where(eq(projects.id, projectId));
      expect(project.nextTaskNumber).toBe(1);
    });

    it('lists all project statuses, including empty ones, for project members', async () => {
      const expected = (await statusesOf()).map(({ id, name }) => ({
        id,
        name,
      }));
      const response = await http(dev).get(statusesPath()).expect(200);
      expect(response.body).toEqual(expected);
      // One task in the first status leaves the rest empty; all are listed.
      const first = await createTask(owner, { title: 'In first status' });
      expect(first.status.id).toBe(expected[0].id);
      expect((await statusesOf()).length).toBe(4);
      const after = await http(owner).get(statusesPath()).expect(200);
      expect(after.body).toEqual(expected);
    });

    it('lets a Project Admin change the key before the first task and locks it after', async () => {
      const renamed = await http(lead)
        .patch(projectPath())
        .send({ key: ' newsite ' })
        .expect(200);
      expect(renamed.body).toMatchObject({ id: projectId, key: 'NEWSITE' });

      const created = await createTask(owner, { title: 'First task' });
      expect(created.key).toBe('NEWSITE-1');

      const locked = await http(lead)
        .patch(projectPath())
        .send({ key: 'OTHER' })
        .expect(409);
      expect(locked.body).toMatchObject({ errorCode: 'project_key_locked' });

      // The same normalized key stays a no-op even after the first task.
      const same = await http(lead)
        .patch(projectPath())
        .send({ key: ' newsite ' })
        .expect(200);
      expect(same.body.key).toBe('NEWSITE');

      const renamedProject = await http(lead)
        .patch(projectPath())
        .send({ name: 'New site' })
        .expect(200);
      expect(renamedProject.body).toMatchObject({
        key: 'NEWSITE',
        name: 'New site',
      });

      const second = await createTask(owner, { title: 'Second task' });
      expect(second.key).toBe('NEWSITE-2');
    });

    it('serializes a key change with creating the first task', async () => {
      const [patch, created] = await Promise.all([
        http(owner).patch(projectPath()).send({ key: 'RACE' }),
        http(dev).post(tasksPath()).send({ title: 'Race task' }),
      ]);

      expect(created.status).toBe(201);
      if (patch.status === 200) {
        expect(patch.body.key).toBe('RACE');
        expect(created.body.key).toBe('RACE-1');
      } else {
        expect(patch.status).toBe(409);
        expect(patch.body).toMatchObject({
          errorCode: 'project_key_locked',
        });
        expect(created.body.key).toBe('SITE-1');
      }

      const card = await http(owner).get(projectPath()).expect(200);
      expect(card.body.key).toBe(patch.status === 200 ? 'RACE' : 'SITE');
      const list = await http(owner).get(tasksPath()).expect(200);
      expect(list.body).toHaveLength(1);
    });

    it('fills keys and task statuses for existing projects in the migration', async () => {
      const schema = `migration_${randomUUID().replaceAll('-', '')}`;
      const ids = {
        ws1: randomUUID(),
        ws2: randomUUID(),
        site: randomUUID(),
        siteAgain: randomUUID(),
        digits: randomUUID(),
        blank: randomUUID(),
        long: randomUUID(),
        otherSite: randomUUID(),
      };
      const tasksMigration = '20261219213844_steady_anthem';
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
          for (const name of names.filter((name) => name < tasksMigration)) {
            for (const statement of await statements(name)) {
              await tx.execute(sql.raw(statement));
            }
          }
          await tx.execute(sql`
            insert into workspaces (id, name)
            values (${ids.ws1}, 'Team A'), (${ids.ws2}, 'Team B')
          `);
          await tx.execute(sql`
            insert into projects
              (id, workspace_id, name, description, created_at, updated_at)
            values
              (${ids.site}, ${ids.ws1}, 'Сайт', '', '2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z'),
              (${ids.siteAgain}, ${ids.ws1}, 'Сайт', '', '2026-01-01T00:00:02Z', '2026-01-01T00:00:02Z'),
              (${ids.digits}, ${ids.ws1}, '123 Проект', '', '2026-01-01T00:00:03Z', '2026-01-01T00:00:03Z'),
              (${ids.blank}, ${ids.ws1}, '   ', '', '2026-01-01T00:00:04Z', '2026-01-01T00:00:04Z'),
              (${ids.long}, ${ids.ws1}, 'A very long project name', '', '2026-01-01T00:00:05Z', '2026-01-01T00:00:05Z'),
              (${ids.otherSite}, ${ids.ws2}, 'Сайт', '', '2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z')
          `);
        });

        await db.transaction(async (tx) => {
          await tx.execute(
            sql`SET LOCAL search_path TO ${sql.identifier(schema)}`,
          );
          for (const statement of await statements(tasksMigration)) {
            await tx.execute(sql.raw(statement));
          }

          const projectRows = await tx
            .select({
              id: projects.id,
              key: projects.key,
              nextTaskNumber: projects.nextTaskNumber,
            })
            .from(projects)
            .where(
              inArray(projects.id, [
                ids.site,
                ids.siteAgain,
                ids.digits,
                ids.blank,
                ids.long,
                ids.otherSite,
              ]),
            );
          expect(
            Object.fromEntries(projectRows.map((row) => [row.id, row.key])),
          ).toEqual({
            [ids.site]: 'SAIT',
            [ids.siteAgain]: 'SAIT2',
            [ids.digits]: 'P1',
            [ids.blank]: 'P2',
            [ids.long]: 'AVERYLONGP',
            [ids.otherSite]: 'SAIT',
          });
          expect(projectRows.every((row) => row.nextTaskNumber === 1)).toBe(
            true,
          );

          const statusRows = await tx
            .select({
              projectId: taskStatuses.projectId,
              name: taskStatuses.name,
              position: taskStatuses.position,
            })
            .from(taskStatuses)
            .orderBy(
              asc(taskStatuses.projectId),
              asc(taskStatuses.position),
              asc(taskStatuses.id),
            );
          expect(statusRows).toHaveLength(24);
          for (const id of [
            ids.site,
            ids.siteAgain,
            ids.digits,
            ids.blank,
            ids.long,
            ids.otherSite,
          ]) {
            expect(
              statusRows
                .filter((row) => row.projectId === id)
                .map(({ name, position }) => ({ name, position })),
            ).toEqual(
              DEFAULT_TASK_STATUSES.map(({ name, position }) => ({
                name,
                position,
              })),
            );
          }
        });
      } finally {
        await db.execute(sql.raw(`DROP SCHEMA "${schema}" CASCADE`));
      }
    });
  });

  describe('create and read tasks', () => {
    it('creates the task with defaults and appends to the first status', async () => {
      const created = await createTask(owner, { title: '  Fix login  ' });

      expect(created).toEqual({
        id: expect.any(String),
        key: 'SITE-1',
        number: 1,
        projectId,
        discussionConversationId: expect.any(String),
        title: 'Fix login',
        description: '',
        status: {
          id: expect.any(String),
          name: 'Нужно сделать',
        },
        priority: 'medium',
        dueDate: null,
        position: '1024',
        assignee: null,
        author: { id: owner.id, name: 'Olga Owner' },
        source: null,
        blockedReason: null,
        archivedAt: null,
        checklist: [],
        createdAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
        updatedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      });
      const firstStatus = (await statusesOf())[0];
      expect(created.status.id).toBe(firstStatus.id);

      const fetched = await http(dev).get(taskPath(created.id)).expect(200);
      expect(fetched.body).toEqual(created);
      expect(await historyOf(created.id)).toEqual([]);
    });

    it('creates with status, assignee, priority, date, description and ordered checklist', async () => {
      const [, second] = await statusesOf();
      const created = await createTask(dev, {
        title: 'Full task',
        description: '  Details  ',
        statusId: second.id.toUpperCase(),
        assigneeId: lead.id.toUpperCase(),
        priority: 'urgent',
        dueDate: '2026-12-31',
        checklist: [{ text: ' First ', isDone: true }, { text: 'Second' }],
      });

      expect(created).toMatchObject({
        key: 'SITE-1',
        title: 'Full task',
        description: 'Details',
        status: { id: second.id, name: 'В работе' },
        assignee: { id: lead.id, name: 'Lena Lead' },
        author: { id: dev.id, name: 'Denis Dev' },
        priority: 'urgent',
        dueDate: '2026-12-31',
        position: '1024',
        source: null,
        checklist: [
          {
            id: expect.any(String),
            text: 'First',
            isDone: true,
            position: '1024',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
          },
          {
            id: expect.any(String),
            text: 'Second',
            isDone: false,
            position: '2048',
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
          },
        ],
      });
      expect(await historyOf(created.id, dev)).toEqual([]);
    });

    it('validates create input and references in the same project', async () => {
      for (const body of [
        {},
        { title: '   ' },
        { title: 'a'.repeat(201) },
        { title: 'a\u0000b' },
        { title: 'T', description: 'a'.repeat(10001) },
        { title: 'T', priority: 'critical' },
        { title: 'T', dueDate: '31.12.2026' },
        { title: 'T', dueDate: '0000-01-01' },
        { title: 'T', statusId: 'bad' },
        { title: 'T', assigneeId: 'bad' },
        { title: 'T', checklist: [{ text: '   ' }] },
        { title: 'T', checklist: [{ text: 'a'.repeat(201) }] },
        { title: 'T', checklist: ['plain text'] },
        {
          title: 'T',
          source: { conversationId: 'bad', messageId: '1' },
        },
        {
          title: 'T',
          source: { conversationId: randomUUID(), messageId: '0' },
        },
      ]) {
        const response = await http(owner)
          .post(tasksPath())
          .send(body)
          .expect(400);
        expect(response.body.errorCode).toBe('validation_failed');
      }

      const otherProject = await createProjectBy(owner, {
        key: 'OTHER',
        name: 'Other',
      });
      const [otherStatus] = await statusesOf(otherProject);
      for (const body of [
        { title: 'T', statusId: otherStatus.id },
        { title: 'T', statusId: randomUUID() },
        { title: 'T', assigneeId: outsider.id },
        { title: 'T', assigneeId: stranger.id },
        { title: 'T', assigneeId: randomUUID() },
      ]) {
        const response = await http(owner)
          .post(tasksPath())
          .send(body)
          .expect(400);
        expect(response.body.errorCode).toBeUndefined();
      }

      const list = await http(owner).get(tasksPath()).expect(200);
      expect(list.body).toEqual([]);
    });

    it('creates numbers and end positions without gaps or races', async () => {
      const responses = await Promise.all(
        Array.from({ length: 8 }, (_, index) =>
          http(dev)
            .post(tasksPath())
            .send({ title: `Task ${index + 1}` })
            .expect(201),
        ),
      );
      const created = responses
        .map((response) => response.body)
        .sort((a, b) => a.number - b.number);

      expect(created.map((task) => task.number)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8,
      ]);
      expect(created.map((task) => task.key)).toEqual([
        'SITE-1',
        'SITE-2',
        'SITE-3',
        'SITE-4',
        'SITE-5',
        'SITE-6',
        'SITE-7',
        'SITE-8',
      ]);
      expect(new Set(created.map((task) => task.position)).size).toBe(8);
      expect(created.map((task) => task.position)).toEqual([
        '1024',
        '2048',
        '3072',
        '4096',
        '5120',
        '6144',
        '7168',
        '8192',
      ]);
      const list = await http(dev).get(tasksPath()).expect(200);
      expect(list.body.map((task: { number: number }) => task.number)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8,
      ]);
    });

    it('does not burn a task number when creation fails', async () => {
      const otherProject = await createProjectBy(owner, {
        key: 'OTHER',
        name: 'Other',
      });
      const [otherStatus] = await statusesOf(otherProject);
      const open = await defaultChannelOf();
      const messageId = await createMessage(open, owner.id, 'Message');

      await http(owner)
        .post(tasksPath())
        .send({ title: 'Bad status', statusId: otherStatus.id })
        .expect(400);
      await http(owner)
        .post(tasksPath())
        .send({ title: 'Bad assignee', assigneeId: outsider.id })
        .expect(400);
      await http(owner)
        .post(tasksPath())
        .send({
          title: 'Bad source',
          source: { conversationId: randomUUID(), messageId },
        })
        .expect(404);

      // Fail the task INSERT after UPDATE projects.next_task_number has run:
      // the transaction must roll the counter back.
      await db.execute(
        sql.raw(
          `ALTER TABLE "tasks" ADD CONSTRAINT "tasks_test_fail_after_counter" CHECK ("title" <> 'Fail after counter') NOT VALID`,
        ),
      );
      try {
        const failed = await http(owner)
          .post(tasksPath())
          .send({ title: 'Fail after counter' });
        expect(failed.status).toBe(500);
      } finally {
        await db.execute(
          sql.raw(
            `ALTER TABLE "tasks" DROP CONSTRAINT IF EXISTS "tasks_test_fail_after_counter"`,
          ),
        );
      }

      const created = await createTask(owner, { title: 'First real task' });
      expect(created).toMatchObject({
        key: 'SITE-1',
        number: 1,
        position: '1024',
      });
      const [project] = await db
        .select({ nextTaskNumber: projects.nextTaskNumber })
        .from(projects)
        .where(eq(projects.id, projectId));
      expect(project.nextTaskNumber).toBe(2);
    });

    it('lists short cards ordered by status and position without description or checklist', async () => {
      const [first, second] = await statusesOf();
      const a = await createTask(owner, {
        title: 'A',
        description: 'Hidden A',
        checklist: [{ text: 'Hidden item' }],
      });
      const b = await createTask(owner, {
        title: 'B',
        statusId: second.id,
      });
      const c = await createTask(owner, { title: 'C' });
      expect(a.status.id).toBe(first.id);

      const response = await http(dev).get(tasksPath()).expect(200);
      expect(response.body.map((task: { id: string }) => task.id)).toEqual([
        a.id,
        c.id,
        b.id,
      ]);
      for (const card of response.body) {
        expect(card).not.toHaveProperty('description');
        expect(card).not.toHaveProperty('checklist');
        expect(card).toMatchObject({
          key: expect.stringMatching(/^SITE-\d+$/),
          author: { id: owner.id, name: 'Olga Owner' },
        });
      }
      expect(response.body[0]).toMatchObject({
        id: a.id,
        key: 'SITE-1',
        number: 1,
        projectId,
        title: 'A',
        status: { id: first.id, name: 'Нужно сделать' },
        priority: 'medium',
        dueDate: null,
        position: '1024',
        assignee: null,
        source: null,
      });
    });

    it('filters by status, assignee, priority, inclusive due range and source', async () => {
      const [first, second] = await statusesOf();
      const open = await defaultChannelOf();
      const firstMessage = await createMessage(open, dev.id, 'First');
      const secondMessage = await createMessage(open, dev.id, 'Second');
      const task1 = await createTask(owner, {
        title: 'High urgent date',
        assigneeId: dev.id,
        priority: 'high',
        dueDate: '2026-12-10',
        source: { conversationId: open, messageId: firstMessage },
      });
      const task2 = await createTask(owner, {
        title: 'Low middle date',
        assigneeId: lead.id,
        priority: 'low',
        dueDate: '2026-12-20',
        source: { conversationId: open, messageId: secondMessage },
      });
      const task3 = await createTask(owner, {
        title: 'High late date',
        statusId: second.id,
        assigneeId: dev.id,
        priority: 'high',
        dueDate: '2026-12-31',
      });

      async function listIds(query: Record<string, string>) {
        const response = await http(dev)
          .get(tasksPath())
          .query(query)
          .expect(200);
        return response.body.map((task: { id: string }) => task.id);
      }

      expect(await listIds({ statusId: second.id })).toEqual([task3.id]);
      expect(await listIds({ statusId: first.id })).toEqual([
        task1.id,
        task2.id,
      ]);
      expect(await listIds({ assigneeId: dev.id })).toEqual([
        task1.id,
        task3.id,
      ]);
      expect(await listIds({ priority: 'high' })).toEqual([task1.id, task3.id]);
      expect(await listIds({ priority: 'low' })).toEqual([task2.id]);
      expect(
        await listIds({
          statusId: first.id.toUpperCase(),
          priority: 'high',
        }),
      ).toEqual([task1.id]);
      expect(
        await listIds({ dueFrom: '2026-12-15', dueTo: '2026-12-31' }),
      ).toEqual([task2.id, task3.id]);
      expect(
        await listIds({ dueFrom: '2026-12-10', dueTo: '2026-12-20' }),
      ).toEqual([task1.id, task2.id]);
      expect(
        await listIds({ dueFrom: '2026-12-20', dueTo: '2026-12-20' }),
      ).toEqual([task2.id]);
      expect(await listIds({ sourceConversationId: open })).toEqual([
        task1.id,
        task2.id,
      ]);
      expect(await listIds({ sourceMessageId: firstMessage })).toEqual([
        task1.id,
      ]);
      expect(
        await listIds({
          sourceConversationId: open,
          sourceMessageId: secondMessage,
        }),
      ).toEqual([task2.id]);
      expect(await listIds({ assigneeId: lead.id, priority: 'low' })).toEqual([
        task2.id,
      ]);

      for (const query of [
        { statusId: 'bad' },
        { assigneeId: 'bad' },
        { priority: 'critical' },
        { dueFrom: '2026-02-30' },
        { dueFrom: '0000-01-01' },
        { dueTo: '31.12.2026' },
        { dueTo: '0000-12-31' },
        { sourceConversationId: 'bad' },
        { sourceMessageId: 'abc' },
        { sourceMessageId: '0' },
      ]) {
        const response = await http(dev)
          .get(tasksPath())
          .query(query)
          .expect(400);
        expect(response.body.errorCode).toBe('validation_failed');
      }
    });

    it('returns 404 for a missing task or a task of another project and 400 for a bad id', async () => {
      const otherProject = await createProjectBy(owner, {
        key: 'OTHER',
        name: 'Other',
      });
      const foreignTask = await createTask(
        owner,
        { title: 'Foreign task' },
        otherProject,
      );

      await http(owner).get(taskPath(randomUUID())).expect(404);
      await http(owner).get(taskPath(foreignTask.id)).expect(404);
      await http(owner).get(taskPath('bad')).expect(400);
      await http(owner).get(`${tasksPath()}/statuses`).expect(200);
      await http(owner)
        .get(`/api/workspaces/${workspaceId}/projects/bad/tasks/statuses`)
        .expect(400);
      await http(owner).get(historyPath(randomUUID())).expect(404);
      await http(owner).get(historyPath(foreignTask.id)).expect(404);
      await http(owner)
        .patch(taskPath(randomUUID()))
        .send({ title: 'X' })
        .expect(404);
      await http(owner).patch(taskPath('bad')).send({ title: 'X' }).expect(400);
    });

    it('answers 404 to workspace Owner/Admin and other users outside the project', async () => {
      const task = await createTask(owner, { title: 'Private task' });
      // The workspace Owner is not a member of a project created by an Admin.
      const adminProject = await createProjectBy(admin, {
        key: 'ADM',
        name: 'Admin project',
      });
      const adminTask = await createTask(
        admin,
        { title: 'Admin task' },
        adminProject,
      );
      expect(
        (await http(admin).get(tasksPath(adminProject)).expect(200)).body,
      ).toHaveLength(1);

      for (const who of [outsider, stranger]) {
        await http(who).get(tasksPath()).expect(404);
        await http(who).get(statusesPath()).expect(404);
        await http(who)
          .post(tasksPath())
          .send({ title: 'Not allowed' })
          .expect(404);
        await http(who).get(taskPath(task.id)).expect(404);
        await http(who).get(historyPath(task.id)).expect(404);
        await http(who)
          .patch(taskPath(task.id))
          .send({ title: 'X' })
          .expect(404);
        await http(who)
          .post(checklistPath(task.id))
          .send({ text: 'Step' })
          .expect(404);
      }
      // Admin is a workspace Admin but not in "Site".
      await http(admin).get(tasksPath()).expect(404);
      await http(admin).get(statusesPath()).expect(404);
      await http(admin)
        .post(tasksPath())
        .send({ title: 'Not allowed' })
        .expect(404);
      await http(admin).get(taskPath(task.id)).expect(404);
      await http(admin).get(historyPath(task.id)).expect(404);
      await http(admin)
        .patch(taskPath(task.id))
        .send({ title: 'X' })
        .expect(404);
      // Owner is the workspace Owner but not in the Admin's project.
      await http(owner).get(tasksPath(adminProject)).expect(404);
      await http(owner).get(statusesPath(adminProject)).expect(404);
      await http(owner)
        .post(tasksPath(adminProject))
        .send({ title: 'Not allowed' })
        .expect(404);
      await http(owner).get(taskPath(adminTask.id, adminProject)).expect(404);
      await http(owner)
        .patch(taskPath(adminTask.id, adminProject))
        .send({ title: 'X' })
        .expect(404);
      await http(owner)
        .post(checklistPath(adminTask.id, adminProject))
        .send({ text: 'Step' })
        .expect(404);
    });
  });

  describe('update and history', () => {
    it('changes fields, records history and moves the task to the end on status change', async () => {
      const [first, second] = await statusesOf();
      const taskA = await createTask(owner, {
        title: 'First',
        description: 'Desc',
        statusId: first.id,
        assigneeId: dev.id,
        priority: 'low',
        dueDate: '2026-12-31',
      });
      const taskB = await createTask(owner, {
        title: 'Second',
        statusId: second.id,
      });

      const updated = await http(lead)
        .patch(taskPath(taskA.id))
        .send({
          title: 'Updated',
          description: 'New desc',
          priority: 'high',
          dueDate: null,
          assigneeId: lead.id,
          statusId: second.id,
        })
        .expect(200);

      expect(updated.body).toMatchObject({
        id: taskA.id,
        key: 'SITE-1',
        title: 'Updated',
        description: 'New desc',
        priority: 'high',
        dueDate: null,
        assignee: { id: lead.id, name: 'Lena Lead' },
        status: { id: second.id, name: 'В работе' },
        position: '2048',
      });

      const history = await historyOf(taskA.id);
      expect(history).toHaveLength(6);
      const byField = Object.fromEntries(
        history.map((entry) => [entry.field, entry]),
      );
      expect(Object.keys(byField).sort()).toEqual(
        [
          'assignee',
          'description',
          'dueDate',
          'priority',
          'status',
          'title',
        ].sort(),
      );
      for (const entry of history) {
        expect(entry).toMatchObject({
          id: expect.any(String),
          author: { id: lead.id, name: 'Lena Lead' },
          createdAt: expect.any(String),
        });
      }
      expect(byField.title).toMatchObject({
        oldValue: 'First',
        newValue: 'Updated',
      });
      expect(byField.description).toMatchObject({
        oldValue: 'Desc',
        newValue: 'New desc',
      });
      expect(byField.priority).toMatchObject({
        oldValue: 'low',
        newValue: 'high',
      });
      expect(byField.dueDate).toMatchObject({
        oldValue: '2026-12-31',
        newValue: null,
      });
      expect(byField.assignee).toMatchObject({
        oldValue: { id: dev.id, label: 'Denis Dev' },
        newValue: { id: lead.id, label: 'Lena Lead' },
      });
      expect(byField.status).toMatchObject({
        oldValue: { id: first.id, label: 'Нужно сделать' },
        newValue: { id: second.id, label: 'В работе' },
      });

      // The moved task went after the task that was already in the column.
      const column = await http(dev)
        .get(tasksPath())
        .query({ statusId: second.id })
        .expect(200);
      expect(
        column.body.map((task: { id: string; position: string }) => [
          task.id,
          task.position,
        ]),
      ).toEqual([
        [taskB.id, '1024'],
        [taskA.id, '2048'],
      ]);

      // A no-op update writes no history and does not change updatedAt.
      const noop = await http(lead)
        .patch(taskPath(taskA.id))
        .send({
          title: 'Updated',
          description: 'New desc',
          priority: 'high',
          dueDate: null,
          assigneeId: lead.id,
          statusId: second.id,
        })
        .expect(200);
      expect(noop.body.updatedAt).toBe(updated.body.updatedAt);
      expect(await historyOf(taskA.id)).toHaveLength(6);
    });

    it('records nullable values and clearing assignee, and keeps labels after renames', async () => {
      const [first, second] = await statusesOf();
      const task = await createTask(owner, {
        title: 'Labels',
        assigneeId: dev.id,
      });

      await http(owner)
        .patch(taskPath(task.id))
        .send({ assigneeId: lead.id, priority: 'high' })
        .expect(200);
      await http(owner)
        .patch(taskPath(task.id))
        .send({ dueDate: '2027-01-15' })
        .expect(200);
      await http(owner)
        .patch(taskPath(task.id))
        .send({ dueDate: null, assigneeId: null })
        .expect(200);

      await db
        .update(users)
        .set({ name: 'Denis Renamed' })
        .where(eq(users.id, dev.id));
      await db
        .update(taskStatuses)
        .set({ name: 'Backlog' })
        .where(eq(taskStatuses.id, first.id));

      const history = await historyOf(task.id);
      const assigneeHistory = history.filter(
        (entry) => entry.field === 'assignee',
      );
      expect(assigneeHistory).toHaveLength(2);
      const oldLabels = assigneeHistory.map((entry) => entry.oldValue);
      const newLabels = assigneeHistory.map((entry) => entry.newValue);
      expect(oldLabels).toContainEqual({
        id: dev.id,
        label: 'Denis Dev',
      });
      expect(newLabels).toContainEqual({
        id: lead.id,
        label: 'Lena Lead',
      });
      expect(newLabels).toContainEqual(null);

      const dueHistory = history.filter((entry) => entry.field === 'dueDate');
      expect(dueHistory).toHaveLength(2);
      expect(dueHistory[0]).toMatchObject({
        oldValue: null,
        newValue: '2027-01-15',
      });
      expect(dueHistory[1]).toMatchObject({
        oldValue: '2027-01-15',
        newValue: null,
      });

      // The new assignee change sees the renamed user, the old entry does not.
      await http(owner)
        .patch(taskPath(task.id))
        .send({ assigneeId: dev.id, statusId: second.id })
        .expect(200);
      const afterRename = await historyOf(task.id);
      const newAssignee = afterRename.find(
        (entry) =>
          entry.field === 'assignee' &&
          (entry.newValue as { id?: string } | null)?.id === dev.id,
      );
      expect(newAssignee).toMatchObject({
        oldValue: null,
        newValue: { id: dev.id, label: 'Denis Renamed' },
      });
      const oldStatus = afterRename.find((entry) => entry.field === 'status');
      expect(oldStatus).toMatchObject({
        oldValue: { id: first.id, label: 'Backlog' },
        newValue: { id: second.id, label: 'В работе' },
      });
      const oldAssignee = afterRename.find(
        (entry) =>
          entry.field === 'assignee' &&
          (entry.oldValue as { id?: string } | null)?.id === dev.id,
      );
      expect(oldAssignee?.oldValue).toEqual({
        id: dev.id,
        label: 'Denis Dev',
      });
      const taskAfter = await http(dev).get(taskPath(task.id)).expect(200);
      expect(taskAfter.body.assignee).toEqual({
        id: dev.id,
        name: 'Denis Renamed',
      });
    });

    it('validates update input and references and rejects a missing task', async () => {
      const task = await createTask(owner, { title: 'Original' });
      const otherProject = await createProjectBy(owner, {
        key: 'OTHER',
        name: 'Other',
      });
      const [otherStatus] = await statusesOf(otherProject);

      const empty = await http(owner)
        .patch(taskPath(task.id))
        .send({})
        .expect(400);
      expect(empty.body.errorCode).toBe('validation_failed');
      for (const body of [
        { title: '   ' },
        { dueDate: '2026-02-30' },
        { dueDate: '0000-12-31' },
        { priority: 'critical' },
        { statusId: 'bad' },
      ]) {
        const response = await http(owner)
          .patch(taskPath(task.id))
          .send(body)
          .expect(400);
        expect(response.body.errorCode).toBe('validation_failed');
      }
      for (const body of [
        { statusId: otherStatus.id },
        { statusId: randomUUID() },
        { assigneeId: outsider.id },
        { assigneeId: stranger.id },
      ]) {
        const response = await http(owner)
          .patch(taskPath(task.id))
          .send(body)
          .expect(400);
        expect(response.body.errorCode).toBeUndefined();
      }
      expect(await historyOf(task.id)).toEqual([]);
      const unchanged = await http(owner).get(taskPath(task.id)).expect(200);
      expect(unchanged.body.title).toBe('Original');
    });
  });

  describe('archive, restore and delete', () => {
    it('archives a task, hides it from active lists, shows it in the archive and restores it', async () => {
      const [, second] = await statusesOf();
      const open = await defaultChannelOf();
      const messageId = await createMessage(open, owner.id, 'Source');
      const task = await createTask(owner, {
        title: 'Archive me',
        description: 'Details',
        statusId: second.id,
        assigneeId: dev.id,
        priority: 'high',
        dueDate: '2026-12-31',
        checklist: [{ text: 'Step', isDone: true }],
        source: { conversationId: open, messageId },
      });

      const archived = await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      expect(archived.body).toMatchObject({
        id: task.id,
        key: task.key,
        status: task.status,
        position: task.position,
        assignee: task.assignee,
        source: task.source,
        checklist: task.checklist,
        archivedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      });

      const active = await http(dev).get(tasksPath()).expect(200);
      expect(active.body).toEqual([]);
      const explicitActive = await http(dev)
        .get(tasksPath())
        .query({ archived: 'false' })
        .expect(200);
      expect(explicitActive.body).toEqual([]);
      const archiveList = await http(dev)
        .get(tasksPath())
        .query({ archived: 'true' })
        .expect(200);
      expect(archiveList.body.map((card: { id: string }) => card.id)).toEqual([
        task.id,
      ]);
      expect(archiveList.body[0]).toMatchObject({
        id: task.id,
        archivedAt: archived.body.archivedAt,
      });
      expect(archiveList.body[0]).not.toHaveProperty('description');
      expect(archiveList.body[0]).not.toHaveProperty('checklist');

      const fetched = await http(dev).get(taskPath(task.id)).expect(200);
      expect(fetched.body).toEqual(archived.body);
      expect(fetched.body).toMatchObject({
        description: 'Details',
        checklist: task.checklist,
      });

      const history = await historyOf(task.id);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        author: { id: lead.id, name: 'Lena Lead' },
        field: 'archived',
        oldValue: false,
        newValue: true,
      });

      // Archiving an archived task is a no-op without history.
      const archivedAgain = await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      expect(archivedAgain.body.archivedAt).toBe(archived.body.archivedAt);
      expect(await historyOf(task.id)).toHaveLength(1);

      const restored = await http(lead)
        .post(`${taskPath(task.id)}/restore`)
        .expect(200);
      expect(restored.body).toMatchObject({
        id: task.id,
        archivedAt: null,
        status: task.status,
        // Restore puts the task at the end of its current column (KAN-121):
        // its archived position 1024 + step 1024.
        position: '2048',
        assignee: task.assignee,
        source: task.source,
        checklist: task.checklist,
      });
      const activeAfter = await http(dev).get(tasksPath()).expect(200);
      expect(activeAfter.body.map((card: { id: string }) => card.id)).toEqual([
        task.id,
      ]);
      const archiveAfter = await http(dev)
        .get(tasksPath())
        .query({ archived: 'true' })
        .expect(200);
      expect(archiveAfter.body).toEqual([]);

      const historyAfter = await historyOf(task.id);
      expect(historyAfter).toHaveLength(2);
      expect(historyAfter[1]).toMatchObject({
        author: { id: lead.id, name: 'Lena Lead' },
        field: 'archived',
        oldValue: true,
        newValue: false,
      });

      // Restoring an active task is a no-op without history.
      const restoredAgain = await http(lead)
        .post(`${taskPath(task.id)}/restore`)
        .expect(200);
      expect(restoredAgain.body.archivedAt).toBeNull();
      expect(await historyOf(task.id)).toHaveLength(2);

      await http(dev).get(tasksPath()).query({ archived: 'yes' }).expect(400);
    });

    it('makes an archived task read-only until restored', async () => {
      const task = await createTask(owner, { title: 'Read only' });
      const item = await http(dev)
        .post(checklistPath(task.id))
        .send({ text: 'Step' })
        .expect(201);
      await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);

      const patch = await http(dev)
        .patch(taskPath(task.id))
        .send({ title: 'Changed' })
        .expect(409);
      expect(patch.body).toMatchObject({ errorCode: 'task_archived' });
      const add = await http(dev)
        .post(checklistPath(task.id))
        .send({ text: 'Another' })
        .expect(409);
      expect(add.body).toMatchObject({ errorCode: 'task_archived' });
      const updateItem = await http(dev)
        .patch(checklistItemPath(task.id, item.body.id))
        .send({ isDone: true })
        .expect(409);
      expect(updateItem.body).toMatchObject({ errorCode: 'task_archived' });
      const deleteItem = await http(dev)
        .delete(checklistItemPath(task.id, item.body.id))
        .expect(409);
      expect(deleteItem.body).toMatchObject({ errorCode: 'task_archived' });

      const unchanged = await http(dev).get(taskPath(task.id)).expect(200);
      expect(unchanged.body).toMatchObject({
        title: 'Read only',
        archivedAt: expect.any(String),
        checklist: [{ id: item.body.id, text: 'Step', isDone: false }],
      });
      await http(dev).get(historyPath(task.id)).expect(200);

      await http(lead)
        .post(`${taskPath(task.id)}/restore`)
        .expect(200);
      await http(dev)
        .patch(taskPath(task.id))
        .send({ title: 'Changed' })
        .expect(200);
      await http(dev)
        .patch(checklistItemPath(task.id, item.body.id))
        .send({ isDone: true })
        .expect(200);
    });

    it('allows only a Project Admin to archive, restore or delete a task', async () => {
      const task = await createTask(owner, { title: 'Guarded' });

      for (const who of [outsider, admin, stranger]) {
        await http(who)
          .post(`${taskPath(task.id)}/archive`)
          .expect(404);
        await http(who)
          .post(`${taskPath(task.id)}/restore`)
          .expect(404);
        await http(who).delete(taskPath(task.id)).expect(404);
      }
      await http(dev)
        .post(`${taskPath(task.id)}/archive`)
        .expect(403);
      await http(lead)
        .post(`${taskPath(task.id)}/archive`)
        .expect(200);
      await http(dev)
        .post(`${taskPath(task.id)}/restore`)
        .expect(403);
      await http(dev).delete(taskPath(task.id)).expect(403);

      const stillThere = await http(dev).get(taskPath(task.id)).expect(200);
      expect(stillThere.body.archivedAt).toEqual(expect.any(String));

      for (const action of ['archive', 'restore']) {
        await http(lead)
          .post(`${taskPath('bad')}/${action}`)
          .expect(400);
        await http(lead)
          .post(`${taskPath(randomUUID())}/${action}`)
          .expect(404);
        await http(dev)
          .post(`${taskPath(randomUUID())}/${action}`)
          .expect(404);
      }
      await http(lead).delete(taskPath('bad')).expect(400);
      await http(lead).delete(taskPath(randomUUID())).expect(404);
      await http(dev).delete(taskPath(randomUUID())).expect(404);
    });

    it('deletes a task permanently, cascades checklist and history, and resets numbering after a key change', async () => {
      const task = await createTask(owner, {
        title: 'Delete me',
        checklist: [{ text: 'Step' }],
      });
      await http(owner)
        .patch(taskPath(task.id))
        .send({ priority: 'high' })
        .expect(200);
      expect(await historyOf(task.id)).toHaveLength(1);

      await http(lead).delete(taskPath(task.id)).expect(204);

      await http(owner).get(taskPath(task.id)).expect(404);
      await http(owner).get(historyPath(task.id)).expect(404);
      await http(owner).delete(taskPath(task.id)).expect(404);
      expect(
        await db
          .select()
          .from(taskChecklistItems)
          .where(eq(taskChecklistItems.taskId, task.id)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(taskHistory)
          .where(eq(taskHistory.taskId, task.id)),
      ).toEqual([]);
      expect((await http(owner).get(tasksPath()).expect(200)).body).toEqual([]);

      const second = await createTask(owner, { title: 'Second' });
      expect(second).toMatchObject({ key: 'SITE-2', number: 2 });

      // An archived task still counts as a task and keeps the key locked.
      await http(lead)
        .post(`${taskPath(second.id)}/archive`)
        .expect(200);
      const lockedByArchived = await http(lead)
        .patch(projectPath())
        .send({ key: 'OTHER' })
        .expect(409);
      expect(lockedByArchived.body).toMatchObject({
        errorCode: 'project_key_locked',
      });

      // Deleting the archived task leaves no tasks, so the key may change and
      // numbering restarts from 1 under the new key.
      await http(lead).delete(taskPath(second.id)).expect(204);
      const renamed = await http(lead)
        .patch(projectPath())
        .send({ key: ' other ' })
        .expect(200);
      expect(renamed.body).toMatchObject({ key: 'OTHER' });

      const third = await createTask(owner, { title: 'Third' });
      expect(third).toMatchObject({ key: 'OTHER-1', number: 1 });

      const lockedAgain = await http(lead)
        .patch(projectPath())
        .send({ key: 'THIRD' })
        .expect(409);
      expect(lockedAgain.body).toMatchObject({
        errorCode: 'project_key_locked',
      });
    });
  });

  describe('checklist', () => {
    it('adds, updates and deletes checklist items without writing history', async () => {
      const task = await createTask(owner, { title: 'Checklist task' });

      const first = await http(dev)
        .post(checklistPath(task.id))
        .send({ text: ' First ' })
        .expect(201);
      expect(first.body).toEqual({
        id: expect.any(String),
        text: 'First',
        isDone: false,
        position: '1024',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      const second = await http(dev)
        .post(checklistPath(task.id))
        .send({ text: 'Second', isDone: true })
        .expect(201);
      expect(second.body).toMatchObject({
        text: 'Second',
        isDone: true,
        position: '2048',
      });

      const full = await http(owner).get(taskPath(task.id)).expect(200);
      expect(
        full.body.checklist.map((item: { id: string }) => item.id),
      ).toEqual([first.body.id, second.body.id]);

      const updatedText = await http(dev)
        .patch(checklistItemPath(task.id, first.body.id))
        .send({ text: 'Edited' })
        .expect(200);
      expect(updatedText.body).toMatchObject({
        id: first.body.id,
        text: 'Edited',
        isDone: false,
      });
      const updatedDone = await http(dev)
        .patch(checklistItemPath(task.id, first.body.id))
        .send({ isDone: true })
        .expect(200);
      expect(updatedDone.body).toMatchObject({
        text: 'Edited',
        isDone: true,
      });
      const noop = await http(dev)
        .patch(checklistItemPath(task.id, first.body.id))
        .send({ text: 'Edited', isDone: true })
        .expect(200);
      expect(noop.body.updatedAt).toBe(updatedDone.body.updatedAt);

      for (const body of [{}, { text: '   ' }, { text: 'a'.repeat(201) }]) {
        const response = await http(dev)
          .post(checklistPath(task.id))
          .send(body)
          .expect(400);
        expect(response.body.errorCode).toBe('validation_failed');
      }
      const emptyPatch = await http(dev)
        .patch(checklistItemPath(task.id, first.body.id))
        .send({})
        .expect(400);
      expect(emptyPatch.body.errorCode).toBe('validation_failed');

      const otherTask = await createTask(owner, { title: 'Other task' });
      const otherItem = await http(owner)
        .post(checklistPath(otherTask.id))
        .send({ text: 'Other item' })
        .expect(201);
      await http(dev)
        .patch(checklistItemPath(task.id, otherItem.body.id))
        .send({ isDone: true })
        .expect(404);
      await http(dev)
        .patch(checklistItemPath(task.id, randomUUID()))
        .send({ isDone: true })
        .expect(404);
      await http(dev)
        .patch(checklistItemPath(task.id, 'bad'))
        .send({ isDone: true })
        .expect(400);
      await http(dev)
        .post(checklistPath(randomUUID()))
        .send({ text: 'Step' })
        .expect(404);

      await http(dev)
        .delete(checklistItemPath(task.id, second.body.id))
        .expect(204);
      const afterDelete = await http(owner).get(taskPath(task.id)).expect(200);
      expect(
        afterDelete.body.checklist.map((item: { id: string }) => item.id),
      ).toEqual([first.body.id]);
      await http(dev)
        .delete(checklistItemPath(task.id, second.body.id))
        .expect(404);
      await http(dev).delete(checklistItemPath(task.id, 'bad')).expect(400);

      // Checklist changes never appear in task history.
      expect(await historyOf(task.id)).toEqual([]);
      expect(await historyOf(otherTask.id)).toEqual([]);
    });
  });

  describe('task source', () => {
    it('creates from an open channel message and returns only source ids', async () => {
      const open = await defaultChannelOf();
      const messageId = await createMessage(open, dev.id, 'Secret message');

      const fromMessage = await createTask(dev, {
        title: 'From message',
        source: { conversationId: open.toUpperCase(), messageId },
      });
      expect(fromMessage.source).toEqual({
        conversationId: open,
        messageId,
      });
      expect(Object.keys(fromMessage.source).sort()).toEqual([
        'conversationId',
        'messageId',
      ]);
      expect(JSON.stringify(fromMessage)).not.toContain('Secret message');

      const fetched = await http(dev).get(taskPath(fromMessage.id)).expect(200);
      expect(fetched.body.source).toEqual({
        conversationId: open,
        messageId,
      });

      const noSource = await createTask(owner, { title: 'No source' });
      expect(noSource.source).toBeNull();
      const nullSource = await createTask(owner, {
        title: 'Null source',
        source: null,
      });
      expect(nullSource.source).toBeNull();

      const filtered = await http(dev)
        .get(tasksPath())
        .query({ sourceConversationId: open, sourceMessageId: messageId })
        .expect(200);
      expect(filtered.body.map((task: { id: string }) => task.id)).toEqual([
        fromMessage.id,
      ]);
    });

    it('requires closed-channel access to create from it, but shows the task to project members', async () => {
      const closed = await http(lead)
        .post(channelsPath())
        .send({ name: 'Secret', isPrivate: true })
        .expect(201);
      const conversationId = closed.body.id as string;
      const messageId = await createMessage(
        conversationId,
        lead.id,
        'Closed message',
      );

      // The workspace Owner is a Project Admin but not in the closed channel.
      await http(owner)
        .post(tasksPath())
        .send({
          title: 'No access',
          source: { conversationId, messageId },
        })
        .expect(404);
      // A Developer who is not a channel member too.
      await http(dev)
        .post(tasksPath())
        .send({
          title: 'No access',
          source: { conversationId, messageId },
        })
        .expect(404);

      const created = await createTask(lead, {
        title: 'Closed channel task',
        source: { conversationId, messageId },
      });
      expect(created.source).toEqual({ conversationId, messageId });

      // Dev has no channel access, but sees the task and its source ids.
      await http(dev).get(`${channelsPath()}/${conversationId}`).expect(404);
      const seenByDev = await http(dev).get(taskPath(created.id)).expect(200);
      expect(seenByDev.body.source).toEqual({
        conversationId,
        messageId,
      });
      expect(seenByDev.body.source).not.toHaveProperty('text');
      const ownerSees = await http(owner).get(taskPath(created.id)).expect(200);
      expect(ownerSees.body.source).toEqual({ conversationId, messageId });
      const list = await http(dev).get(tasksPath()).expect(200);
      expect(list.body.map((task: { id: string }) => task.id)).toEqual([
        created.id,
      ]);
    });

    it('answers the same 404 for a foreign project, conversation or message', async () => {
      const open = await defaultChannelOf();
      const openMessage = await createMessage(open, owner.id, 'Open');
      const otherProject = await createProjectBy(owner, {
        key: 'OTHER',
        name: 'Other',
      });
      const otherOpen = await defaultChannelOf(otherProject);
      const otherMessage = await createMessage(otherOpen, owner.id, 'Other');
      const missingId = '9223372036854775807';

      const sources = [
        { conversationId: otherOpen, messageId: otherMessage },
        { conversationId: randomUUID(), messageId: openMessage },
        { conversationId: open, messageId: otherMessage },
        { conversationId: open, messageId: missingId },
      ];
      const bodies: unknown[] = [];
      for (const source of sources) {
        const response = await http(owner)
          .post(tasksPath())
          .send({ title: 'Bad source', source })
          .expect(404);
        bodies.push(response.body);
      }
      expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);

      const list = await http(owner).get(tasksPath()).expect(200);
      expect(list.body).toEqual([]);
    });

    it('clears source with the soft-deleted message and keeps the task', async () => {
      const open = await defaultChannelOf();
      const messageId = await createMessage(open, owner.id, 'Delete me');
      const created = await createTask(owner, {
        title: 'Kept task',
        description: 'Still here',
        source: { conversationId: open, messageId },
      });

      const deleted = await http(owner)
        .delete(`/api/conversations/${open}/messages/${messageId}`)
        .expect(200);
      expect(deleted.body).toMatchObject({
        id: messageId,
        text: '',
        deletedAt: expect.any(String),
      });

      const fetched = await http(owner).get(taskPath(created.id)).expect(200);
      expect(fetched.body).toMatchObject({
        id: created.id,
        title: 'Kept task',
        description: 'Still here',
        source: null,
      });
      const list = await http(owner).get(tasksPath()).expect(200);
      expect(list.body).toHaveLength(1);
      expect(list.body[0].source).toBeNull();

      // A soft-deleted message is gone for new tasks too.
      await http(owner)
        .post(tasksPath())
        .send({
          title: 'From a tombstone',
          source: { conversationId: open, messageId },
        })
        .expect(404);
    });

    it('rejects a task source whose soft delete is in progress', async () => {
      const open = await defaultChannelOf();
      const messageId = await createMessage(open, dev.id, 'Delete first');
      let locked!: (pid: number) => void;
      let allowCommit!: () => void;
      const lockedPromise = new Promise<number>((resolve) => {
        locked = resolve;
      });
      const mayCommit = new Promise<void>((resolve) => {
        allowCommit = resolve;
      });
      const deleting = db.transaction(async (tx) => {
        const rows = (await tx.execute(
          sql`select pg_backend_pid() as pid`,
          'objects',
        )) as { pid: number }[];
        await tx
          .update(messages)
          .set({ text: '', deletedAt: sql`clock_timestamp()` })
          .where(eq(messages.id, messageId));
        locked(rows[0].pid);
        await mayCommit;
      });
      const pid = await lockedPromise;

      const creating = http(dev)
        .post(tasksPath())
        .send({
          title: 'Lost race',
          source: { conversationId: open, messageId },
        })
        .then((response) => response);
      try {
        await waitForBlockedBy(pid);
      } finally {
        allowCommit();
      }
      const [response] = await Promise.all([creating, deleting]);
      expect(response.status).toBe(404);
      expect(
        await db
          .select({ id: tasks.id })
          .from(tasks)
          .where(eq(tasks.projectId, projectId)),
      ).toEqual([]);
    });

    it('clears the source of a task created while the delete waits on the row lock', async () => {
      const open = await defaultChannelOf();
      const messageId = await createMessage(open, owner.id, 'Source');
      const [status] = await statusesOf();
      let locked!: (pid: number) => void;
      let allowRelease!: () => void;
      const lockedPromise = new Promise<number>((resolve) => {
        locked = resolve;
      });
      const mayRelease = new Promise<void>((resolve) => {
        allowRelease = resolve;
      });
      const holding = db.transaction(async (tx) => {
        const rows = (await tx.execute(
          sql`select pg_backend_pid() as pid`,
          'objects',
        )) as { pid: number }[];
        // Lock only the status row this task uses, not the whole tasks table:
        // parallel e2e files keep writing tasks. The create reads the status
        // and takes the conversation FOR KEY SHARE and message FOR SHARE, then
        // blocks at its INSERT on the status foreign-key check; the delete
        // waits on the conversation FOR UPDATE. Releasing the row lets the
        // create commit and the delete clear the new task's source.
        await tx
          .select({ id: taskStatuses.id })
          .from(taskStatuses)
          .where(eq(taskStatuses.id, status.id))
          .for('update');
        locked(rows[0].pid);
        await mayRelease;
      });
      const pid = await lockedPromise;

      const creating = http(owner)
        .post(tasksPath())
        .send({
          title: 'Created while delete waits',
          source: { conversationId: open, messageId },
        })
        .then((response): request.Response => response);
      let deleting: Promise<request.Response> | undefined;
      try {
        await waitForBlockedBy(pid);
        deleting = http(owner)
          .delete(`/api/conversations/${open}/messages/${messageId}`)
          .then((response): request.Response => response);
        await waitForBlockedBy(pid, 2);
      } finally {
        allowRelease();
      }
      const [created, deleted] = await Promise.all([
        creating,
        deleting ?? Promise.reject(new Error('Delete did not start')),
        holding,
      ]);
      expect(created.status).toBe(201);
      expect(created.body.source).toEqual({
        conversationId: open,
        messageId,
      });
      expect(deleted.status).toBe(200);
      const fetched = await http(owner)
        .get(taskPath(created.body.id))
        .expect(200);
      expect(fetched.body.source).toBeNull();
    });
  });

  describe('assignee removal', () => {
    it('clears assignee and records automatic history when removed from the project', async () => {
      const [firstStatus] = await statusesOf();
      const devTask = await createTask(dev, {
        title: 'Dev task',
        assigneeId: dev.id,
      });
      const leadTask = await createTask(owner, {
        title: 'Lead task',
        assigneeId: lead.id,
      });

      await http(lead).delete(`${projectPath()}/members/${dev.id}`).expect(204);

      const cleared = await http(owner).get(taskPath(devTask.id)).expect(200);
      expect(cleared.body).toMatchObject({
        id: devTask.id,
        assignee: null,
        status: { id: firstStatus.id, name: 'Нужно сделать' },
        author: { id: dev.id, name: 'Denis Dev' },
      });
      const history = await historyOf(devTask.id);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        author: null,
        field: 'assignee',
        oldValue: { id: dev.id, label: 'Denis Dev' },
        newValue: null,
        createdAt: expect.any(String),
      });

      const untouched = await http(owner)
        .get(taskPath(leadTask.id))
        .expect(200);
      expect(untouched.body.assignee).toEqual({
        id: lead.id,
        name: 'Lena Lead',
      });
      expect(await historyOf(leadTask.id)).toEqual([]);

      // History and authorship persist after the member loses access.
      await http(dev).get(tasksPath()).expect(404);
      await http(dev).get(taskPath(devTask.id)).expect(404);
      expect(await historyOf(devTask.id)).toHaveLength(1);
    });

    it('clears assignee across workspace projects when removed from the workspace', async () => {
      const secondProject = await createProjectBy(owner, {
        key: 'SECOND',
        name: 'Second',
        members: [{ userId: dev.id, role: 'developer' }],
      });
      const firstTask = await createTask(dev, {
        title: 'Main project task',
        assigneeId: dev.id,
      });
      const secondTask = await createTask(
        dev,
        { title: 'Second project task', assigneeId: dev.id },
        secondProject,
      );
      const otherTask = await createTask(owner, {
        title: 'Not dev',
        assigneeId: owner.id,
      });

      await http(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${dev.id}`)
        .expect(204);

      for (const [project, task] of [
        [projectId, firstTask],
        [secondProject, secondTask],
      ] as const) {
        const cleared = await http(owner)
          .get(taskPath(task.id, project))
          .expect(200);
        expect(cleared.body).toMatchObject({
          assignee: null,
          author: { id: dev.id, name: 'Denis Dev' },
        });
        const history = await historyOf(task.id, owner, project);
        expect(history).toHaveLength(1);
        expect(history[0]).toMatchObject({
          author: null,
          field: 'assignee',
          oldValue: { id: dev.id, label: 'Denis Dev' },
          newValue: null,
        });
      }
      const untouched = await http(owner)
        .get(taskPath(otherTask.id))
        .expect(200);
      expect(untouched.body.assignee).toEqual({
        id: owner.id,
        name: 'Olga Owner',
      });
      const members = await db
        .select({ projectId: projectMembers.projectId })
        .from(projectMembers)
        .where(eq(projectMembers.userId, dev.id));
      expect(members).toEqual([]);
    });

    it('clears assignee and records automatic history when a member leaves the workspace', async () => {
      const task = await createTask(owner, {
        title: 'Assigned before leave',
        assigneeId: dev.id,
      });

      await http(dev).post(`/api/workspaces/${workspaceId}/leave`).expect(204);

      const cleared = await http(owner).get(taskPath(task.id)).expect(200);
      expect(cleared.body.assignee).toBeNull();
      const history = await historyOf(task.id);
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        author: null,
        field: 'assignee',
        oldValue: { id: dev.id, label: 'Denis Dev' },
        newValue: null,
      });
      await http(dev).get(taskPath(task.id)).expect(404);
      await http(dev).get(`/api/workspaces/${workspaceId}/members`).expect(404);
    });
  });

  describe('project deletion cascade', () => {
    it('deletes tasks, statuses, checklist, history, channels and source messages with the project', async () => {
      const open = await defaultChannelOf();
      const messageId = await createMessage(open, owner.id, 'Source');
      const task = await createTask(owner, {
        title: 'Task to delete',
        assigneeId: dev.id,
        checklist: [{ text: 'Step' }],
        source: { conversationId: open, messageId },
      });
      await http(owner)
        .patch(taskPath(task.id))
        .send({ priority: 'high' })
        .expect(200);
      expect(await historyOf(task.id)).toHaveLength(1);

      await http(owner).delete(projectPath()).expect(204);

      expect(
        await db.select().from(tasks).where(eq(tasks.projectId, projectId)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(taskStatuses)
          .where(eq(taskStatuses.projectId, projectId)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(taskChecklistItems)
          .where(eq(taskChecklistItems.taskId, task.id)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(taskHistory)
          .where(eq(taskHistory.taskId, task.id)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(conversations)
          .where(eq(conversations.projectId, projectId)),
      ).toEqual([]);
      expect(
        await db.select().from(messages).where(eq(messages.id, messageId)),
      ).toEqual([]);
      await http(owner).get(tasksPath()).expect(404);
    });
  });

  it('describes the task endpoints in OpenAPI with named schemas', async () => {
    const { body: doc } = await request(app.getHttpServer())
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

    const schemas = doc.components.schemas;
    const nullable = (name: string, property: string, ref: string) => {
      const schema = schemas[name].properties[property];
      expect(schema).toEqual({
        nullable: true,
        anyOf: [{ $ref: `#/components/schemas/${ref}` }, { enum: [null] }],
      });
    };
    for (const [name, property, ref] of [
      ['TaskCard', 'assignee', 'TaskUser'],
      ['TaskCard', 'source', 'TaskSource'],
      ['Task', 'assignee', 'TaskUser'],
      ['Task', 'source', 'TaskSource'],
      ['CreateTaskRequest', 'source', 'TaskSource'],
      ['TaskHistoryEntry', 'author', 'TaskUser'],
      ['Message', 'savedFrom', 'SavedFrom'],
      ['Project', 'role', 'ProjectRole'],
    ] as const) {
      nullable(name, property, ref);
    }
    expect(schemas.TaskUser).toMatchObject({ type: 'object' });
    expect(schemas.TaskUser).not.toHaveProperty('nullable');
    expect(schemas.TaskCard.properties.author).toEqual({
      $ref: '#/components/schemas/TaskUser',
    });
    expect(schemas.ProjectRole).toMatchObject({
      type: 'string',
      enum: ['project_admin', 'developer'],
    });
    expect(schemas.ProjectRole).not.toHaveProperty('nullable');
    expect(schemas.TaskSource.properties.messageId).toMatchObject({
      type: 'string',
      maxLength: 19,
      pattern: '^[1-9][0-9]{0,18}$',
      description: expect.stringContaining('9223372036854775807'),
    });

    const tasksOps =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/tasks'];
    expect(json(tasksOps.get.responses['200'])).toEqual(arrayOf('TaskCard'));
    expect(json(tasksOps.post.requestBody)).toEqual(ref('CreateTaskRequest'));
    expect(json(tasksOps.post.responses['201'])).toEqual(ref('Task'));

    const statuses =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/tasks/statuses'];
    expect(json(statuses.get.responses['200'])).toEqual(arrayOf('TaskStatus'));

    const task =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/tasks/{taskId}'];
    expect(json(task.get.responses['200'])).toEqual(ref('Task'));
    expect(json(task.patch.requestBody)).toEqual(ref('UpdateTaskRequest'));
    expect(json(task.patch.responses['200'])).toEqual(ref('Task'));
    expect(task.delete.responses['204']).toBeDefined();
    expect(schemas.TaskCard.properties).toHaveProperty('archivedAt');
    expect(schemas.Task.properties).toHaveProperty('archivedAt');
    expect(schemas.TaskHistoryField.enum).toContain('archived');

    for (const action of ['archive', 'restore']) {
      const path =
        doc.paths[
          `/api/workspaces/{id}/projects/{projectId}/tasks/{taskId}/${action}`
        ];
      expect(json(path.post.responses['200'])).toEqual(ref('Task'));
    }
    const archivedParam = tasksOps.get.parameters.find(
      (parameter: { name: string }) => parameter.name === 'archived',
    );
    expect(archivedParam).toMatchObject({
      in: 'query',
      schema: { enum: ['true', 'false'] },
    });

    const history =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/tasks/{taskId}/history'
      ];
    expect(json(history.get.responses['200'])).toEqual(
      arrayOf('TaskHistoryEntry'),
    );

    const checklist =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/tasks/{taskId}/checklist'
      ];
    expect(json(checklist.post.requestBody)).toEqual(
      ref('CreateChecklistItemRequest'),
    );
    expect(json(checklist.post.responses['201'])).toEqual(
      ref('TaskChecklistItem'),
    );
    const item =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/tasks/{taskId}/checklist/{itemId}'
      ];
    expect(json(item.patch.requestBody)).toEqual(
      ref('UpdateChecklistItemRequest'),
    );
    expect(json(item.patch.responses['200'])).toEqual(ref('TaskChecklistItem'));
    expect(item.delete.responses['204']).toBeDefined();
  });
});
