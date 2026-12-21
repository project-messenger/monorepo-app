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
import { GithubTokenCipher } from './../src/auth/github-token-cipher.js';
import { userGithubAccounts } from './../src/auth/user-github-accounts.table.js';
import type { Env } from './../src/config/env.schema.js';
import type { Database } from './../src/database/database.js';
import { githubConnections } from './../src/github/github.table.js';
import { projectMembers } from './../src/projects/projects.table.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { ConfigService } from '@nestjs/config';

// KAN-133: connecting a GitHub repository to a project (ADR-0027) against
// real PostgreSQL, with GitHub mocked through global fetch. Every request to
// github.com is expected in the mock; tokens never leave the test process and
// are stored encrypted.

const FRONTEND = 'http://localhost:3000';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';
const INSTALLATION_ID = '123456789';
const REPOSITORY_ID = '987654321';
const ACCESS_OLD = 'ghu_old_access_never_leak';
const REFRESH_OLD = 'ghr_old_refresh_never_leak';
const ACCESS_NEW = 'ghu_new_access_never_leak';
const REFRESH_NEW = 'ghr_new_refresh_never_leak';
const CODE = 'one-time-code-never-leak';

interface GithubCall {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function tokenBody(access = ACCESS_OLD, refresh = REFRESH_OLD) {
  return {
    access_token: access,
    refresh_token: refresh,
    expires_in: 28800,
    refresh_token_expires_in: 15897600,
    token_type: 'bearer',
  };
}

function repositoryBody(
  id: string | number = REPOSITORY_ID,
  fullName = 'octo/messenger',
  isPrivate = true,
) {
  return {
    id,
    full_name: fullName,
    private: isPrivate,
    default_branch: 'main',
    html_url: `https://github.com/${fullName}`,
  };
}

type GithubHandler = (
  url: string,
  init: RequestInit,
  calls: GithubCall[],
) => Response | undefined;

function mockGithub(handler: GithubHandler) {
  const calls: GithubCall[] = [];
  const fetchMock = vi.fn(
    async (input: string | URL | Request, init: RequestInit = {}) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      calls.push({ url, init });
      const response = handler(url, init, calls);
      if (!response) throw new Error(`Unexpected GitHub request: ${url}`);
      return response;
    },
  );
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, calls };
}

function defaultGithubHandler(
  options: {
    repositories?: unknown[];
    reposStatus?: number;
    tokenResponse?: () => Response;
  } = {},
): GithubHandler {
  return (url) => {
    if (url === TOKEN_URL) {
      return options.tokenResponse?.() ?? jsonResponse(tokenBody());
    }
    if (url === USER_URL) {
      return jsonResponse({
        id: 123456789,
        login: 'octocat',
        name: 'Octo Cat',
      });
    }
    if (
      url.startsWith(
        `https://api.github.com/user/installations/${INSTALLATION_ID}/repositories`,
      )
    ) {
      return options.reposStatus && options.reposStatus !== 200
        ? jsonResponse({ message: 'error' }, options.reposStatus)
        : jsonResponse({
            repositories: options.repositories ?? [repositoryBody()],
          });
    }
    return undefined;
  };
}

