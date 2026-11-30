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

// KAN-74: the contract only. Validation and the OpenAPI document; 501 becomes
// real answers later. Most routes need a session (KAN-58), so the tests sign in
// as a fresh user; the link preview and registration by link work without one.
// Needs PostgreSQL with migrations applied, like test/workspaces.e2e-spec.ts.
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const INVITATION_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const TOKEN = 'q8Zr3vT1xLmN5pW7yB2cD4fG6hJ9kS0a';
const WORKSPACE_INVITATIONS = `/api/workspaces/${WORKSPACE_ID}/invitations`;

describe('Invitations (e2e)', () => {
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
        email: `invitations-${randomUUID()}@example.test`,
        name: 'Invitations Test',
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

  it.each([
    ['get', WORKSPACE_INVITATIONS],
    ['get', '/api/invitations'],
    ['post', `/api/invitations/by-token/${TOKEN}/accept`],
  ] as const)('%s %s answers 401 without a session', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  describe('POST /api/workspaces/:id/invitations', () => {
    it('answers 400 for an invalid email and role owner', async () => {
      const response = await signedIn()
        .post(WORKSPACE_INVITATIONS)
        .send({ email: 'ann', role: 'owner' })
        .expect(400);

      expect(response.body.errorCode).toBe('validation_failed');
      expect(
        response.body.errors.map((e: { path: string }) => e.path).sort(),
      ).toEqual(['email', 'role']);
    });

    it('accepts a valid body (501 until implemented)', async () => {
      await signedIn()
        .post(WORKSPACE_INVITATIONS)
        .send({ email: 'ann@example.com', role: 'member' })
        .expect(501);
    });
  });

  it('GET /api/workspaces/:id/invitations exists (501 until implemented)', async () => {
    await signedIn().get(WORKSPACE_INVITATIONS).expect(501);
  });

  describe('POST /api/workspaces/:id/invitations/:invitationId/resend', () => {
    it('answers 400 when the invitation id is not a UUID', async () => {
      await signedIn().post(`${WORKSPACE_INVITATIONS}/abc/resend`).expect(400);
    });

    it('accepts UUIDs (501 until implemented)', async () => {
      await signedIn()
        .post(`${WORKSPACE_INVITATIONS}/${INVITATION_ID}/resend`)
        .expect(501);
    });
  });

  describe('DELETE /api/workspaces/:id/invitations/:invitationId', () => {
    it('answers 400 when the invitation id is not a UUID', async () => {
      await signedIn().delete(`${WORKSPACE_INVITATIONS}/abc`).expect(400);
    });

    it('accepts UUIDs (501 until implemented)', async () => {
      await signedIn()
        .delete(`${WORKSPACE_INVITATIONS}/${INVITATION_ID}`)
        .expect(501);
    });
  });

  it('GET /api/invitations exists (501 until implemented)', async () => {
    await signedIn().get('/api/invitations').expect(501);
  });

  describe.each(['accept', 'decline'])(
    'POST /api/invitations/:invitationId/%s',
    (action) => {
      it('answers 400 when the id is not a UUID', async () => {
        await signedIn().post(`/api/invitations/abc/${action}`).expect(400);
      });

      it('accepts a UUID (501 until implemented)', async () => {
        await signedIn()
          .post(`/api/invitations/${INVITATION_ID}/${action}`)
          .expect(501);
      });
    },
  );

  // Without a session, except accept: the person may have no account yet.
  describe('by token', () => {
    it('answers 400 for a too short token', async () => {
      await request(app.getHttpServer())
        .get('/api/invitations/by-token/abc')
        .expect(400);
    });

    // `%2B` is `+` and `%3D` is `=` after decoding: not base64url.
    it.each(['%2B', '%3D', '~'])(
      'answers 400 for a token with %s',
      async (char) => {
        const response = await request(app.getHttpServer())
          .get(`/api/invitations/by-token/${'a'.repeat(20)}${char}b`)
          .expect(400);

        expect(response.body).toMatchObject({
          errorCode: 'validation_failed',
        });
      },
    );

    it('GET preview accepts a token (501 until implemented)', async () => {
      await request(app.getHttpServer())
        .get(`/api/invitations/by-token/${TOKEN}`)
        .expect(501);
    });

    it('POST accept accepts a token (501 until implemented)', async () => {
      await signedIn()
        .post(`/api/invitations/by-token/${TOKEN}/accept`)
        .expect(501);
    });

    it('POST register answers 400 for a short password', async () => {
      const response = await request(app.getHttpServer())
        .post(`/api/invitations/by-token/${TOKEN}/register`)
        .send({ name: 'Ann', password: 'short' })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'password' });
    });

    it('POST register accepts a valid body (501 until implemented)', async () => {
      await request(app.getHttpServer())
        .post(`/api/invitations/by-token/${TOKEN}/register`)
        .send({ name: 'Ann', password: 'correct horse battery' })
        .expect(501);
    });
  });

  // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
  it.each([
    ['post', WORKSPACE_INVITATIONS],
    ['post', `${WORKSPACE_INVITATIONS}/${INVITATION_ID}/resend`],
    ['delete', `${WORKSPACE_INVITATIONS}/${INVITATION_ID}`],
    ['post', `/api/invitations/${INVITATION_ID}/accept`],
    ['post', `/api/invitations/${INVITATION_ID}/decline`],
    ['post', `/api/invitations/by-token/${TOKEN}/accept`],
    ['post', `/api/invitations/by-token/${TOKEN}/register`],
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

    const workspaceInvitations = doc.paths['/api/workspaces/{id}/invitations'];
    expect(json(workspaceInvitations.post.requestBody)).toEqual(
      ref('CreateInvitationRequest'),
    );
    expect(json(workspaceInvitations.post.responses['201'])).toEqual(
      ref('WorkspaceInvitation'),
    );
    expect(workspaceInvitations.post.responses['409']).toBeDefined();
    expect(json(workspaceInvitations.get.responses['200'])).toEqual(
      arrayOf('WorkspaceInvitation'),
    );
    expect(
      doc.components.schemas.WorkspaceInvitation.properties.emailStatus,
    ).toEqual({ $ref: '#/components/schemas/InvitationEmailStatus' });

    const resend =
      doc.paths['/api/workspaces/{id}/invitations/{invitationId}/resend'].post;
    expect(json(resend.responses['200'])).toEqual(ref('WorkspaceInvitation'));
    expect(json(resend.responses['429'])).toEqual(ref('ErrorResponse'));

    expect(json(doc.paths['/api/invitations'].get.responses['200'])).toEqual(
      arrayOf('IncomingInvitation'),
    );
    expect(
      json(
        doc.paths['/api/invitations/{invitationId}/accept'].post.responses[
          '200'
        ],
      ),
    ).toEqual(ref('Workspace'));

    const preview = doc.paths['/api/invitations/by-token/{token}'].get;
    expect(json(preview.responses['200'])).toEqual(ref('InvitationPreview'));
    // Public: the person may have no account yet.
    expect(preview.responses['401']).toBeUndefined();
    // The client builds the URL from the token, so the format is in the contract.
    expect(preview.parameters[0]).toMatchObject({
      name: 'token',
      in: 'path',
      schema: { pattern: '^[A-Za-z0-9_-]+$' },
    });

    const register =
      doc.paths['/api/invitations/by-token/{token}/register'].post;
    expect(json(register.requestBody)).toEqual(
      ref('RegisterByInvitationRequest'),
    );
    expect(json(register.responses['201'])).toEqual(ref('User'));
    expect(register.responses['409']).toBeDefined();
    expect(register.responses['401']).toBeUndefined();

    const acceptByToken =
      doc.paths['/api/invitations/by-token/{token}/accept'].post;
    expect(doc.components.schemas.ErrorCode.enum).toEqual(
      expect.arrayContaining([
        'already_member',
        'invitation_pending',
        'owner_cannot_leave',
        'invitation_email_mismatch',
      ]),
    );
    expect(json(acceptByToken.responses['401'])).toEqual(ref('ErrorResponse'));
  });
});
