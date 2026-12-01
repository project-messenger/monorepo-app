import { randomUUID } from 'node:crypto';
import { PasswordHasher } from '@nestjs/authentication';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';

// Validation, CSRF and the OpenAPI document. Nothing here writes to the
// database; login with an unknown email reads it, so PostgreSQL must be up.
// Register, login and logout with real users: test/auth-flow.e2e-spec.ts.
describe('Auth (e2e)', () => {
  let app: INestApplication<App>;
  // An email no test registers: login with it reaches the password check.
  const unknownEmail = () => `nobody-${randomUUID()}@example.test`;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // The production cost (logN 17) is ~100 ms per check; tests don't need it.
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();

    app = moduleFixture.createNestApplication();
    setupApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /api/auth/register', () => {
    it('answers 400 with an error for every invalid field', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({ name: 'A', email: 'not-an-email', password: 'short' })
        .expect(400);

      expect(response.body).toMatchObject({
        statusCode: 400,
        message: 'Validation failed',
        error: 'Bad Request',
        errorCode: 'validation_failed',
      });
      expect(
        response.body.errors.map((e: { path: string }) => e.path).sort(),
      ).toEqual(['email', 'name', 'password']);
    });

    it('answers 400, not 500, for a password too long after NFKC', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          name: 'Ann',
          email: unknownEmail(),
          password: '\uFDFA'.repeat(128),
        })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'password', code: 'custom' }],
      });
    });

    // PostgreSQL refuses U+0000 in `text`: without the check it is a 500.
    it('answers 400, not 500, for a name with a NUL character', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/register')
        .send({
          name: 'Ann\u0000',
          email: unknownEmail(),
          password: 'secret-123',
        })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'name', code: 'custom' }],
      });
    });

    it('answers 400 when the body is missing', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/register')
        .expect(400);

      expect(response.body.errors.length).toBeGreaterThan(0);
    });

    // The JSON parser fails before the validation pipe, so Nest answers its
    // plain 400: `ErrorResponse` without `errorCode` and `errors`. The contract
    // describes both shapes (BadRequestResponseSchema).
    it('answers 400 without errorCode when the body is not valid JSON', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/register')
        .set('Content-Type', 'application/json')
        .send('{"name": "Ann",')
        .expect(400);

      expect(response.body).toEqual({
        statusCode: 400,
        message: expect.any(String),
        error: 'Bad Request',
      });
    });
  });

  describe('POST /api/auth/login', () => {
    it('answers 400 for an invalid email', async () => {
      const response = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: 'nope', password: 'x' })
        .expect(400);

      expect(response.body.errors).toEqual([
        { path: 'email', code: 'invalid_format', message: expect.any(String) },
      ]);
    });

    it('accepts an email with spaces around it', async () => {
      // 401, not 400: validation passed and the password was checked.
      const response = await request(app.getHttpServer())
        .post('/api/auth/login')
        .send({ email: `  ${unknownEmail()} `, password: 'x' })
        .expect(401);

      expect(response.body).toMatchObject({ errorCode: 'invalid_credentials' });
    });
  });

  it('POST /api/auth/logout answers 204 without a session', async () => {
    await request(app.getHttpServer()).post('/api/auth/logout').expect(204);
  });

  it('GET /api/auth/me answers 401 without a session cookie', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/auth/me')
      .expect(401);

    expect(response.body).toMatchObject({
      statusCode: 401,
      errorCode: 'missing_credentials',
    });
  });

  it('lets the frontend origin send cookies', async () => {
    const response = await request(app.getHttpServer())
      .options('/api/auth/login')
      .set('Origin', 'http://localhost:3000')
      .set('Access-Control-Request-Method', 'POST')
      .expect(204);

    expect(response.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000',
    );
    expect(response.headers['access-control-allow-credentials']).toBe('true');
  });

  // app.enableCsrfProtection() in src/app.setup.ts, see ADR-0013. A browser on
  // the frontend (:3000 → :3001) sends `Sec-Fetch-Site: same-site` and its
  // Origin; another site sends its own Origin. Tests without these headers
  // (above) pass, like curl.
  describe('CSRF', () => {
    const frontend = 'http://localhost:3000';
    const foreign = 'https://evil.example';

    it('rejects register from a foreign origin before validation', async () => {
      // An invalid body would give 400: 403 shows the request never reached the
      // handler, so a foreign site cannot create a user.
      const response = await request(app.getHttpServer())
        .post('/api/auth/register')
        .set('Origin', foreign)
        .set('Sec-Fetch-Site', 'cross-site')
        .send({})
        .expect(403);

      expect(response.body).toMatchObject({
        statusCode: 403,
        error: 'Forbidden',
      });
    });

    it('rejects a foreign origin even without Sec-Fetch-Site', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .set('Origin', foreign)
        .send({ email: unknownEmail(), password: 'x' })
        .expect(403);
    });

    it('rejects another site on localhost: same-site is not enough', async () => {
      await request(app.getHttpServer())
        .post('/api/auth/logout')
        .set('Origin', 'http://localhost:4000')
        .set('Sec-Fetch-Site', 'same-site')
        .expect(403);
    });

    it('lets the frontend origin through', async () => {
      // 401 from the handler (unknown email), not 403: the request reached it.
      await request(app.getHttpServer())
        .post('/api/auth/login')
        .set('Origin', frontend)
        .set('Sec-Fetch-Site', 'same-site')
        .send({ email: unknownEmail(), password: 'x' })
        .expect(401);
    });

    it('does not check GET requests', async () => {
      // 401 from the guard (no cookie), not 403: the CSRF check let it through.
      await request(app.getHttpServer())
        .get('/api/auth/me')
        .set('Origin', foreign)
        .set('Sec-Fetch-Site', 'cross-site')
        .expect(401);
    });
  });

  describe('OpenAPI', () => {
    it('describes request bodies and responses with named schemas', async () => {
      const { body: doc } = await request(app.getHttpServer())
        .get('/api/docs-json')
        .expect(200);

      const register = doc.paths['/api/auth/register'].post;
      expect(register.requestBody.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/RegisterRequest',
      });
      // 202 with the email only: no session until the code (ADR-0017).
      expect(register.responses['201']).toBeUndefined();
      expect(
        register.responses['202'].content['application/json'].schema,
      ).toEqual({ $ref: '#/components/schemas/RegisterResponse' });
      expect(
        register.responses['400'].content['application/json'].schema,
      ).toEqual({ $ref: '#/components/schemas/BadRequestResponse' });
      expect(doc.components.schemas.BadRequestResponse.anyOf).toEqual([
        { $ref: '#/components/schemas/ValidationErrorResponse' },
        { $ref: '#/components/schemas/ErrorResponse' },
      ]);
      // The same answer for a taken email, so no 409 (ADR-0017).
      expect(register.responses['409']).toBeUndefined();

      for (const path of [
        '/api/auth/register',
        '/api/auth/login',
        '/api/auth/logout',
        '/api/auth/verify-email',
        '/api/auth/verify-email/resend',
      ]) {
        expect(
          doc.paths[path].post.responses['403'].content['application/json']
            .schema,
        ).toEqual({ $ref: '#/components/schemas/ErrorResponse' });
      }
      expect(
        doc.paths['/api/auth/login'].post.responses['200'].content[
          'application/json'
        ].schema,
      ).toEqual({ $ref: '#/components/schemas/User' });

      const verify = doc.paths['/api/auth/verify-email'].post;
      expect(verify.requestBody.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/VerifyEmailRequest',
      });
      expect(
        verify.responses['200'].content['application/json'].schema,
      ).toEqual({ $ref: '#/components/schemas/User' });
      for (const status of ['400', '401']) {
        expect(verify.responses[status]).toBeDefined();
      }
      const resend = doc.paths['/api/auth/verify-email/resend'].post;
      expect(resend.requestBody.content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/ResendVerificationCodeRequest',
      });
      expect(resend.responses['204']).toBeDefined();

      // Other domains add their own codes; this test checks only the auth ones.
      expect(doc.components.schemas.ErrorCode.enum).toEqual(
        expect.arrayContaining([
          'validation_failed',
          'email_taken',
          'invalid_credentials',
          'missing_credentials',
          'email_not_verified',
          'invalid_code',
          'code_expired',
        ]),
      );
      expect(doc.paths['/api/auth/logout'].post.responses['204']).toBeDefined();
      expect(
        doc.paths['/api/auth/me'].get.responses['401'].content[
          'application/json'
        ].schema,
      ).toEqual({ $ref: '#/components/schemas/ErrorResponse' });
    });
  });
});
