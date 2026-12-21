import { randomUUID } from 'node:crypto';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import { sessions } from './../src/auth/sessions.table.js';
import type { Database } from './../src/database/database.js';
import { isUniqueViolation } from './../src/database/constraint-violation.js';
import { users } from './../src/users/users.table.js';
import type {
  Workspace,
  WorkspaceRole,
} from './../src/workspaces/workspaces.schema.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';

// KAN-73 contract, KAN-75 implementation. Every route needs a session (KAN-58),
// so the tests sign in as fresh users: needs PostgreSQL with migrations
// applied, like test/auth-session.e2e-spec.ts.

/** An id no workspace has: for validation tests and "no such workspace". */
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';

interface TestUser {
  id: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

describe('Workspaces (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  // Every user and workspace a test creates, deleted in afterAll.
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  // The main test user: the Owner of the workspaces in the role tests.
  let owner: TestUser;
  let userId: string;
  // Added to every workspace of workspaceWithTeam() with their role.
  let admin: TestUser;
  let member: TestUser;
  // Not in any workspace of the Owner.
  let stranger: TestUser;

  /** A new user with a live session. */
  async function createUser(): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `workspaces-${randomUUID()}@example.test`,
        name: 'Workspaces Test',
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await app.get(SessionService).create(user.id);
    // `name=value` for the Cookie header, from the Set-Cookie value.
    return { id: user.id, cookie: issued.cookie.split(';')[0] };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());

