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

// KAN-132: the GitHub integration contract only (ADR-0027). These tests check
// validation and the OpenAPI document; 501 becomes real answers in KAN-133,
// KAN-136 and KAN-138. Every route except the webhook needs a session, so the
// tests sign in as a fresh user: needs PostgreSQL with migrations applied.
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const PROJECT_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const TASK_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const CHANNEL_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const STATUS_ID = '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const PR_ID = '7c6b5a49-3827-4a1b-9c0d-8e7f6a5b4c3d';
const GITHUB = `/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/github`;
const CONNECTION = `${GITHUB}/connection`;
const REPOSITORIES = `${GITHUB}/installations/123456789/repositories`;
const TASK_PRS = `/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/tasks/${TASK_ID}/pull-requests`;

describe('GitHub integration (e2e)', () => {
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
        email: `github-${randomUUID()}@example.test`,
        name: 'GitHub Test',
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
    ['get', GITHUB],
    ['get', REPOSITORIES],
    ['post', CONNECTION],
    ['patch', CONNECTION],
    ['delete', CONNECTION],
    ['get', TASK_PRS],
    ['post', TASK_PRS],
    ['delete', `${TASK_PRS}/${PR_ID}`],
    ['get', '/api/auth/github/link'],
    ['get', '/api/auth/github/link/callback'],
  ] as const)('%s %s answers 401 without a session', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  describe('project GitHub settings and connection', () => {
    it('GET answers 400 for a workspace id that is not a UUID', async () => {
      await signedIn()
        .get('/api/workspaces/dev-team/projects/x/github')
        .expect(400);
    });

    it('GET accepts UUIDs (501 until implemented)', async () => {
      await signedIn().get(GITHUB).expect(501);
    });

    it('GET installation repositories answers 400 for a non-numeric installation id', async () => {
      await signedIn()
        .get(`${GITHUB}/installations/not-a-number/repositories`)
        .expect(400);
    });

    it('GET installation repositories accepts a numeric id (501 until implemented)', async () => {
      await signedIn().get(REPOSITORIES).expect(501);
    });

    it('POST connection answers 400 without required fields', async () => {
      const response = await signedIn().post(CONNECTION).send({}).expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [
          { path: 'installationId', code: 'invalid_type' },
          { path: 'repositoryId', code: 'invalid_type' },
          { path: 'channelId', code: 'invalid_type' },
        ],
      });
    });

    it('POST connection answers 400 for a non-numeric repository id', async () => {
      const response = await signedIn()
        .post(CONNECTION)
        .send({
          installationId: '123456789',
          repositoryId: 'owner/repo',
          channelId: CHANNEL_ID,
        })
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'repositoryId' });
    });

    it('POST connection accepts a valid body (501 until implemented)', async () => {
      await signedIn()
        .post(CONNECTION)
        .send({
          installationId: '123456789',
          repositoryId: '987654321',
          channelId: CHANNEL_ID,
          autoTransitions: {
            openedStatusId: STATUS_ID,
            mergedStatusId: null,
          },
        })
        .expect(501);
    });

    it('PATCH connection answers 400 for an empty body', async () => {
      const response = await signedIn().patch(CONNECTION).send({}).expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: '', code: 'custom' }],
      });
    });

    it('PATCH connection answers 400 for empty auto-transitions', async () => {
      await signedIn()
        .patch(CONNECTION)
        .send({ autoTransitions: {} })
        .expect(400);
    });

    it('PATCH connection accepts a channel and transitions (501 until implemented)', async () => {
      await signedIn()
        .patch(CONNECTION)
        .send({
          channelId: CHANNEL_ID,
          autoTransitions: { closedStatusId: STATUS_ID },
        })
        .expect(501);
    });

    it('DELETE connection accepts UUIDs (501 until implemented)', async () => {
      await signedIn().delete(CONNECTION).expect(501);
    });
  });

  describe('task pull requests', () => {
    it('GET answers 400 for a task id that is not a UUID', async () => {
      await signedIn()
        .get(
          `/api/workspaces/${WORKSPACE_ID}/projects/${PROJECT_ID}/tasks/not-a-uuid/pull-requests`,
        )
        .expect(400);
    });

    it('GET accepts UUIDs (501 until implemented)', async () => {
      await signedIn().get(TASK_PRS).expect(501);
    });

    it('POST answers 400 without a URL', async () => {
      const response = await signedIn().post(TASK_PRS).send({}).expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'url', code: 'invalid_type' }],
      });
    });

    it('POST accepts a PR URL (501 until implemented)', async () => {
      await signedIn()
        .post(TASK_PRS)
        .send({ url: 'https://github.com/owner/repo/pull/123' })
        .expect(501);
    });

    it('DELETE answers 400 for a pull request id that is not a UUID', async () => {
      await signedIn().delete(`${TASK_PRS}/not-a-uuid`).expect(400);
    });

    it('DELETE accepts UUIDs (501 until implemented)', async () => {
      await signedIn().delete(`${TASK_PRS}/${PR_ID}`).expect(501);
    });
  });

  describe('GitHub account linking', () => {
    it('GET link accepts a signed-in user (501 until implemented)', async () => {
      await signedIn()
        .get('/api/auth/github/link?returnTo=/settings')
        .expect(501);
    });

    it('GET link/callback accepts a signed-in user (501 until implemented)', async () => {
      await signedIn().get('/api/auth/github/link/callback').expect(501);
    });
  });

  // The global CSRF protection checks the Origin (see test/auth.e2e-spec.ts).
  it.each([
    ['post', CONNECTION],
    ['patch', CONNECTION],
    ['delete', CONNECTION],
    ['post', TASK_PRS],
    ['delete', `${TASK_PRS}/${PR_ID}`],
  ] as const)('%s %s rejects a foreign origin', async (method, path) => {
    await signedIn()
      [method](path)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
  });

  it('describes the endpoints in OpenAPI with named schemas and error codes', async () => {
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

    const github =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/github'];
    expect(json(github.get.responses['200'])).toEqual(ref('GithubSettings'));

    const repositories =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/github/installations/{installationId}/repositories'
      ];
    expect(json(repositories.get.responses['200'])).toEqual(
      arrayOf('GithubRepository'),
    );

    const connection =
      doc.paths['/api/workspaces/{id}/projects/{projectId}/github/connection'];
    expect(json(connection.post.requestBody)).toEqual(
      ref('CreateGithubConnectionRequest'),
    );
    expect(json(connection.post.responses['201'])).toEqual(
      ref('GithubConnection'),
    );
    expect(json(connection.patch.requestBody)).toEqual(
      ref('UpdateGithubConnectionRequest'),
    );
    expect(json(connection.patch.responses['200'])).toEqual(
      ref('GithubConnection'),
    );
    expect(connection.delete.responses['204']).toBeDefined();

    const taskPrs =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/tasks/{taskId}/pull-requests'
      ];
    expect(json(taskPrs.get.responses['200'])).toEqual(
      ref('GithubTaskPullRequests'),
    );
    expect(json(taskPrs.post.requestBody)).toEqual(
      ref('LinkGithubPullRequestRequest'),
    );
    expect(json(taskPrs.post.responses['201'])).toEqual(
      ref('GithubPullRequest'),
    );

    const taskPr =
      doc.paths[
        '/api/workspaces/{id}/projects/{projectId}/tasks/{taskId}/pull-requests/{pullRequestId}'
      ];
    expect(taskPr.delete.responses['204']).toBeDefined();

    const link = doc.paths['/api/auth/github/link'];
    expect(link.get.responses['302']).toBeDefined();
    expect(json(link.get.responses['401'])).toEqual(ref('ErrorResponse'));

    const linkCallback = doc.paths['/api/auth/github/link/callback'];
    expect(linkCallback.get.responses['302']).toBeDefined();
    expect(json(linkCallback.get.responses['401'])).toEqual(
      ref('ErrorResponse'),
    );

    for (const operation of [
      github.get,
      repositories.get,
      connection.post,
      connection.patch,
      connection.delete,
      taskPrs.get,
      taskPrs.post,
      taskPr.delete,
    ]) {
      expect(json(operation.responses['401'])).toEqual(ref('ErrorResponse'));
    }

    const errorCodes = doc.components.schemas.ErrorCode.enum as string[];
    expect(errorCodes).toEqual(
      expect.arrayContaining([
        'github_not_configured',
        'github_unavailable',
        'github_authorization_required',
        'github_repository_access_denied',
        'github_not_connected',
        'github_already_connected',
        'github_repository_taken',
        'github_installation_not_found',
        'github_repository_not_found',
        'github_pull_request_not_found',
        'github_pull_request_url_invalid',
        'github_pull_request_already_linked',
      ]),
    );
  });
});
