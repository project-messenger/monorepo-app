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

// KAN-74: the contract only, like test/workspaces.e2e-spec.ts. These tests
// check validation and the OpenAPI document; 501 becomes real answers later.
// Every route needs a session (KAN-58), so the tests sign in as a fresh user:
// needs PostgreSQL with migrations applied.
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const USER_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const BASE = `/api/workspaces/${WORKSPACE_ID}`;

describe('Workspace members (e2e)', () => {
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
        email: `members-${randomUUID()}@example.test`,
        name: 'Members Test',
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

  it('answers 401 without a session', async () => {
    await request(app.getHttpServer()).get(`${BASE}/members`).expect(401);
  });

  describe('GET /api/workspaces/:id/members', () => {
    it('answers 400 when the id is not a UUID', async () => {
      await signedIn().get('/api/workspaces/dev-team/members').expect(400);
    });

    it('accepts a UUID (501 until implemented)', async () => {
      await signedIn().get(`${BASE}/members`).expect(501);
    });
  });

  describe('PATCH /api/workspaces/:id/members/:userId', () => {
    it('answers 400 for role owner', async () => {
      const response = await signedIn()
        .patch(`${BASE}/members/${USER_ID}`)
        .send({ role: 'owner' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'role', code: 'invalid_value' }],
      });
    });

    it('answers 400 when the user id is not a UUID', async () => {
      await signedIn()
        .patch(`${BASE}/members/ann`)
        .send({ role: 'admin' })
        .expect(400);
    });

    it('accepts a valid request (501 until implemented)', async () => {
      await signedIn()
        .patch(`${BASE}/members/${USER_ID}`)
        .send({ role: 'admin' })
        .expect(501);
    });
  });

  describe('DELETE /api/workspaces/:id/members/:userId', () => {
    it('answers 400 when the user id is not a UUID', async () => {
      await signedIn().delete(`${BASE}/members/ann`).expect(400);
    });

    it('accepts UUIDs (501 until implemented)', async () => {
      await signedIn().delete(`${BASE}/members/${USER_ID}`).expect(501);
    });
  });

  it('POST /api/workspaces/:id/leave exists (501 until implemented)', async () => {
    await signedIn().post(`${BASE}/leave`).expect(501);
  });

  describe('POST /api/workspaces/:id/transfer-ownership', () => {
    it('answers 400 when userId is missing', async () => {
      const response = await signedIn()
        .post(`${BASE}/transfer-ownership`)
        .send({})
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'userId' });
    });

    it('accepts a valid request (501 until implemented)', async () => {
      await signedIn()
        .post(`${BASE}/transfer-ownership`)
        .send({ userId: USER_ID })
        .expect(501);
    });
  });

  // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
  it.each([
    ['patch', `${BASE}/members/${USER_ID}`],
    ['delete', `${BASE}/members/${USER_ID}`],
    ['post', `${BASE}/leave`],
    ['post', `${BASE}/transfer-ownership`],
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

    const members = doc.paths['/api/workspaces/{id}/members'];
    expect(json(members.get.responses['200'])).toEqual({
      schema: {
        type: 'array',
        items: { $ref: '#/components/schemas/WorkspaceMember' },
      },
    });

    const member = doc.paths['/api/workspaces/{id}/members/{userId}'];
    expect(json(member.patch.requestBody)).toEqual(
      ref('UpdateMemberRoleRequest'),
    );
    expect(json(member.patch.responses['200'])).toEqual(ref('WorkspaceMember'));
    expect(member.delete.responses['204']).toBeDefined();

    const leave = doc.paths['/api/workspaces/{id}/leave'].post;
    expect(leave.responses['204']).toBeDefined();
    expect(leave.responses['409']).toBeDefined();

    const transfer = doc.paths['/api/workspaces/{id}/transfer-ownership'].post;
    expect(json(transfer.requestBody)).toEqual(ref('TransferOwnershipRequest'));
    expect(json(transfer.responses['200'])).toEqual(ref('Workspace'));

    for (const operation of [
      members.get,
      member.patch,
      member.delete,
      leave,
      transfer,
    ]) {
      expect(json(operation.responses['401'])).toEqual(ref('ErrorResponse'));
      expect(operation.responses['404']).toBeDefined();
    }
    expect(doc.components.schemas.AssignableWorkspaceRole.enum).toEqual([
      'admin',
      'member',
    ]);
  });
});
