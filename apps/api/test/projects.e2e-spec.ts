import { randomUUID } from 'node:crypto';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import type { Database } from './../src/database/database.js';
import { projectMembers, projects } from './../src/projects/projects.table.js';
import { users } from './../src/users/users.table.js';
import type { WorkspaceRole } from './../src/workspaces/workspaces.schema.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';

// Contract KAN-71, implementation KAN-93. Every route needs a session (KAN-58),
// so the tests sign in as fresh users: needs PostgreSQL with migrations
// applied. Who may do what — docs/permissions.md.

/** Ids nothing has: for validation and "not found" tests. */
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const PROJECT_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const USER_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const PROJECTS = `/api/workspaces/${WORKSPACE_ID}/projects`;
const PROJECT = `${PROJECTS}/${PROJECT_ID}`;

interface TestUser {
  id: string;
  name: string;
  email: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

describe('Projects (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  // Every user and workspace a test creates, deleted in afterAll.
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  // A new team for every test (beforeEach), so tests don't see each other's
  // changes. In the workspace: the Owner, an Admin and three Members. The
  // Owner's project "Site": the Owner and `lead` are Project Admins, `dev` a
  // Developer; the Admin and `outsider` are not in it.
  let owner: TestUser;
  let admin: TestUser;
  let lead: TestUser;
  let dev: TestUser;
  let outsider: TestUser;
  // Not in the workspace.
  let stranger: TestUser;
  let workspaceId: string;
  let projectId: string;

  /** A new user with a live session. */
  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `projects-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id, name: users.name, email: users.email });
    userIds.push(user.id);
    const issued = await app.get(SessionService).create(user.id);
    // `name=value` for the Cookie header, from the Set-Cookie value.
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
    const workspace = await signedIn(owner)
      .post('/api/workspaces')
      .send({ name: 'Dev team' })
      .expect(201);
    workspaceId = workspace.body.id;
    workspaceIds.push(workspaceId);
    // Joining by invitation: test/invitations.e2e-spec.ts.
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
    const project = await signedIn(owner)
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
    // Projects and members go with their workspace, sessions with their user.
    if (workspaceIds.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
    }
    await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
  });

  /** Requests with the session cookie of `user` (the Owner by default). */
  function signedIn(user: TestUser = owner) {
    return request.agent(app.getHttpServer()).set('Cookie', user.cookie);
  }

  function projectsPath() {
    return `/api/workspaces/${workspaceId}/projects`;
  }

  function projectPath(id = projectId) {
    return `${projectsPath()}/${id}`;
  }

  function membersPath(id = projectId) {
    return `${projectPath(id)}/members`;
  }

  function memberPath(user: { id: string }) {
    return `${membersPath()}/${user.id}`;
  }

  /** Project roles in the database by user id, without the API. */
  async function projectRoles(id = projectId) {
    const rows = await db
      .select({ userId: projectMembers.userId, role: projectMembers.role })
      .from(projectMembers)
      .where(eq(projectMembers.projectId, id));
    return Object.fromEntries(rows.map((row) => [row.userId, row.role]));
  }

  /** A second project, of the Admin: only they are in it. */
  async function adminsProject(): Promise<string> {
    const response = await signedIn(admin)
      .post(projectsPath())
      .send({ key: 'INT', name: 'Internal' })
      .expect(201);
    return response.body.id;
  }

  // Only GET routes: a mutating request without a session and without an
  // Origin header is refused by the CSRF check first (403), see the test at
  // the bottom. The OpenAPI test checks that every route documents 401.
  it.each([
    ['get', PROJECTS],
    ['get', PROJECT],
    ['get', `${PROJECT}/members`],
  ] as const)('%s %s answers 401 without a session', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  describe('GET /api/workspaces/:id/projects', () => {
    it('answers 400 when the workspace id is not a UUID', async () => {
      await signedIn().get('/api/workspaces/dev-team/projects').expect(400);
    });

    it('shows the Owner every project, role null where not in it', async () => {
      const internal = await adminsProject();

      const response = await signedIn(owner).get(projectsPath()).expect(200);

      expect(response.body).toEqual([
        {
          id: projectId,
          key: 'SITE',
          name: 'Site',
          description: 'The public site',
          role: 'project_admin',
        },
        {
          id: internal,
          key: 'INT',
          name: 'Internal',
          description: '',
          role: null,
        },
      ]);
    });

    it('shows the Admin every project too', async () => {
      const internal = await adminsProject();

      const response = await signedIn(admin).get(projectsPath()).expect(200);

      expect(
        response.body.map((p: { id: string; role: string | null }) => [
          p.id,
          p.role,
        ]),
      ).toEqual([
        [projectId, null],
        [internal, 'project_admin'],
      ]);
    });

    it('shows a Member only the projects they are in', async () => {
      await adminsProject();

      const mine = await signedIn(dev).get(projectsPath()).expect(200);
      const none = await signedIn(outsider).get(projectsPath()).expect(200);

      expect(mine.body).toEqual([
        expect.objectContaining({ id: projectId, role: 'developer' }),
      ]);
      expect(none.body).toEqual([]);
    });

    // One answer for "no such workspace" and "not a member" (docs/permissions.md).
    it('answers the same 404 to a stranger and for a missing workspace', async () => {
      const foreign = await signedIn(stranger).get(projectsPath()).expect(404);
      const missing = await signedIn().get(PROJECTS).expect(404);

      expect(foreign.body).toEqual(missing.body);
    });
  });

  describe('POST /api/workspaces/:id/projects', () => {
    it('answers 400 without a key', async () => {
      const response = await signedIn()
        .post(projectsPath())
        .send({ name: 'Backend' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'key', code: 'invalid_type' }],
      });
    });

    it('answers 400 for an invalid key format', async () => {
      for (const key of [
        '',
        'A',
        '1ABC',
        'ABC-1',
        'ABCDEFGHIJK',
        'AB\u0000C',
        'АБВ',
      ]) {
        const response = await signedIn()
          .post(projectsPath())
          .send({ key, name: 'Backend' })
          .expect(400);

        expect(response.body).toMatchObject({
          errorCode: 'validation_failed',
          errors: [{ path: 'key' }],
        });
      }
    });

    it('answers 409 project_key_taken for a key repeated in any case', async () => {
      for (const key of ['SITE', ' site ']) {
        const response = await signedIn()
          .post(projectsPath())
          .send({ key, name: 'Another site' })
          .expect(409);

        expect(response.body).toMatchObject({
          errorCode: 'project_key_taken',
        });
      }
    });

    it('allows the same key in another workspace', async () => {
      const other = await signedIn(owner)
        .post('/api/workspaces')
        .send({ name: 'Other team' })
        .expect(201);
      workspaceIds.push(other.body.id);

      const response = await signedIn(owner)
        .post(`/api/workspaces/${other.body.id}/projects`)
        .send({ key: ' site ', name: 'Other site' })
        .expect(201);

      expect(response.body.key).toBe('SITE');
    });

    it('answers 400 without a name', async () => {
      const response = await signedIn()
        .post(PROJECTS)
        .send({ key: 'BACKEND' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'name', code: 'invalid_type' }],
      });
    });

    it('answers 400 for a name with a NUL character, not 500', async () => {
      const response = await signedIn()
        .post(PROJECTS)
        .send({ key: 'BACKEND', name: 'Back\u0000end' })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'name' });
    });

    it('answers 400 when a user is listed in members twice', async () => {
      const response = await signedIn()
        .post(PROJECTS)
        .send({
          key: 'BACKEND',
          name: 'Backend',
          members: [
            { userId: USER_ID, role: 'developer' },
            { userId: USER_ID, role: 'project_admin' },
          ],
        })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({
        path: 'members',
        code: 'custom',
      });
    });

    it('answers 400 for an unknown project role', async () => {
      const response = await signedIn()
        .post(PROJECTS)
        .send({
          key: 'BACKEND',
          name: 'Backend',
          members: [{ userId: USER_ID, role: 'admin' }],
        })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({
        path: 'members.0.role',
        code: 'invalid_value',
      });
    });

    it('creates the project with the creator as Project Admin and the members', async () => {
      const response = await signedIn(admin)
        .post(projectsPath())
        .send({
          key: '  web1 ',
          name: '  Backend  ',
          members: [{ userId: dev.id, role: 'developer' }],
        })
        .expect(201);

      expect(response.body).toEqual({
        id: expect.any(String),
        key: 'WEB1',
        name: 'Backend',
        description: '',
        role: 'project_admin',
      });
      expect(await projectRoles(response.body.id)).toEqual({
        [admin.id]: 'project_admin',
        [dev.id]: 'developer',
      });
    });

    it('answers 403 to a Member', async () => {
      await signedIn(dev)
        .post(projectsPath())
        .send({ key: 'BACKEND', name: 'Backend' })
        .expect(403);
    });

    it('answers 404 and creates nothing when a member is not in the workspace', async () => {
      await signedIn()
        .post(projectsPath())
        .send({
          key: 'BACKEND',
          name: 'Backend',
          members: [
            { userId: dev.id, role: 'developer' },
            { userId: stranger.id, role: 'developer' },
          ],
        })
        .expect(404);

      const rows = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.workspaceId, workspaceId));
      expect(rows).toEqual([{ id: projectId }]);
    });

    it('answers 400 without errorCode when the creator is in members', async () => {
      const response = await signedIn()
        .post(projectsPath())
        .send({
          key: 'BACKEND',
          name: 'Backend',
          members: [{ userId: owner.id, role: 'developer' }],
        })
        .expect(400);

      expect(response.body.errorCode).toBeUndefined();
    });

    it('answers 404 to a stranger', async () => {
      await signedIn(stranger)
        .post(projectsPath())
        .send({ key: 'BACKEND', name: 'Backend' })
        .expect(404);
    });
  });

  describe('GET /api/workspaces/:id/projects/:projectId', () => {
    it('answers 400 when the project id is not a UUID', async () => {
      await signedIn().get(`${PROJECTS}/backend`).expect(400);
    });

    it('shows the card to an Admin who has not joined, role null', async () => {
      const response = await signedIn(admin).get(projectPath()).expect(200);

      expect(response.body).toEqual({
        id: projectId,
        key: 'SITE',
        name: 'Site',
        description: 'The public site',
        role: null,
      });
    });

    it('shows a Developer their role', async () => {
      const response = await signedIn(dev).get(projectPath()).expect(200);

      expect(response.body.role).toBe('developer');
    });

    // One answer for "no such project" and "may not see it".
    it.each([
      ['a Member who is not in it', () => outsider],
      ['a stranger', () => stranger],
    ])('answers %s the same 404 as for a missing project', async (_, who) => {
      const hidden = await signedIn(who()).get(projectPath()).expect(404);
      const missing = await signedIn().get(projectPath(PROJECT_ID)).expect(404);

      expect(hidden.body).toEqual(missing.body);
    });

    // The Owner of both workspaces sends a project id of the first one under
    // the second one's URL: every route answers 404 and changes nothing.
    // Paths and bodies are functions: the users exist only in beforeEach.
    it.each([
      ['GET', 'get', () => '', undefined],
      ['PATCH', 'patch', () => '', () => ({ name: 'Hijacked' })],
      ['DELETE', 'delete', () => '', undefined],
      ['GET …/members', 'get', () => '/members', undefined],
      [
        'POST …/members',
        'post',
        () => '/members',
        () => ({ userId: owner.id, role: 'project_admin' }),
      ],
      [
        'PATCH …/members/:userId',
        'patch',
        () => `/members/${dev.id}`,
        () => ({ role: 'project_admin' }),
      ],
      [
        'DELETE …/members/:userId',
        'delete',
        () => `/members/${dev.id}`,
        undefined,
      ],
    ] as const)(
      '%s answers 404 for a project of another workspace',
      async (_, method, suffix, body) => {
        const other = await signedIn(owner)
          .post('/api/workspaces')
          .send({ name: 'Other team' })
          .expect(201);
        workspaceIds.push(other.body.id);
        const rolesBefore = await projectRoles();
        const path = `/api/workspaces/${other.body.id}/projects/${projectId}${suffix()}`;

        await signedIn(owner)[method](path).send(body?.()).expect(404);

        const card = await signedIn(owner).get(projectPath()).expect(200);
        expect(card.body.name).toBe('Site');
        expect(await projectRoles()).toEqual(rolesBefore);
      },
    );
  });

  describe('PATCH /api/workspaces/:id/projects/:projectId', () => {
    it('answers 400 for an empty body', async () => {
      const response = await signedIn().patch(PROJECT).send({}).expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: '', code: 'custom' }],
      });
    });

    it('lets a Project Admin who is a workspace Member rename it', async () => {
      const response = await signedIn(lead)
        .patch(projectPath())
        .send({ name: 'Website' })
        .expect(200);

      expect(response.body).toEqual({
        id: projectId,
        key: 'SITE',
        name: 'Website',
        description: 'The public site',
        role: 'project_admin',
      });

      // Read it back: the PATCH response proves nothing about what was stored.
      const card = await signedIn(lead).get(projectPath()).expect(200);
      expect(card.body).toMatchObject({
        name: 'Website',
        description: 'The public site',
      });
    });

    it('changes the key before the first task', async () => {
      const response = await signedIn(lead)
        .patch(projectPath())
        .send({ key: '  newsite ' })
        .expect(200);

      expect(response.body).toEqual({
        id: projectId,
        key: 'NEWSITE',
        name: 'Site',
        description: 'The public site',
        role: 'project_admin',
      });
      const card = await signedIn(lead).get(projectPath()).expect(200);
      expect(card.body.key).toBe('NEWSITE');
    });

    it('treats the same normalized key as a no-op', async () => {
      const response = await signedIn(lead)
        .patch(projectPath())
        .send({ key: ' site ' })
        .expect(200);

      expect(response.body).toMatchObject({
        id: projectId,
        key: 'SITE',
        name: 'Site',
      });
    });

    it('answers 400 for an invalid key format', async () => {
      await signedIn(lead)
        .patch(projectPath())
        .send({ key: '1SITE' })
        .expect(400);
    });

    it('answers 409 project_key_taken when another project already has the key', async () => {
      await signedIn(owner)
        .post(projectsPath())
        .send({ key: 'BLOG', name: 'Blog' })
        .expect(201);

      const response = await signedIn(lead)
        .patch(projectPath())
        .send({ key: ' blog ' })
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: 'project_key_taken' });
    });

    it('clears the description with an empty string', async () => {
      const response = await signedIn(lead)
        .patch(projectPath())
        .send({ description: '' })
        .expect(200);

      expect(response.body).toMatchObject({ name: 'Site', description: '' });

      // Read it back: the PATCH response proves nothing about what was stored.
      const card = await signedIn(lead).get(projectPath()).expect(200);
      expect(card.body).toMatchObject({ name: 'Site', description: '' });
    });

    it.each([
      ['a Developer', () => dev],
      ['an Admin who has not joined', () => admin],
    ])('answers 403 to %s', async (_, who) => {
      await signedIn(who())
        .patch(projectPath())
        .send({ name: 'Website' })
        .expect(403);
    });

    it('answers 404 to a Member who is not in it', async () => {
      await signedIn(outsider)
        .patch(projectPath())
        .send({ name: 'Website' })
        .expect(404);
    });
  });

  describe('DELETE /api/workspaces/:id/projects/:projectId', () => {
    it('answers 400 when the project id is not a UUID', async () => {
      await signedIn().delete(`${PROJECTS}/backend`).expect(400);
    });

    it('lets an Admin who has not joined delete it with its members', async () => {
      await signedIn(admin).delete(projectPath()).expect(204);

      await signedIn().get(projectPath()).expect(404);
      expect(await projectRoles()).toEqual({});
    });

    it('answers 403 to a Project Admin who is a workspace Member', async () => {
      await signedIn(lead).delete(projectPath()).expect(403);
    });

    it('answers 404 to a Member who is not in it', async () => {
      await signedIn(outsider).delete(projectPath()).expect(404);
    });
  });

  describe('GET …/projects/:projectId/members', () => {
    it('shows every member with their role, oldest first', async () => {
      // The fixture adds all three in one transaction, at one time. Give the
      // second id the earliest join date, then the third, then the first: an
      // order that is neither id ascending nor descending, so a query that
      // sorts by userId instead of createdAt fails.
      const byId = [dev, owner, lead].sort((a, b) => a.id.localeCompare(b.id));
      const oldestFirst = [byId[1], byId[2], byId[0]];
      for (const [index, user] of oldestFirst.entries()) {
        await db
          .update(projectMembers)
          .set({ createdAt: new Date(Date.UTC(2026, 0, 1 + index)) })
          .where(
            and(
              eq(projectMembers.projectId, projectId),
              eq(projectMembers.userId, user.id),
            ),
          );
      }

      const response = await signedIn(dev).get(membersPath()).expect(200);

      expect(
        response.body.map((m: { userId: string; role: string }) => [
          m.userId,
          m.role,
        ]),
      ).toEqual(
        oldestFirst.map((user) => [
          user.id,
          user.id === dev.id ? 'developer' : 'project_admin',
        ]),
      );
      expect(response.body[0]).toEqual({
        userId: expect.any(String),
        name: expect.any(String),
        email: expect.any(String),
        role: expect.any(String),
        joinedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      });
    });

    it('answers 403 to an Admin who has not joined', async () => {
      await signedIn(admin).get(membersPath()).expect(403);
    });

    it('answers 404 to a Member who is not in the project', async () => {
      await signedIn(outsider).get(membersPath()).expect(404);
    });
  });

  describe('POST …/projects/:projectId/members', () => {
    it('answers 400 without a role', async () => {
      const response = await signedIn()
        .post(`${PROJECT}/members`)
        .send({ userId: USER_ID })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'role' });
    });

    it.each([
      ['get', `${PROJECTS}/backend/members`],
      ['post', `${PROJECTS}/backend/members`],
      ['patch', `${PROJECTS}/backend/members/${USER_ID}`],
      ['delete', `${PROJECTS}/backend/members/${USER_ID}`],
    ] as const)(
      '%s %s answers 400: the project id is not a UUID',
      async (method, path) => {
        await signedIn()
          [method](path)
          .send(
            method === 'get'
              ? undefined
              : { userId: USER_ID, role: 'developer' },
          )
          .expect(400);
      },
    );

    it('lets a Project Admin add a workspace member', async () => {
      const response = await signedIn(lead)
        .post(membersPath())
        .send({ userId: outsider.id, role: 'developer' })
        .expect(201);

      expect(response.body).toEqual({
        userId: outsider.id,
        name: outsider.name,
        email: outsider.email,
        role: 'developer',
        joinedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      });
    });

    it('lets an Admin who has not joined add themselves', async () => {
      await signedIn(admin)
        .post(membersPath())
        .send({ userId: admin.id, role: 'project_admin' })
        .expect(201);

      expect((await projectRoles())[admin.id]).toBe('project_admin');
    });

    it.each([
      ['an Admin adding someone else', () => admin],
      ['a Developer', () => dev],
    ])('answers 403 to %s', async (_, who) => {
      await signedIn(who())
        .post(membersPath())
        .send({ userId: outsider.id, role: 'developer' })
        .expect(403);
    });

    it('answers 404 when the user is not in the workspace', async () => {
      await signedIn(lead)
        .post(membersPath())
        .send({ userId: stranger.id, role: 'developer' })
        .expect(404);
    });

    it('answers 409 already_project_member', async () => {
      const response = await signedIn(lead)
        .post(membersPath())
        .send({ userId: dev.id, role: 'project_admin' })
        .expect(409);

      expect(response.body.errorCode).toBe('already_project_member');
      expect((await projectRoles())[dev.id]).toBe('developer');
    });

    it('answers 404 to a Member who is not in the project, also for themselves', async () => {
      await signedIn(outsider)
        .post(membersPath())
        .send({ userId: outsider.id, role: 'developer' })
        .expect(404);
    });
  });

  describe('PATCH …/projects/:projectId/members/:userId', () => {
    it('answers 400 when the user id is not a UUID', async () => {
      await signedIn()
        .patch(`${PROJECT}/members/ann`)
        .send({ role: 'developer' })
        .expect(400);
    });

    it('lets a Project Admin change a role', async () => {
      const response = await signedIn(lead)
        .patch(memberPath(dev))
        .send({ role: 'project_admin' })
        .expect(200);

      expect(response.body).toMatchObject({
        userId: dev.id,
        role: 'project_admin',
      });
    });

    it('lets a workspace Admin in the project change their own role', async () => {
      await signedIn(lead)
        .post(membersPath())
        .send({ userId: admin.id, role: 'developer' })
        .expect(201);

      await signedIn(admin)
        .patch(memberPath(admin))
        .send({ role: 'project_admin' })
        .expect(200);

      expect((await projectRoles())[admin.id]).toBe('project_admin');
    });

    it('answers 403 to a Developer, also for their own role', async () => {
      await signedIn(dev)
        .patch(memberPath(dev))
        .send({ role: 'project_admin' })
        .expect(403);
    });

    it('answers 404 when the user is not in the project', async () => {
      await signedIn(lead)
        .patch(memberPath(outsider))
        .send({ role: 'developer' })
        .expect(404);
    });
  });

  describe('DELETE …/projects/:projectId/members/:userId', () => {
    it('answers 400 when the user id is not a UUID', async () => {
      await signedIn().delete(`${PROJECT}/members/ann`).expect(400);
    });

    it('removes the member from the project, not from the workspace', async () => {
      await signedIn(lead).delete(memberPath(dev)).expect(204);

      await signedIn(dev).get(projectPath()).expect(404);
      await signedIn(dev)
        .get(`/api/workspaces/${workspaceId}/members`)
        .expect(200);
    });

    it('lets a Project Admin remove themselves', async () => {
      await signedIn(lead).delete(memberPath(lead)).expect(204);

      expect(await projectRoles()).toEqual({
        [owner.id]: 'project_admin',
        [dev.id]: 'developer',
      });
    });

    it('answers 403 to a Developer', async () => {
      await signedIn(dev).delete(memberPath(lead)).expect(403);
    });

    it('answers 404 when the user is not in the project', async () => {
      await signedIn(lead).delete(memberPath(outsider)).expect(404);
    });
  });

  // project_members points at workspace_members (projects.table.ts).
  describe('leaving the workspace', () => {
    it('removes a removed member from its projects', async () => {
      await signedIn(owner)
        .delete(`/api/workspaces/${workspaceId}/members/${dev.id}`)
        .expect(204);

      expect(await projectRoles()).toEqual({
        [owner.id]: 'project_admin',
        [lead.id]: 'project_admin',
      });
    });

    it('removes a member who leaves from its projects', async () => {
      await signedIn(lead)
        .post(`/api/workspaces/${workspaceId}/leave`)
        .expect(204);

      expect(await projectRoles()).toEqual({
        [owner.id]: 'project_admin',
        [dev.id]: 'developer',
      });
    });

    it('deletes the projects with the workspace', async () => {
      await signedIn(owner)
        .delete(`/api/workspaces/${workspaceId}`)
        .expect(204);

      const rows = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, projectId));
      expect(rows).toEqual([]);
    });
  });

  // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
  it.each([
    ['post', PROJECTS],
    ['patch', PROJECT],
    ['delete', PROJECT],
    ['post', `${PROJECT}/members`],
    ['patch', `${PROJECT}/members/${USER_ID}`],
    ['delete', `${PROJECT}/members/${USER_ID}`],
  ] as const)('%s %s rejects a foreign origin', async (method, path) => {
    await signedIn()
      [method](path)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
  });

  it('describes the endpoints in OpenAPI with named schemas', async () => {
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

    const projectsOps = doc.paths['/api/workspaces/{id}/projects'];
    expect(json(projectsOps.get.responses['200'])).toEqual(arrayOf('Project'));
    expect(json(projectsOps.post.requestBody)).toEqual(
      ref('CreateProjectRequest'),
    );
    expect(json(projectsOps.post.responses['201'])).toEqual(ref('Project'));

    const project = doc.paths['/api/workspaces/{id}/projects/{projectId}'];
    expect(json(project.get.responses['200'])).toEqual(ref('Project'));
    expect(json(project.patch.requestBody)).toEqual(
      ref('UpdateProjectRequest'),
    );
    expect(json(project.patch.responses['200'])).toEqual(ref('Project'));
    expect(project.delete.responses['204']).toBeDefined();

    const members =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/members'];
    expect(json(members.get.responses['200'])).toEqual(
      arrayOf('ProjectMember'),
    );
    expect(json(members.post.requestBody)).toEqual(
      ref('AddProjectMemberRequest'),
    );
    expect(json(members.post.responses['201'])).toEqual(ref('ProjectMember'));
    expect(members.post.responses['409']).toBeDefined();

    const member =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/members/{userId}'];
    expect(json(member.patch.requestBody)).toEqual(
      ref('UpdateProjectMemberRoleRequest'),
    );
    expect(json(member.patch.responses['200'])).toEqual(ref('ProjectMember'));
    expect(member.delete.responses['204']).toBeDefined();

    for (const operation of [
      projectsOps.get,
      projectsOps.post,
      project.get,
      project.patch,
      project.delete,
      members.get,
      members.post,
      member.patch,
      member.delete,
    ]) {
      expect(json(operation.responses['400'])).toEqual(
        ref('BadRequestResponse'),
      );
      expect(json(operation.responses['401'])).toEqual(ref('ErrorResponse'));
      expect(operation.responses['404']).toBeDefined();
    }
    // Every mutating route may answer 403, at least for a foreign origin.
    for (const operation of [
      projectsOps.post,
      project.patch,
      project.delete,
      members.post,
      member.patch,
      member.delete,
    ]) {
      expect(json(operation.responses['403'])).toEqual(ref('ErrorResponse'));
    }
    expect(doc.components.schemas.ProjectRole.enum).toEqual([
      'project_admin',
      'developer',
    ]);
    expect(doc.components.schemas.ErrorCode.enum).toContain(
      'already_project_member',
    );
  });
});
