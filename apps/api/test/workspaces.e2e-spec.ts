import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';

// KAN-73: the contract only. These tests check validation and the OpenAPI
// document; the 501 answers are replaced by real ones in the implementation.
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';

describe('Workspaces (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    setupApp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe('POST /api/workspaces', () => {
    it('answers 400 for a blank name', async () => {
      const response = await request(app.getHttpServer())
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
      const response = await request(app.getHttpServer())
        .post('/api/workspaces')
        .expect(400);

      expect(response.body.errors.length).toBeGreaterThan(0);
    });

    it('accepts a valid body (501 until implemented)', async () => {
      await request(app.getHttpServer())
        .post('/api/workspaces')
        .send({ name: 'Dev team' })
        .expect(501);
    });

    // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
    it('rejects a foreign origin before validation', async () => {
      await request(app.getHttpServer())
        .post('/api/workspaces')
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .send({})
        .expect(403);
    });
  });

  it('GET /api/workspaces exists (501 until implemented)', async () => {
    await request(app.getHttpServer()).get('/api/workspaces').expect(501);
  });

  describe('GET /api/workspaces/:id', () => {
    it('answers 400 when the id is not a UUID', async () => {
      const response = await request(app.getHttpServer())
        .get('/api/workspaces/dev-team')
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ code: 'invalid_format' }],
      });
    });

    it('accepts a UUID (501 until implemented)', async () => {
      await request(app.getHttpServer())
        .get(`/api/workspaces/${WORKSPACE_ID}`)
        .expect(501);
    });
  });

  describe('PATCH /api/workspaces/:id', () => {
    it('answers 400 for a blank name', async () => {
      const response = await request(app.getHttpServer())
        .patch(`/api/workspaces/${WORKSPACE_ID}`)
        .send({ name: '' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'name', code: 'too_small' }],
      });
    });

    it('answers 400 when the id is not a UUID', async () => {
      await request(app.getHttpServer())
        .patch('/api/workspaces/dev-team')
        .send({ name: 'Ops' })
        .expect(400);
    });

    it('accepts a valid request (501 until implemented)', async () => {
      await request(app.getHttpServer())
        .patch(`/api/workspaces/${WORKSPACE_ID}`)
        .send({ name: 'Ops' })
        .expect(501);
    });

    it('rejects a foreign origin', async () => {
      await request(app.getHttpServer())
        .patch(`/api/workspaces/${WORKSPACE_ID}`)
        .set('Origin', 'https://evil.example')
        .set('Sec-Fetch-Site', 'cross-site')
        .send({ name: 'Ops' })
        .expect(403);
    });
  });

  describe('DELETE /api/workspaces/:id', () => {
    it('answers 400 when the id is not a UUID', async () => {
      await request(app.getHttpServer())
        .delete('/api/workspaces/dev-team')
        .expect(400);
    });

    it('accepts a UUID (501 until implemented)', async () => {
      await request(app.getHttpServer())
        .delete(`/api/workspaces/${WORKSPACE_ID}`)
        .expect(501);
    });

    it('rejects a foreign origin', async () => {
      await request(app.getHttpServer())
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