    owner = await createUser();
    userId = owner.id;
    admin = await createUser();
    member = await createUser();
    stranger = await createUser();
  });

  afterAll(async () => {
    // Members go with their workspace, sessions with their user (CASCADE).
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

  /** Creates a workspace through the API, as `user`. */
  async function createWorkspace(
    user: TestUser = owner,
    name = 'Dev team',
  ): Promise<Workspace> {
    const response = await signedIn(user)
      .post('/api/workspaces')
      .send({ name })
      .expect(201);
    workspaceIds.push(response.body.id);
    return response.body;
  }

  /**
   * Adds `user` to a workspace with `role` straight in the database: the
   * invitation endpoints are KAN-79.
   */
  async function addMember(
    workspaceId: string,
    user: TestUser,
    role: WorkspaceRole,
  ) {
    await db
      .insert(workspaceMembers)
      .values({ workspaceId, userId: user.id, role });
  }

  /** A new workspace of the Owner, with the Admin and the Member in it. */
  async function workspaceWithTeam(): Promise<Workspace> {
    const workspace = await createWorkspace();
    await addMember(workspace.id, admin, 'admin');
    await addMember(workspace.id, member, 'member');
    return workspace;
  }

  function userWith(role: WorkspaceRole): TestUser {
    return { owner, admin, member }[role];
  }

  // The contract promises one code for "no live session", whatever the reason
  // (src/workspaces/api-descriptions.ts, like GET /api/auth/me).
  describe('without a live session', () => {
    const DAY = 24 * 60 * 60 * 1000;

    /** A new session of the test user; `change` ages or ends it. */
    async function endedSession(
      change: (sessionId: string) => Promise<unknown>,
    ) {
      const issued = await app.get(SessionService).create(userId);
      await change(issued.session.id);
      return issued.cookie.split(';')[0];
    }

    async function expectMissingCredentials(sessionCookie?: string) {
      const pending = request(app.getHttpServer()).get('/api/workspaces');
      if (sessionCookie) {
        pending.set('Cookie', sessionCookie);
      }
      const response = await pending.expect(401);

      expect(response.body).toMatchObject({
        errorCode: 'missing_credentials',
      });
    }

    it('answers 401 missing_credentials without a cookie', async () => {
      await expectMissingCredentials();
    });

    it('answers 401 missing_credentials for an unknown cookie', async () => {
      await expectMissingCredentials(`sid=${randomUUID()}`);
    });

    it('answers 401 missing_credentials for an expired session', async () => {
      const expired = await endedSession((id) =>
        db
          .update(sessions)
          .set({ expiresAt: new Date(Date.now() - 1000) })
          .where(eq(sessions.id, id)),
      );

      await expectMissingCredentials(expired);
    });

    it('answers 401 missing_credentials for a session idle for 7 days', async () => {
      const idle = await endedSession((id) =>
        db
          .update(sessions)
          .set({ lastActiveAt: new Date(Date.now() - 7.01 * DAY) })
          .where(eq(sessions.id, id)),
      );

      await expectMissingCredentials(idle);
    });

    it('answers 401 missing_credentials for a revoked session', async () => {
      const revoked = await endedSession((id) =>
        app.get(SessionService).revoke(id, { userId }),
      );

      await expectMissingCredentials(revoked);
    });
  });

  describe('POST /api/workspaces', () => {
    it('answers 400 for a blank name', async () => {
      const response = await signedIn()
        .post('/api/workspaces')
        .send({ name: '   ' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [
          { path: 'name', code: 'too_small', message: expect.any(String) },
        ],
      });
    });

    // PostgreSQL refuses U+0000 in `text`: without the check it is a 500.
    it('answers 400, not 500, for a name with a NUL character', async () => {
      const response = await signedIn()
        .post('/api/workspaces')
        .send({ name: 'Dev\u0000team' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'name', code: 'custom' }],
      });
    });

    it('answers 400 when the body is missing', async () => {
      const response = await signedIn().post('/api/workspaces').expect(400);

      expect(response.body.errors.length).toBeGreaterThan(0);
    });

    it('creates a workspace with the caller as its only Owner', async () => {
      const workspace = await createWorkspace(owner, '  Dev team  ');

      expect(workspace).toEqual({
        id: expect.any(String),
        name: 'Dev team',
        role: 'owner',
      });
      const members = await db
        .select({
          userId: workspaceMembers.userId,
          role: workspaceMembers.role,
        })
        .from(workspaceMembers)
        .where(eq(workspaceMembers.workspaceId, workspace.id));
      expect(members).toEqual([{ userId: owner.id, role: 'owner' }]);
    });

    // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
    it('rejects a foreign origin before validation', async () => {
      await signedIn()
        .post('/api/workspaces')
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .send({})
        .expect(403);
    });
  });

  describe('GET /api/workspaces', () => {
    it("lists the user's workspaces with their role, oldest first", async () => {
      const alice = await createUser();
      const bob = await createUser();
      const first = await createWorkspace(alice, 'First');
      const second = await createWorkspace(alice, 'Second');
      const bobs = await createWorkspace(bob, "Bob's");
      await addMember(bobs.id, alice, 'member');
      await createWorkspace(bob, 'Not for Alice');

      const { body } = await signedIn(alice).get('/api/workspaces').expect(200);

      expect(body).toEqual([first, second, { ...bobs, role: 'member' }]);
    });

    it('answers an empty list to a user with no workspaces', async () => {
      const newcomer = await createUser();

      const { body } = await signedIn(newcomer)
        .get('/api/workspaces')
        .expect(200);

      expect(body).toEqual([]);
    });
  });

  describe('GET /api/workspaces/:id', () => {
    it('answers 400 when the id is not a UUID', async () => {
      const response = await signedIn()
        .get('/api/workspaces/dev-team')
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ code: 'invalid_format' }],
      });
    });

    it("answers the workspace with the caller's role", async () => {
      const { id } = await workspaceWithTeam();

      const { body } = await signedIn(member)
        .get(`/api/workspaces/${id}`)
        .expect(200);

      expect(body).toEqual({ id, name: 'Dev team', role: 'member' });
    });

    // docs/permissions.md: a stranger can't tell "exists" from "doesn't".
    it('answers a non-member the same 404 as for no such workspace', async () => {
      const { id } = await workspaceWithTeam();

      const notMember = await signedIn(stranger)
        .get(`/api/workspaces/${id}`)
        .expect(404);
      const missing = await signedIn(stranger)
        .get(`/api/workspaces/${WORKSPACE_ID}`)
        .expect(404);

      expect(notMember.body).toEqual(missing.body);
    });
  });

  describe('PATCH /api/workspaces/:id', () => {
    it('answers 400 for a blank name', async () => {
      const response = await signedIn()
        .patch(`/api/workspaces/${WORKSPACE_ID}`)
        .send({ name: '' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'name', code: 'too_small' }],
      });
    });

    it('answers 400, not 500, for a name with a NUL character', async () => {
      // A real workspace: for a missing one the request would stop at 404
      // before it writes the name.
      const { id } = await createWorkspace();

      const response = await signedIn()
        .patch(`/api/workspaces/${id}`)
        .send({ name: 'Ops\u0000' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'name', code: 'custom' }],
      });
    });

    it('answers 400 when the id is not a UUID', async () => {
      await signedIn()
        .patch('/api/workspaces/dev-team')
        .send({ name: 'Ops' })
        .expect(400);
    });

    it.each(['owner', 'admin'] as const)(
      'lets the %s rename the workspace',
      async (role) => {
        const { id } = await workspaceWithTeam();

        const { body } = await signedIn(userWith(role))
          .patch(`/api/workspaces/${id}`)
          .send({ name: '  Ops  ' })
          .expect(200);

        expect(body).toEqual({ id, name: 'Ops', role });
        const seen = await signedIn(member)
          .get(`/api/workspaces/${id}`)
          .expect(200);
        expect(seen.body.name).toBe('Ops');
      },
    );

    it('answers 403 to a Member and keeps the name', async () => {
      const { id } = await workspaceWithTeam();

      await signedIn(member)
        .patch(`/api/workspaces/${id}`)
        .send({ name: 'Ops' })
        .expect(403);

      const { body } = await signedIn().get(`/api/workspaces/${id}`);
      expect(body.name).toBe('Dev team');
    });

    it('answers 404 to a non-member', async () => {
      const { id } = await workspaceWithTeam();

      await signedIn(stranger)
        .patch(`/api/workspaces/${id}`)
        .send({ name: 'Ops' })
        .expect(404);
    });

    it('rejects a foreign origin', async () => {
      await signedIn()
        .patch(`/api/workspaces/${WORKSPACE_ID}`)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .send({ name: 'Ops' })
        .expect(403);
    });
  });

  describe('DELETE /api/workspaces/:id', () => {
    it('answers 400 when the id is not a UUID', async () => {
      await signedIn().delete('/api/workspaces/dev-team').expect(400);
    });

    it('lets the Owner delete the workspace with its members', async () => {
      const { id } = await workspaceWithTeam();

      await signedIn().delete(`/api/workspaces/${id}`).expect(204);

      await signedIn(member).get(`/api/workspaces/${id}`).expect(404);
      const left = await db
        .select()
        .from(workspaceMembers)
        .where(eq(workspaceMembers.workspaceId, id));
      expect(left).toEqual([]);
      // A repeated request (a double click) finds nothing to delete.
      await signedIn().delete(`/api/workspaces/${id}`).expect(404);
    });

    it.each(['admin', 'member'] as const)(
      'answers 403 to the %s and keeps the workspace',
      async (role) => {
        const { id } = await workspaceWithTeam();

        await signedIn(userWith(role))
          .delete(`/api/workspaces/${id}`)
          .expect(403);

        await signedIn().get(`/api/workspaces/${id}`).expect(200);
      },
    );

    // Both requests lock the workspace row before the membership, so they
    // wait for each other instead of deadlocking (lockMembership in
    // src/workspaces/workspaces.service.ts). A deadlock would be a 500.
    it('survives an Admin renaming while the Owner deletes', async () => {
      for (let i = 0; i < 10; i++) {
        const { id } = await workspaceWithTeam();

        const [deleted, renamed] = await Promise.all([
          signedIn().delete(`/api/workspaces/${id}`),
          signedIn(admin)
            .patch(`/api/workspaces/${id}`)
            .send({ name: 'Renamed' }),
        ]);

        expect(deleted.status).toBe(204);
        expect([200, 404]).toContain(renamed.status);
      }
    });

    it('answers 404 to a non-member', async () => {
      const { id } = await workspaceWithTeam();

      await signedIn(stranger).delete(`/api/workspaces/${id}`).expect(404);
      await signedIn().get(`/api/workspaces/${id}`).expect(200);
    });

    it('rejects a foreign origin', async () => {
      await signedIn()
        .delete(`/api/workspaces/${WORKSPACE_ID}`)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(403);
    });
  });

  // Rules the database itself keeps (src/workspaces/workspaces.table.ts).
  describe('database rules', () => {
    it('refuses a second Owner in one workspace', async () => {
      const { id } = await workspaceWithTeam();

      const error = await addMember(id, stranger, 'owner').catch(
        (err: unknown) => err,
      );

      expect(isUniqueViolation(error, 'workspace_members_one_owner')).toBe(
        true,
      );
    });
  });

  describe('OpenAPI', () => {
    it('describes the endpoints with named schemas', async () => {
      const { body: doc } = await request(app.getHttpServer())
        .get('/api/docs-json')
        .expect(200);

      const json = (response: { content: Record<string, unknown> }) =>
        response.content['application/json'];

      const create = doc.paths['/api/workspaces'].post;
      expect(json(create.requestBody)).toEqual({
        schema: { $ref: '#/components/schemas/CreateWorkspaceRequest' },
      });
      expect(json(create.responses['201'])).toEqual({
        schema: { $ref: '#/components/schemas/Workspace' },
      });
      expect(create.responses['403']).toBeDefined();

      expect(json(doc.paths['/api/workspaces'].get.responses['200'])).toEqual({
        schema: {
          type: 'array',
          items: { $ref: '#/components/schemas/Workspace' },
        },
      });

      const findOne = doc.paths['/api/workspaces/{id}'].get;
      expect(findOne.parameters[0]).toMatchObject({
        name: 'id',
        in: 'path',
        schema: { format: 'uuid' },
      });
      expect(findOne.responses['404']).toBeDefined();

      const update = doc.paths['/api/workspaces/{id}'].patch;
      expect(json(update.requestBody)).toEqual({
        schema: { $ref: '#/components/schemas/UpdateWorkspaceRequest' },
      });
      expect(json(update.responses['200'])).toEqual({
        schema: { $ref: '#/components/schemas/Workspace' },
      });

      const remove = doc.paths['/api/workspaces/{id}'].delete;
      expect(remove.responses['204']).toBeDefined();

      for (const operation of [update, remove]) {
        expect(operation.responses['403']).toBeDefined();
        expect(operation.responses['404']).toBeDefined();
      }

      for (const operation of [
        create,
        doc.paths['/api/workspaces'].get,
        findOne,
        update,
        remove,
      ]) {
        expect(json(operation.responses['401'])).toEqual({
          schema: { $ref: '#/components/schemas/ErrorResponse' },
        });
      }
      expect(doc.components.schemas.WorkspaceRole.enum).toEqual([
        'owner',
        'admin',
        'member',
      ]);
    });
  });
});
