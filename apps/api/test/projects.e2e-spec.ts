import { randomUUID } from 'node:crypto';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';

// KAN-71: the contract only, like the workspace contract tests (KAN-73, KAN-74).
// These tests check validation and the OpenAPI document; 501 becomes real
// answers in the implementation task. Every route needs a session (KAN-58),
// so the tests sign in as a fresh user: needs PostgreSQL with migrations applied.
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const PROJECT_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const USER_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const PROJECTS = `/api/workspaces/${WORKSPACE_ID}/projects`;
const PROJECT = `${PROJECTS}/${PROJECT_ID}`;

describe('Projects (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let userId: string;
  let cookie: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());

    const [user] = await db
      .insert(users)
      .values({
        email: `projects-${randomUUID()}@example.test`,
        name: 'Projects Test',
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userId = user.id;
    const issued = await app.get(SessionService).create(userId);
    // `name=value` for the Cookie header, from the Set-Cookie value.
    cookie = issued.cookie.split(';')[0];
  });

  afterAll(async () => {
    // Its sessions go with it (ON DELETE CASCADE).
    await db.delete(users).where(eq(users.id, userId));
    await app.close();
  });

  /** Requests with the test user's session cookie. */
  function signedIn() {
    return request.agent(app.getHttpServer()).set('Cookie', cookie);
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

    it('accepts a UUID (501 until implemented)', async () => {
      await signedIn().get(PROJECTS).expect(501);
    });
  });

  describe('POST /api/workspaces/:id/projects', () => {
    it('answers 400 without a name', async () => {
      const response = await signedIn().post(PROJECTS).send({}).expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'name', code: 'invalid_type' }],
      });
    });

    it('answers 400 for a name with a NUL character, not 500', async () => {
      const response = await signedIn()
        .post(PROJECTS)
        .send({ name: 'Back\u0000end' })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'name' });
    });

    it('answers 400 when a user is listed in members twice', async () => {
      const response = await signedIn()
        .post(PROJECTS)
        .send({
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
          name: 'Backend',
          members: [{ userId: USER_ID, role: 'admin' }],
        })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({
        path: 'members.0.role',
        code: 'invalid_value',
      });
    });

    it('accepts a valid request (501 until implemented)', async () => {
      await signedIn()
        .post(PROJECTS)
        .send({
          name: 'Backend',
          description: 'API and database',
          members: [{ userId: USER_ID, role: 'developer' }],
        })
        .expect(501);
    });
  });

  describe('GET /api/workspaces/:id/projects/:projectId', () => {
    it('answers 400 when the project id is not a UUID', async () => {
      await signedIn().get(`${PROJECTS}/backend`).expect(400);
    });

    it('accepts UUIDs (501 until implemented)', async () => {
      await signedIn().get(PROJECT).expect(501);
    });
  });

  describe('PATCH /api/workspaces/:id/projects/:projectId', () => {
    it('answers 400 for an empty body', async () => {
      const response = await signedIn().patch(PROJECT).send({}).expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: '', code: 'custom' }],
      });
    });

    it('accepts an empty description (501 until implemented)', async () => {
      await signedIn().patch(PROJECT).send({ description: '' }).expect(501);
    });
  });

  describe('DELETE /api/workspaces/:id/projects/:projectId', () => {
    it('answers 400 when the project id is not a UUID', async () => {
      await signedIn().delete(`${PROJECTS}/backend`).expect(400);
    });

    it('accepts UUIDs (501 until implemented)', async () => {
      await signedIn().delete(PROJECT).expect(501);
    });
  });

  describe('project members', () => {
    it('GET answers 501 until implemented', async () => {
      await signedIn().get(`${PROJECT}/members`).expect(501);
    });

    it('POST answers 400 without a role', async () => {
      const response = await signedIn()
        .post(`${PROJECT}/members`)
        .send({ userId: USER_ID })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'role' });
    });

    it('POST accepts a valid request (501 until implemented)', async () => {
      await signedIn()
        .post(`${PROJECT}/members`)
        .send({ userId: USER_ID, role: 'project_admin' })
        .expect(501);
    });

    it('PATCH answers 400 when the user id is not a UUID', async () => {
      await signedIn()
        .patch(`${PROJECT}/members/ann`)
        .send({ role: 'developer' })
        .expect(400);
    });

    it('PATCH accepts a valid request (501 until implemented)', async () => {
      await signedIn()
        .patch(`${PROJECT}/members/${USER_ID}`)
        .send({ role: 'developer' })
        .expect(501);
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

    it('DELETE answers 400 when the user id is not a UUID', async () => {
      await signedIn().delete(`${PROJECT}/members/ann`).expect(400);
    });

    it('DELETE accepts UUIDs (501 until implemented)', async () => {
      await signedIn().delete(`${PROJECT}/members/${USER_ID}`).expect(501);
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

    const projects = doc.paths['/api/workspaces/{id}/projects'];
    expect(json(projects.get.responses['200'])).toEqual(arrayOf('Project'));
    expect(json(projects.post.requestBody)).toEqual(
      ref('CreateProjectRequest'),
    );
    expect(json(projects.post.responses['201'])).toEqual(ref('Project'));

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
      projects.get,
      projects.post,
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
      projects.post,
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