describe('GitHub integration (e2e, PostgreSQL, GitHub mocked)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let adminId: string;
  let adminCookie: string;
  let developerId: string;
  let developerCookie: string;
  let outsiderCookie: string;
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  async function createUser(label: string) {
    const [user] = await db
      .insert(users)
      .values({
        email: `github-${label}-${randomUUID()}@example.test`,
        name: `GitHub ${label}`,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await app.get(SessionService).create(user.id);
    return {
      id: user.id,
      cookie: issued.cookie.split(';')[0],
    };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());

    const admin = await createUser('admin');
    adminId = admin.id;
    adminCookie = admin.cookie;
    const developer = await createUser('developer');
    developerId = developer.id;
    developerCookie = developer.cookie;
    const outsider = await createUser('outsider');
    outsiderCookie = outsider.cookie;
  });

  afterAll(async () => {
    if (workspaceIds.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
    }
    if (userIds.length > 0) {
      await db.delete(users).where(inArray(users.id, userIds));
    }
    await app.close();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function signedIn(cookie = adminCookie) {
    return request.agent(app.getHttpServer()).set('Cookie', cookie);
  }

  async function createProject(cookie = adminCookie) {
    const workspace = await signedIn(cookie)
      .post('/api/workspaces')
      .send({ name: `GitHub test ${randomUUID()}` })
      .expect(201);
    workspaceIds.push(workspace.body.id);
    const project = await signedIn(cookie)
      .post(`/api/workspaces/${workspace.body.id}/projects`)
      .send({ key: 'GIT', name: 'GitHub repo' })
      .expect(201);
    const base = `/api/workspaces/${workspace.body.id}/projects/${project.body.id}`;
    const channels = await signedIn(cookie).get(`${base}/channels`).expect(200);
    const statuses = await signedIn(cookie)
      .get(`${base}/tasks/statuses`)
      .expect(200);
    const byName = (name: string) =>
      (statuses.body as Array<{ id: string; name: string }>).find(
        (status) => status.name === name,
      )?.id;
    return {
      workspaceId: workspace.body.id as string,
      projectId: project.body.id as string,
      channelId: channels.body[0].id as string,
      openedStatusId: byName('На проверке') as string,
      doneStatusId: byName('Готово') as string,
      github: `${base}/github`,
      board: `${base}/board`,
    };
  }

  async function addDeveloper(
    project: Awaited<ReturnType<typeof createProject>>,
  ) {
    await db.insert(workspaceMembers).values({
      workspaceId: project.workspaceId,
      userId: developerId,
      role: 'member',
    });
    await db.insert(projectMembers).values({
      workspaceId: project.workspaceId,
      projectId: project.projectId,
      userId: developerId,
      role: 'developer',
    });
  }

  async function linkGithub(cookie: string, handler: GithubHandler) {
    const { calls, fetchMock } = mockGithub(handler);
    const started = await signedIn(cookie)
      .get('/api/auth/github/link?returnTo=/settings')
      .expect(302);
    const location = new URL(started.headers.location);
    expect(location.origin + location.pathname).toBe(
      'https://github.com/login/oauth/authorize',
    );
    const state = location.searchParams.get('state') as string;
    const cookies = started.get('Set-Cookie') ?? [];
    const stateCookie = cookies.find((cookie) =>
      cookie.startsWith('github_link_oauth_state='),
    );
    if (!stateCookie) throw new Error('The link route set no state cookie');
    const pair = stateCookie.split(';')[0];
    const callback = await signedIn(cookie)
      .get('/api/auth/github/link/callback')
      .query({ code: CODE, state })
      .set('Cookie', `${cookie}; ${pair}`)
      .expect(302);
    expect(callback.headers.location).toBe(
      `${FRONTEND}/settings?github=connected`,
    );
    expect(fetchMock).toHaveBeenCalled();
    return { calls, state, location };
  }

  function defaultHandlerWithRepos(
    repositories = [repositoryBody()],
    extras: {
      reposStatus?: number;
      tokenResponse?: () => Response;
    } = {},
  ) {
    return defaultGithubHandler({ repositories, ...extras });
  }

  it.each([
    ['get', '/api/workspaces/x/projects/x/github'],
    [
      'get',
      '/api/workspaces/x/projects/x/github/installations/123/repositories',
    ],
    ['post', '/api/workspaces/x/projects/x/github/connection'],
    ['patch', '/api/workspaces/x/projects/x/github/connection'],
    ['delete', '/api/workspaces/x/projects/x/github/connection'],
    ['get', '/api/workspaces/x/projects/x/tasks/x/pull-requests'],
    ['post', '/api/workspaces/x/projects/x/tasks/x/pull-requests'],
    ['delete', '/api/workspaces/x/projects/x/tasks/x/pull-requests/x'],
    ['get', '/api/auth/github/link'],
    ['get', '/api/auth/github/link/callback'],
  ] as const)('%s %s answers 401 without a session', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  it('links a GitHub account to the signed-in user, stores tokens encrypted and keeps the session', async () => {
    const project = await createProject();
    const { calls, location } = await linkGithub(
      adminCookie,
      defaultHandlerWithRepos(),
    );

    expect(location.searchParams.get('scope')).toBe('offline_access');
    const tokenRequest = calls.find((call) => call.url === TOKEN_URL)!;
    const body = new URLSearchParams(tokenRequest.init.body as string);
    expect(body.get('code')).toBe(CODE);

    const [account] = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, adminId));
    expect(account).toMatchObject({
      githubId: '123456789',
      login: 'octocat',
    });
    expect(account.accessTokenEncrypted).toMatch(/^v1\./);
    expect(account.refreshTokenEncrypted).toMatch(/^v1\./);
    expect(account.accessTokenEncrypted).not.toContain(ACCESS_OLD);
    expect(account.refreshTokenEncrypted).not.toContain(REFRESH_OLD);
    const cipher = app.get(GithubTokenCipher);
    expect(cipher.decrypt(account.accessTokenEncrypted!)).toBe(ACCESS_OLD);
    expect(cipher.decrypt(account.refreshTokenEncrypted!)).toBe(REFRESH_OLD);
    expect(account.accessTokenExpiresAt).toBeInstanceOf(Date);
    expect(account.refreshTokenExpiresAt).toBeInstanceOf(Date);

    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body).toEqual({
      configured: true,
      installUrl: 'https://github.com/apps/messenger-test/installations/new',
      viewer: { githubLogin: 'octocat' },
      connection: null,
    });
    const me = await signedIn().get('/api/auth/me').expect(200);
    expect(me.body.id).toBe(adminId);
  });

  it('lists installation repositories, connects one, updates and disconnects it', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    mockGithub(defaultHandlerWithRepos());

    const repositories = await signedIn()
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(200);
    expect(repositories.body).toEqual([
      {
        id: REPOSITORY_ID,
        fullName: 'octo/messenger',
        isPrivate: true,
        defaultBranch: 'main',
        htmlUrl: 'https://github.com/octo/messenger',
      },
    ]);

    const created = await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      repository: {
        id: REPOSITORY_ID,
        fullName: 'octo/messenger',
        isPrivate: true,
        defaultBranch: 'main',
        htmlUrl: 'https://github.com/octo/messenger',
      },
      channelId: project.channelId,
      autoTransitions: {
        openedStatusId: project.openedStatusId,
        mergedStatusId: project.doneStatusId,
        closedStatusId: null,
      },
    });
    expect(created.body.createdAt).toEqual(expect.any(String));
    expect(created.body.updatedAt).toEqual(expect.any(String));
    const [connection] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(connection).toMatchObject({
      installationId: INSTALLATION_ID,
      repositoryId: REPOSITORY_ID,
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: true,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
      channelId: project.channelId,
      openedStatusId: project.openedStatusId,
      mergedStatusId: project.doneStatusId,
      closedStatusId: null,
      createdBy: adminId,
    });

    const duplicate = await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(409);
    expect(duplicate.body.errorCode).toBe('github_already_connected');

    const otherProject = await createProject();
    const taken = await signedIn()
      .post(`${otherProject.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: otherProject.channelId,
      })
      .expect(409);
    expect(taken.body.errorCode).toBe('github_repository_taken');

    const updated = await signedIn()
      .patch(`${project.github}/connection`)
      .send({
        autoTransitions: {
          openedStatusId: null,
          closedStatusId: project.openedStatusId,
        },
      })
      .expect(200);
    expect(updated.body.autoTransitions).toEqual({
      openedStatusId: null,
      mergedStatusId: project.doneStatusId,
      closedStatusId: project.openedStatusId,
    });

    const badStatus = await signedIn()
      .patch(`${project.github}/connection`)
      .send({ autoTransitions: { mergedStatusId: randomUUID() } })
      .expect(400);
    expect(badStatus.body.statusCode).toBe(400);
    const badChannel = await signedIn()
      .patch(`${project.github}/connection`)
      .send({ channelId: randomUUID() })
      .expect(400);
    expect(badChannel.body.statusCode).toBe(400);

    await addDeveloper(project);
    await signedIn(developerCookie).get(project.github).expect(403);
    await signedIn(developerCookie)
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(403);
    await signedIn(outsiderCookie).get(project.github).expect(404);

    await signedIn().delete(`${project.github}/connection`).expect(204);
    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body.connection).toBeNull();
    const [row] = await db
      .select({ id: githubConnections.id })
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(row).toBeUndefined();

    const again = await signedIn()
      .delete(`${project.github}/connection`)
      .expect(404);
    expect(again.body.errorCode).toBe('github_not_connected');
  });

  it('refreshes an expired access token with the rotating refresh token before a GitHub call', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());

    await db
      .update(userGithubAccounts)
      .set({ accessTokenExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(userGithubAccounts.userId, adminId));
    const { calls } = mockGithub(
      defaultHandlerWithRepos([repositoryBody()], {
        tokenResponse: () => jsonResponse(tokenBody(ACCESS_NEW, REFRESH_NEW)),
      }),
    );

    const repositories = await signedIn()
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(200);
    expect(repositories.body).toHaveLength(1);

    const refreshCall = calls.find((call) => call.url === TOKEN_URL)!;
    const refreshBody = new URLSearchParams(refreshCall.init.body as string);
    expect(refreshBody.get('grant_type')).toBe('refresh_token');
    expect(refreshBody.get('refresh_token')).toBe(REFRESH_OLD);
    const reposCall = calls.find((call) =>
      call.url.includes('/user/installations/'),
    )!;
    expect(reposCall.init.headers).toMatchObject({
      Authorization: `Bearer ${ACCESS_NEW}`,
    });

    const [account] = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, adminId));
    const cipher = app.get(GithubTokenCipher);
    expect(cipher.decrypt(account.accessTokenEncrypted!)).toBe(ACCESS_NEW);
    expect(cipher.decrypt(account.refreshTokenEncrypted!)).toBe(REFRESH_NEW);
    expect(account.accessTokenEncrypted).not.toContain(ACCESS_NEW);
  });

  it('clears stored tokens when the refresh token is rejected', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    await db
      .update(userGithubAccounts)
      .set({ accessTokenExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(userGithubAccounts.userId, adminId));
    mockGithub(
      defaultHandlerWithRepos([], {
        tokenResponse: () => jsonResponse({ error: 'bad_refresh_token' }),
      }),
    );

    const response = await signedIn()
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(403);
    expect(response.body.errorCode).toBe('github_authorization_required');
    const [account] = await db
      .select()
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, adminId));
    expect(account).toMatchObject({
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
      accessTokenExpiresAt: null,
      refreshTokenExpiresAt: null,
      tokenUpdatedAt: null,
    });
    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body.viewer).toEqual({ githubLogin: null });
  });

  it('refreshes only once when two requests find the same expired access token', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    await db
      .update(userGithubAccounts)
      .set({ accessTokenExpiresAt: new Date(Date.now() - 1000) })
      .where(eq(userGithubAccounts.userId, adminId));
    const { calls } = mockGithub(
      defaultHandlerWithRepos([repositoryBody()], {
        tokenResponse: () => jsonResponse(tokenBody(ACCESS_NEW, REFRESH_NEW)),
      }),
    );

    const [first, second] = await Promise.all([
      signedIn().get(
        `${project.github}/installations/${INSTALLATION_ID}/repositories`,
      ),
      signedIn().get(
        `${project.github}/installations/${INSTALLATION_ID}/repositories`,
      ),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(calls.filter((call) => call.url === TOKEN_URL)).toHaveLength(1);
    const reposCalls = calls.filter((call) =>
      call.url.includes('/user/installations/'),
    );
    expect(reposCalls).toHaveLength(2);
    for (const call of reposCalls) {
      expect(call.init.headers).toMatchObject({
        Authorization: `Bearer ${ACCESS_NEW}`,
      });
    }
  });

  it('clears a GitHub auto-transition when its board column is deleted', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    mockGithub(defaultHandlerWithRepos());
    await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);

    await signedIn()
      .delete(`${project.board}/columns/${project.openedStatusId}`)
      .expect(204);

    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body.connection.autoTransitions).toEqual({
      openedStatusId: null,
      mergedStatusId: project.doneStatusId,
      closedStatusId: null,
    });
  });

  it('maps GitHub failures and missing configuration to the contract errors', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    mockGithub(defaultHandlerWithRepos([], { reposStatus: 404 }));
    const notFound = await signedIn()
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(404);
    expect(notFound.body.errorCode).toBe('github_installation_not_found');

    mockGithub(defaultHandlerWithRepos([], { reposStatus: 500 }));
    const unavailable = await signedIn()
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(503);
    expect(unavailable.body.errorCode).toBe('github_unavailable');

    const config = app.get<ConfigService<Env, true>>(ConfigService);
    const originalGet = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation(((
      key: string,
      ...rest: unknown[]
    ) =>
      key === 'GITHUB_APP_SLUG'
        ? undefined
        : (originalGet as (...args: unknown[]) => unknown)(
            key,
            ...rest,
          )) as ConfigService<Env, true>['get']);
    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body).toMatchObject({
      configured: false,
      installUrl: null,
    });
    const disabled = await signedIn()
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(503);
    expect(disabled.body.errorCode).toBe('github_not_configured');
  });

  describe('validation and contract', () => {
    it('GET settings answers 400 for invalid ids', async () => {
      await signedIn()
        .get('/api/workspaces/dev-team/projects/x/github')
        .expect(400);
    });

    it('GET installation repositories answers 400 for a non-numeric installation id', async () => {
      const project = await createProject();
      await signedIn()
        .get(`${project.github}/installations/not-a-number/repositories`)
        .expect(400);
    });

    it('POST connection validates required fields and numeric ids', async () => {
      const project = await createProject();
      const empty = await signedIn()
        .post(`${project.github}/connection`)
        .send({})
        .expect(400);
      expect(empty.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [
          { path: 'installationId', code: 'invalid_type' },
          { path: 'repositoryId', code: 'invalid_type' },
          { path: 'channelId', code: 'invalid_type' },
        ],
      });
      const invalid = await signedIn()
        .post(`${project.github}/connection`)
        .send({
          installationId: INSTALLATION_ID,
          repositoryId: 'owner/repo',
          channelId: project.channelId,
        })
        .expect(400);
      expect(invalid.body.errors[0]).toMatchObject({ path: 'repositoryId' });
    });

    it('PATCH connection validates that a field is given', async () => {
      const project = await createProject();
      const response = await signedIn()
        .patch(`${project.github}/connection`)
        .send({})
        .expect(400);
      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: '', code: 'custom' }],
      });
      await signedIn()
        .patch(`${project.github}/connection`)
        .send({ autoTransitions: {} })
        .expect(400);
    });

    it('task pull request endpoints keep their contract validation and 501 until KAN-138', async () => {
      const taskPrs = `/api/workspaces/0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b/projects/3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f/tasks/6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c/pull-requests`;
      await signedIn().get(taskPrs).expect(501);
      const empty = await signedIn().post(taskPrs).send({}).expect(400);
      expect(empty.body.errors[0]).toMatchObject({ path: 'url' });
      await signedIn()
        .post(taskPrs)
        .send({ url: 'https://github.com/owner/repo/pull/123' })
        .expect(501);
      await signedIn().delete(`${taskPrs}/not-a-uuid`).expect(400);
      await signedIn()
        .delete(`${taskPrs}/7c6b5a49-3827-4a1b-9c0d-8e7f6a5b4c3d`)
        .expect(501);
    });

    it('auth link callback answers oauth_failed without state', async () => {
      const response = await signedIn()
        .get('/api/auth/github/link/callback')
        .expect(302);
      expect(response.headers.location).toBe(
        `${FRONTEND}/?github=oauth_failed`,
      );
    });

    it.each([
      ['post', (base: string) => `${base}/connection`],
      ['patch', (base: string) => `${base}/connection`],
      ['delete', (base: string) => `${base}/connection`],
    ] as const)(
      '%s connection rejects a foreign origin',
      async (method, path) => {
        const project = await createProject();
        await signedIn()
          [method](path(project.github))
          .set('Origin', 'https://evil.example')
          .set('Sec-Fetch-Site', 'cross-site')
          .expect(403);
      },
    );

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
        doc.paths[
          '/api/workspaces/{id}/projects/{projectId}/github/connection'
        ];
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
      expect(
        doc.paths['/api/auth/github/link'].get.responses['302'],
      ).toBeDefined();
      expect(
        doc.paths['/api/auth/github/link/callback'].get.responses['302'],
      ).toBeDefined();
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
        ]),
      );
    });
  });
});
