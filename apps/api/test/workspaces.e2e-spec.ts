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
import { sessions } from './../src/auth/sessions.table.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';

// KAN-73: the contract only. These tests check validation and the OpenAPI
// document; the 501 answers are replaced by real ones in the implementation.
// Every route needs a session (KAN-58), so the tests sign in as a fresh user:
// needs PostgreSQL with migrations applied, like test/auth-session.e2e-spec.ts.
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';

describe('Workspaces (e2e)', () => {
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
        email: `workspaces-${randomUUID()}@example.test`,
        name: 'Workspaces Test',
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

    it('answers 400 when the body is missing', async () => {
      const response = await signedIn().post('/api/workspaces').expect(400);

      expect(response.body.errors.length).toBeGreaterThan(0);
    });

    it('accepts a valid body (501 until implemented)', async () => {
      await signedIn()
        .post('/api/workspaces')
        .send({ name: 'Dev team' })
        .expect(501);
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

  it('GET /api/workspaces exists (501 until implemented)', async () => {
    await signedIn().get('/api/workspaces').expect(501);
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

    it('accepts a UUID (501 until implemented)', async () => {
      await signedIn().get(`/api/workspaces/${WORKSPACE_ID}`).expect(501);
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

    it('answers 400 when the id is not a UUID', async () => {
      await signedIn()
        .patch('/api/workspaces/dev-team')
        .send({ name: 'Ops' })
        .expect(400);
    });

    it('accepts a valid request (501 until implemented)', async () => {
      await signedIn()
        .patch(`/api/workspaces/${WORKSPACE_ID}`)
        .send({ name: 'Ops' })
        .expect(501);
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

    it('accepts a UUID (501 until implemented)', async () => {
      await signedIn().delete(`/api/workspaces/${WORKSPACE_ID}`).expect(501);
    });

    it('rejects a foreign origin', async () => {
      await signedIn()
        .delete(`/api/workspaces/${WORKSPACE_ID}`)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(403);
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
