import { createHmac, randomUUID } from 'node:crypto';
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
import type { UpdateGithubConnectionRequest } from './../src/github/github.schema.js';
import {
  githubChecks,
  githubConnections,
  githubPullRequests,
  githubWebhookDeliveries,
  taskPullRequests,
} from './../src/github/github.table.js';
import { projectMembers } from './../src/projects/projects.table.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { ConfigService } from '@nestjs/config';
import { RealtimeRooms } from './../src/realtime/realtime-rooms.js';
import { ProjectRoomsService } from './../src/realtime/project-rooms.js';

// KAN-139: connecting a GitHub repository to a project (ADR-0027) against
// real PostgreSQL, with GitHub mocked through global fetch. Every request to
// github.com is expected in the mock; tokens never leave the test process and
// are stored encrypted.

const FRONTEND = 'http://localhost:3000';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const USER_URL = 'https://api.github.com/user';
const INSTALLATION_ID = '123456789';
const REPOSITORY_ID = '987654322';
const ACCESS_OLD = 'ghu_old_access_never_leak';
const REFRESH_OLD = 'ghr_old_refresh_never_leak';
const ACCESS_NEW = 'ghu_new_access_never_leak';
const REFRESH_NEW = 'ghr_new_refresh_never_leak';
const CODE = 'one-time-code-never-leak';
const WEBHOOK_SECRET = 'test-github-webhook-secret';
const HEAD_SHA = 'a'.repeat(40);
const INSTALLATION_TOKEN = 'ghs_installation_token_never_leak';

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
  updatedAt = '2026-12-22T11:00:00Z',
) {
  return {
    id,
    full_name: fullName,
    private: isPrivate,
    default_branch: 'main',
    html_url: `https://github.com/${fullName}`,
    updated_at: updatedAt,
  };
}

type GithubHandler = (
  url: string,
  init: RequestInit,
  calls: GithubCall[],
) => Response | undefined | Promise<Response | undefined>;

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
      const response = await handler(url, init, calls);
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
    if (url.startsWith('https://api.github.com/user/installations?')) {
      return jsonResponse({
        total_count: 1,
        installations: [
          {
            id: Number(INSTALLATION_ID),
            account: { login: 'octocat', type: 'User' },
          },
        ],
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
    if (url === 'https://api.github.com/repos/octo/messenger') {
      return jsonResponse(repositoryBody());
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

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (workspaceIds.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
      workspaceIds.length = 0;
    }
    await db
      .delete(userGithubAccounts)
      .where(inArray(userGithubAccounts.userId, userIds));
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
      tasksPath: `${base}/tasks`,
    };
  }

  async function createTask(
    project: Awaited<ReturnType<typeof createProject>>,
    title: string,
  ) {
    const created = await signedIn()
      .post(project.tasksPath)
      .send({ title })
      .expect(201);
    return created.body as { id: string; key: string; status: { id: string } };
  }

  async function connectGithub(
    project: Awaited<ReturnType<typeof createProject>>,
  ): Promise<{ id: string; version: number }> {
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    mockGithub(defaultHandlerWithRepos());
    const created = await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    return created.body as { id: string; version: number };
  }

  async function patchGithubConnection(
    project: Awaited<ReturnType<typeof createProject>>,
    connection: { id: string; version: number },
    body: Omit<
      UpdateGithubConnectionRequest,
      'expectedConnectionId' | 'expectedVersion'
    >,
  ): Promise<{ id: string; version: number }> {
    const updated = await signedIn()
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: connection.id,
        expectedVersion: connection.version,
        ...body,
      })
      .expect(200);
    return updated.body as { id: string; version: number };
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

  function pullRequestPayload(
    action: string,
    overrides: {
      number?: number;
      title?: string;
      body?: string;
      headSha?: string;
      state?: 'open' | 'closed';
      merged?: boolean;
      updatedAt?: string;
      repository?: unknown;
    } = {},
  ) {
    const number = overrides.number ?? 55;
    const merged = overrides.merged ?? false;
    const state = overrides.state ?? (merged ? 'closed' : 'open');
    return {
      action,
      repository: overrides.repository ?? repositoryBody(),
      installation: { id: Number(INSTALLATION_ID) },
      pull_request: {
        number,
        title: overrides.title ?? 'Implement GIT-1',
        body: overrides.body ?? 'Closes GIT-1',
        html_url: `https://github.com/octo/messenger/pull/${number}`,
        state,
        draft: false,
        merged,
        head: { sha: overrides.headSha ?? HEAD_SHA },
        user: {
          login: 'octocat',
          avatar_url: 'https://avatars.githubusercontent.com/u/1',
        },
        created_at: '2026-12-22T10:00:00Z',
        updated_at: overrides.updatedAt ?? '2026-12-22T11:00:00Z',
        merged_at: merged ? '2026-12-22T12:00:00Z' : null,
        closed_at: state === 'closed' ? '2026-12-22T12:00:00Z' : null,
      },
    };
  }

  function currentPullRequestBody(
    state: 'open' | 'closed',
    options: {
      merged?: boolean;
      number?: number;
      updatedAt?: string;
    } = {},
  ) {
    const number = options.number ?? 55;
    const merged = options.merged ?? false;
    return {
      number,
      title: 'Implement GIT-1',
      body: 'Closes GIT-1',
      html_url: `https://github.com/octo/messenger/pull/${number}`,
      state,
      draft: false,
      merged,
      merged_at: merged ? '2026-12-22T12:00:00Z' : null,
      closed_at: state === 'closed' ? '2026-12-22T12:00:00Z' : null,
      created_at: '2026-12-22T10:00:00Z',
      updated_at: options.updatedAt ?? '2026-12-22T12:00:00Z',
      base: { repo: { id: Number(REPOSITORY_ID) } },
      head: { sha: HEAD_SHA },
      user: {
        login: 'octocat',
        avatar_url: 'https://avatars.githubusercontent.com/u/1',
      },
    };
  }

  function mockGithubWithCurrentPullRequest(
    body: ReturnType<typeof currentPullRequestBody>,
  ) {
    const base = defaultHandlerWithRepos();
    return mockGithub((url, init, calls) => {
      if (
        url ===
        `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`
      ) {
        return jsonResponse({
          token: INSTALLATION_TOKEN,
          expires_at: '2026-12-23T00:00:00Z',
        });
      }
      if (
        url ===
        `https://api.github.com/repos/octo/messenger/pulls/${body.number}`
      ) {
        return jsonResponse(body);
      }
      return base(url, init, calls);
    });
  }

  function sendWebhook(
    event: string,
    payload: unknown,
    options: {
      deliveryId?: string;
      secret?: string;
      signature?: string;
    } = {},
  ) {
    const raw = JSON.stringify(payload);
    const signature =
      options.signature ??
      `sha256=${createHmac('sha256', options.secret ?? WEBHOOK_SECRET)
        .update(raw)
        .digest('hex')}`;
    let req = request(app.getHttpServer())
      .post('/api/github/webhooks')
      .set('Content-Type', 'application/json')
      .set('X-GitHub-Event', event)
      .set('X-GitHub-Delivery', options.deliveryId ?? randomUUID());
    if (signature) req = req.set('X-Hub-Signature-256', signature);
    return req.send(raw);
  }

  it.each([
    ['get', '/api/workspaces/x/projects/x/github'],
    ['get', '/api/workspaces/x/projects/x/github/installations'],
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
    ['delete', '/api/auth/github/link'],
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
      viewer: { githubLogin: 'octocat', githubLinked: true, hasPassword: true },
      connection: null,
    });
    const installations = await signedIn()
      .get(`${project.github}/installations`)
      .expect(200);
    expect(installations.body).toEqual([
      {
        id: INSTALLATION_ID,
        accountLogin: 'octocat',
        accountType: 'User',
      },
    ]);
    const me = await signedIn().get('/api/auth/me').expect(200);
    expect(me.body.id).toBe(adminId);
  });

  it('unlinking a GitHub account keeps the project connection and the session', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    mockGithub(defaultHandlerWithRepos());
    const created = await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);

    const unlinked = await signedIn()
      .delete('/api/auth/github/link')
      .expect(204);
    expect(unlinked.text).toBe('');
    const rows = await db
      .select({ userId: userGithubAccounts.userId })
      .from(userGithubAccounts)
      .where(eq(userGithubAccounts.userId, adminId));
    expect(rows).toEqual([]);

    const me = await signedIn().get('/api/auth/me').expect(200);
    expect(me.body.id).toBe(adminId);
    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body).toMatchObject({
      viewer: { githubLogin: null, githubLinked: false, hasPassword: true },
      connection: { id: created.body.id },
    });
    const installations = await signedIn()
      .get(`${project.github}/installations`)
      .expect(403);
    expect(installations.body.errorCode).toBe('github_authorization_required');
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
        reopenedStatusId: project.openedStatusId,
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
      reopenedStatusId: project.openedStatusId,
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

    const createdConnection = created.body as {
      id: string;
      version: number;
    };
    expect(createdConnection.id).toEqual(expect.any(String));
    expect(createdConnection.version).toBe(1);
    const updated = await signedIn()
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: createdConnection.id,
        expectedVersion: createdConnection.version,
        autoTransitions: {
          openedStatusId: null,
          closedStatusId: project.openedStatusId,
        },
      })
      .expect(200);
    expect(updated.body).toMatchObject({
      id: createdConnection.id,
      version: 2,
      autoTransitions: {
        openedStatusId: null,
        reopenedStatusId: project.openedStatusId,
        mergedStatusId: project.doneStatusId,
        closedStatusId: project.openedStatusId,
      },
    });

    const badStatus = await signedIn()
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: createdConnection.id,
        expectedVersion: updated.body.version as number,
        autoTransitions: { mergedStatusId: randomUUID() },
      })
      .expect(400);
    expect(badStatus.body.statusCode).toBe(400);
    const badChannel = await signedIn()
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: createdConnection.id,
        expectedVersion: updated.body.version as number,
        channelId: randomUUID(),
      })
      .expect(400);
    expect(badChannel.body.statusCode).toBe(400);

    await addDeveloper(project);
    await signedIn(developerCookie).get(project.github).expect(403);
    await signedIn(developerCookie)
      .get(`${project.github}/installations`)
      .expect(403);
    await signedIn(developerCookie)
      .get(`${project.github}/installations/${INSTALLATION_ID}/repositories`)
      .expect(403);
    await signedIn(outsiderCookie).get(project.github).expect(404);
    await signedIn(outsiderCookie)
      .get(`${project.github}/installations`)
      .expect(404);

    await signedIn()
      .delete(`${project.github}/connection`)
      .query({
        expectedConnectionId: createdConnection.id,
        expectedVersion: updated.body.version as number,
      })
      .expect(204);
    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body.connection).toBeNull();
    const [row] = await db
      .select({ id: githubConnections.id })
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(row).toBeUndefined();

    const again = await signedIn()
      .delete(`${project.github}/connection`)
      .query({ expectedConnectionId: randomUUID(), expectedVersion: 1 })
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
    expect(settings.body.viewer).toEqual({
      githubLogin: null,
      githubLinked: true,
      hasPassword: true,
    });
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

  it('clears a GitHub auto-transition and bumps the connection version when its board column is deleted', async () => {
    const project = await createProject();
    await linkGithub(adminCookie, defaultHandlerWithRepos());
    mockGithub(defaultHandlerWithRepos());
    const created = await signedIn()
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
    expect(settings.body.connection).toMatchObject({
      id: created.body.id,
      version: created.body.version + 1,
      autoTransitions: {
        openedStatusId: null,
        reopenedStatusId: null,
        mergedStatusId: project.doneStatusId,
        closedStatusId: null,
      },
    });

    const staleDelete = await signedIn()
      .delete(`${project.github}/connection`)
      .query({
        expectedConnectionId: created.body.id,
        expectedVersion: created.body.version,
      })
      .expect(409);
    expect(staleDelete.body.errorCode).toBe('github_connection_conflict');

    const afterConflict = await signedIn().get(project.github).expect(200);
    expect(afterConflict.body.connection).toMatchObject({
      id: created.body.id,
      version: created.body.version + 1,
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

  describe('task pull requests and webhooks', () => {
    const taskPrsPath = (
      project: Awaited<ReturnType<typeof createProject>>,
      taskId: string,
    ) => `${project.tasksPath}/${taskId}/pull-requests`;

    it('manually links a PR by URL, rejects duplicates and unlinks it', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Manual link');
      const taskPrs = taskPrsPath(project, task.id);
      const base = defaultHandlerWithRepos();
      mockGithub((url, init, calls) => {
        if (
          url ===
          `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`
        ) {
          expect(init.body).toBe(
            JSON.stringify({ repository_ids: [Number(REPOSITORY_ID)] }),
          );
          return jsonResponse({
            token: INSTALLATION_TOKEN,
            expires_at: '2026-12-23T00:00:00Z',
          });
        }
        if (url === 'https://api.github.com/repos/octo/messenger') {
          return jsonResponse(repositoryBody());
        }
        if (url === 'https://api.github.com/repos/octo/messenger/pulls/77') {
          return jsonResponse({
            number: 77,
            title: 'Manual PR',
            body: 'Body',
            html_url: 'https://github.com/octo/messenger/pull/77',
            state: 'open',
            draft: false,
            merged: false,
            merged_at: null,
            closed_at: null,
            created_at: '2026-12-22T10:00:00Z',
            updated_at: '2026-12-22T10:00:00Z',
            base: { repo: { id: Number(REPOSITORY_ID) } },
            head: { sha: HEAD_SHA },
            user: {
              login: 'octocat',
              avatar_url: 'https://avatars.githubusercontent.com/u/1',
            },
          });
        }
        return base(url, init, calls);
      });

      const linked = await signedIn()
        .post(taskPrs)
        .send({ url: 'https://github.com/octo/messenger/pull/77' })
        .expect(201);
      expect(linked.body).toMatchObject({
        number: 77,
        title: 'Manual PR',
        url: 'https://github.com/octo/messenger/pull/77',
        state: 'open',
        isDraft: false,
        checks: null,
        repository: {
          id: REPOSITORY_ID,
          fullName: 'octo/messenger',
          isPrivate: true,
        },
        author: {
          login: 'octocat',
          avatarUrl: 'https://avatars.githubusercontent.com/u/1',
        },
      });
      const [prRow] = await db
        .select()
        .from(githubPullRequests)
        .where(
          eq(
            githubPullRequests.connectionId,
            (
              await db
                .select({ id: githubConnections.id })
                .from(githubConnections)
                .where(eq(githubConnections.projectId, project.projectId))
            )[0]!.id,
          ),
        );
      expect(prRow).toMatchObject({
        number: 77,
        headSha: HEAD_SHA,
        state: 'open',
      });
      const [linkRow] = await db
        .select()
        .from(taskPullRequests)
        .where(eq(taskPullRequests.taskId, task.id));
      expect(linkRow).toMatchObject({
        pullRequestId: prRow.id,
        source: 'manual',
      });

      const duplicate = await signedIn()
        .post(taskPrs)
        .send({ url: 'https://github.com/octo/messenger/pull/77' })
        .expect(409);
      expect(duplicate.body.errorCode).toBe(
        'github_pull_request_already_linked',
      );
      await signedIn()
        .post(taskPrs)
        .send({ url: 'https://github.com/octo/other/pull/77' })
        .expect(400)
        .expect((response) => {
          expect(response.body.errorCode).toBe(
            'github_pull_request_url_invalid',
          );
        });

      const listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.access).toBe('granted');
      expect(listed.body.pullRequests).toHaveLength(1);
      expect(listed.body.pullRequests[0].id).toBe(prRow.id);

      await signedIn().delete(`${taskPrs}/${prRow.id}`).expect(204);
      const afterUnlink = await signedIn().get(taskPrs).expect(200);
      expect(afterUnlink.body).toEqual({ access: 'granted', pullRequests: [] });
      const [dismissed] = await db
        .select()
        .from(taskPullRequests)
        .where(eq(taskPullRequests.id, linkRow.id));
      expect(dismissed.dismissedAt).toBeInstanceOf(Date);
      await signedIn().delete(`${taskPrs}/${prRow.id}`).expect(404);
    });

    it('links PRs from webhook text, moves statuses, is idempotent and keeps manual unlink', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Webhook task');
      const taskPrs = taskPrsPath(project, task.id);
      const deliveryId = randomUUID();

      const opened = pullRequestPayload('opened', {
        title: `Add feature for ${task.key}`,
        body: `Closes ${task.key}`,
      });
      await sendWebhook('pull_request', opened, { deliveryId }).expect(200);

      const [connection] = await db
        .select()
        .from(githubConnections)
        .where(eq(githubConnections.projectId, project.projectId));
      const [pr] = await db
        .select()
        .from(githubPullRequests)
        .where(eq(githubPullRequests.connectionId, connection.id));
      expect(pr).toMatchObject({
        number: 55,
        title: `Add feature for ${task.key}`,
        body: `Closes ${task.key}`,
        authorLogin: 'octocat',
        state: 'open',
        headSha: HEAD_SHA,
      });
      const [link] = await db
        .select()
        .from(taskPullRequests)
        .where(eq(taskPullRequests.taskId, task.id));
      expect(link).toMatchObject({
        pullRequestId: pr.id,
        source: 'auto',
        dismissedAt: null,
      });
      const moved = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(moved.body.status.id).toBe(project.openedStatusId);
      const history = await signedIn()
        .get(`${project.tasksPath}/${task.id}/history`)
        .expect(200);
      expect(history.body).toHaveLength(1);
      expect(history.body[0]).toMatchObject({
        field: 'status',
        author: null,
        oldValue: { id: expect.any(String), label: 'Нужно сделать' },
        newValue: { id: project.openedStatusId, label: 'На проверке' },
      });

      const listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.access).toBe('granted');
      expect(listed.body.pullRequests[0]).toMatchObject({
        id: pr.id,
        number: 55,
        title: `Add feature for ${task.key}`,
        state: 'open',
      });

      // A redelivered webhook is a no-op.
      await sendWebhook('pull_request', opened, { deliveryId }).expect(200);
      const deliveries = await db
        .select()
        .from(githubWebhookDeliveries)
        .where(eq(githubWebhookDeliveries.deliveryId, deliveryId));
      expect(deliveries).toHaveLength(1);
      expect(
        await db
          .select()
          .from(githubPullRequests)
          .where(eq(githubPullRequests.connectionId, connection.id)),
      ).toHaveLength(1);
      const historyAfterRetry = await signedIn()
        .get(`${project.tasksPath}/${task.id}/history`)
        .expect(200);
      expect(historyAfterRetry.body).toHaveLength(1);

      // Merge moves the task to "Готово".
      mockGithubWithCurrentPullRequest(
        currentPullRequestBody('closed', {
          merged: true,
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      );
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title: `Add feature for ${task.key}`,
          body: `Closes ${task.key}`,
          state: 'closed',
          merged: true,
        }),
      ).expect(200);
      const merged = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(merged.body.status.id).toBe(project.doneStatusId);
      const historyMerged = await signedIn()
        .get(`${project.tasksPath}/${task.id}/history`)
        .expect(200);
      expect(historyMerged.body).toHaveLength(2);
      expect(historyMerged.body[1]).toMatchObject({
        field: 'status',
        author: null,
        newValue: { id: project.doneStatusId, label: 'Готово' },
      });

      // Unlinking remembers the dismissal: an edited webhook does not restore it.
      const base = defaultGithubHandler({
        repositories: [repositoryBody()],
      });
      mockGithub((url, init, calls) => {
        if (url === 'https://api.github.com/repos/octo/messenger') {
          return jsonResponse(repositoryBody());
        }
        return base(url, init, calls);
      });
      await signedIn().delete(`${taskPrs}/${pr.id}`).expect(204);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('edited', {
          title: `Add feature for ${task.key}`,
          body: `Closes ${task.key}`,
        }),
      ).expect(200);
      const afterEdit = await signedIn().get(taskPrs).expect(200);
      expect(afterEdit.body.pullRequests).toEqual([]);
      const [stillDismissed] = await db
        .select()
        .from(taskPullRequests)
        .where(eq(taskPullRequests.id, link.id));
      expect(stillDismissed.dismissedAt).toBeInstanceOf(Date);

      // A manual link restores the dismissed pair without creating a new PR.
      await signedIn()
        .post(taskPrs)
        .send({ url: 'https://github.com/octo/messenger/pull/55' })
        .expect(201);
      const restored = await signedIn().get(taskPrs).expect(200);
      expect(restored.body.pullRequests).toHaveLength(1);
      expect(
        await db
          .select()
          .from(githubPullRequests)
          .where(eq(githubPullRequests.connectionId, connection.id)),
      ).toHaveLength(1);
    });

    it('moves a task on a PR reopened using the separate reopened transition', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      await patchGithubConnection(project, connection, {
        autoTransitions: {
          openedStatusId: null,
          reopenedStatusId: project.doneStatusId,
        },
      });
      const task = await createTask(project, 'Reopened PR');
      const title = `Reopened ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          number: 57,
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      ).expect(200);
      const afterOpened = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(afterOpened.body.status.id).not.toBe(project.doneStatusId);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('reopened', {
          number: 57,
          title,
          body: '',
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);
      const reopened = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(reopened.body.status.id).toBe(project.doneStatusId);
    });

    it('moves a task on a PR closed without merge when that transition is configured', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      await patchGithubConnection(project, connection, {
        autoTransitions: { closedStatusId: project.openedStatusId },
      });
      const task = await createTask(project, 'Closed without merge');
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          number: 56,
          title: `Work ${task.key}`,
          body: `Refs ${task.key}`,
          state: 'closed',
          merged: false,
        }),
      ).expect(200);
      const updated = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(updated.body.status.id).toBe(project.openedStatusId);
    });

    it('aggregates check suites and statuses per head commit and resets on a new commit', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Checks task');
      const taskPrs = taskPrsPath(project, task.id);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', { title: `Checks ${task.key}`, body: '' }),
      ).expect(200);

      const suite = (status: string, conclusion: string | null) => ({
        action: status === 'completed' ? 'completed' : 'requested',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 7001,
          head_sha: HEAD_SHA,
          status,
          conclusion,
          updated_at: '2026-12-22T12:00:00Z',
        },
      });
      await sendWebhook('check_suite', suite('in_progress', null)).expect(200);
      let listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.pullRequests[0].checks).toMatchObject({
        state: 'pending',
        total: 1,
        passed: 0,
        failed: 0,
        pending: 1,
      });

      await sendWebhook('check_suite', suite('completed', 'success')).expect(
        200,
      );
      await sendWebhook('status', {
        id: 9101,
        repository: { id: Number(REPOSITORY_ID) },
        sha: HEAD_SHA,
        context: 'ci/lint',
        state: 'pending',
        updated_at: '2026-12-22T12:00:01Z',
      }).expect(200);
      listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.pullRequests[0].checks).toMatchObject({
        state: 'pending',
        total: 2,
        passed: 1,
        failed: 0,
        pending: 1,
      });

      await sendWebhook('status', {
        id: 9102,
        repository: { id: Number(REPOSITORY_ID) },
        sha: HEAD_SHA,
        context: 'ci/lint',
        state: 'success',
        updated_at: '2026-12-22T12:00:02Z',
      }).expect(200);
      listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.pullRequests[0].checks).toMatchObject({
        state: 'success',
        total: 2,
        passed: 2,
        failed: 0,
        pending: 0,
      });
      // An older status delivery cannot revert the newer success.
      await sendWebhook('status', {
        id: 9100,
        repository: { id: Number(REPOSITORY_ID) },
        sha: HEAD_SHA,
        context: 'ci/lint',
        state: 'pending',
        updated_at: '2026-12-22T12:00:00Z',
      }).expect(200);
      listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.pullRequests[0].checks).toMatchObject({
        state: 'success',
        total: 2,
        passed: 2,
        failed: 0,
        pending: 0,
      });
      const checks = await db
        .select()
        .from(githubChecks)
        .where(eq(githubChecks.headSha, HEAD_SHA));
      expect(checks).toHaveLength(2);

      const newHead = 'b'.repeat(40);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('synchronize', {
          title: `Checks ${task.key}`,
          body: '',
          headSha: newHead,
        }),
      ).expect(200);
      listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.pullRequests[0]).toMatchObject({
        checks: null,
      });
    });

    it('requires a valid signature and ignores ping and unsupported events', async () => {
      const payload = { zen: 'Keep it logically awesome.' };
      await sendWebhook('ping', payload, { signature: '' }).expect(401);
      const invalid = await sendWebhook('ping', payload, {
        signature: 'sha256=' + '0'.repeat(64),
      }).expect(401);
      expect(invalid.body.statusCode).toBe(401);

      await sendWebhook('ping', payload).expect(200);
      await sendWebhook('issues', payload).expect(200);
      // A PR body up to 65k characters can make the full JSON bigger than the
      // old 100 KB Express default.
      await sendWebhook('ping', { zen: 'x'.repeat(150_000) }).expect(200);
      expect(
        await db
          .select()
          .from(githubWebhookDeliveries)
          .where(eq(githubWebhookDeliveries.event, 'ping')),
      ).toEqual([]);
    });

    it('does not expose private PR details to a user without GitHub access', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Private PR');
      const taskPrs = taskPrsPath(project, task.id);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title: `Secret ${task.key}`,
          body: '',
        }),
      ).expect(200);
      await addDeveloper(project);

      // Developer has no linked GitHub account.
      const noLink = await signedIn(developerCookie).get(taskPrs).expect(200);
      expect(noLink.body).toEqual({
        access: 'github_not_linked',
        pullRequests: [],
      });
      const wrongName = await signedIn(developerCookie)
        .post(taskPrs)
        .send({ url: 'https://github.com/someone/else/pull/55' })
        .expect(403);
      expect(wrongName.body.errorCode).toBe('github_authorization_required');

      // Linked but no access to this private repository.
      const linkBase = defaultHandlerWithRepos();
      await linkGithub(developerCookie, (url, init, calls) => {
        if (url === USER_URL) {
          return jsonResponse({
            id: 222222222,
            login: 'dev-user',
            name: 'Dev User',
          });
        }
        return linkBase(url, init, calls);
      });
      const helper = defaultGithubHandler({ repositories: [repositoryBody()] });
      mockGithub((url, init, calls) => {
        if (url === 'https://api.github.com/repos/octo/messenger') {
          return jsonResponse({}, 404);
        }
        return helper(url, init, calls);
      });
      const denied = await signedIn(developerCookie).get(taskPrs).expect(200);
      expect(denied.body).toEqual({
        access: 'repository_access_denied',
        pullRequests: [],
      });
      const deniedLink = await signedIn(developerCookie)
        .post(taskPrs)
        .send({ url: 'https://github.com/octo/messenger/pull/55' })
        .expect(403);
      expect(deniedLink.body.errorCode).toBe('github_repository_access_denied');
    });

    it('updates visibility/name from repository events and gates private data', async () => {
      const project = await createProject();
      await linkGithub(
        adminCookie,
        defaultHandlerWithRepos([
          repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
        ]),
      );
      mockGithub(
        defaultHandlerWithRepos([
          repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
        ]),
      );
      await signedIn()
        .post(`${project.github}/connection`)
        .send({
          installationId: INSTALLATION_ID,
          repositoryId: REPOSITORY_ID,
          channelId: project.channelId,
        })
        .expect(201);
      const task = await createTask(project, 'Visibility PR');
      const taskPrs = taskPrsPath(project, task.id);
      const publicPr = {
        ...pullRequestPayload('opened', {
          title: `Public ${task.key}`,
          body: '',
        }),
        repository: repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
      };
      await sendWebhook('pull_request', publicPr).expect(200);
      await addDeveloper(project);

      const publicRead = await signedIn(developerCookie)
        .get(taskPrs)
        .expect(200);
      expect(publicRead.body.access).toBe('granted');
      expect(publicRead.body.pullRequests).toHaveLength(1);

      await sendWebhook('repository', {
        action: 'privatized',
        repository: repositoryBody(REPOSITORY_ID, 'octo/messenger', true),
      }).expect(200);
      const denied = await signedIn(developerCookie).get(taskPrs).expect(200);
      expect(denied.body).toEqual({
        access: 'github_not_linked',
        pullRequests: [],
      });
      const settingsPrivate = await signedIn().get(project.github).expect(200);
      expect(settingsPrivate.body.connection.repository).toMatchObject({
        fullName: 'octo/messenger',
        isPrivate: true,
      });

      await sendWebhook('repository', {
        action: 'renamed',
        repository: repositoryBody(REPOSITORY_ID, 'octo/renamed', true),
      }).expect(200);
      const base = defaultHandlerWithRepos([
        repositoryBody(REPOSITORY_ID, 'octo/renamed', true),
      ]);
      mockGithub((url, init, calls) => {
        if (url === 'https://api.github.com/repos/octo/renamed') {
          return jsonResponse(
            repositoryBody(REPOSITORY_ID, 'octo/renamed', true),
          );
        }
        return base(url, init, calls);
      });
      const renamed = await signedIn().get(taskPrs).expect(200);
      expect(renamed.body.access).toBe('granted');
      expect(renamed.body.pullRequests[0].repository.fullName).toBe(
        'octo/renamed',
      );
    });

    it('recomputes checks that arrived before the synchronize event', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Checks before sync');
      const taskPrs = taskPrsPath(project, task.id);
      const nextHead = 'c'.repeat(40);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', { title: `Checks ${task.key}`, body: '' }),
      ).expect(200);
      await sendWebhook('check_suite', {
        action: 'completed',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 7100,
          head_sha: nextHead,
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-22T12:00:00Z',
        },
      }).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('synchronize', {
          title: `Checks ${task.key}`,
          body: '',
          headSha: nextHead,
        }),
      ).expect(200);
      const listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.pullRequests[0].checks).toMatchObject({
        state: 'success',
        total: 1,
        passed: 1,
        pending: 0,
      });
    });

    it('ignores stale pull_request deliveries after a newer merge', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Stale event');
      const opened = pullRequestPayload('opened', {
        title: `Stale ${task.key}`,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      });
      await sendWebhook('pull_request', opened).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title: `Stale ${task.key}`,
          body: '',
          state: 'closed',
          merged: true,
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);
      await sendWebhook('pull_request', opened).expect(200);
      const taskNow = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(taskNow.body.status.id).toBe(project.doneStatusId);
      const taskPrs = taskPrsPath(project, task.id);
      const listed = await signedIn().get(taskPrs).expect(200);
      expect(listed.body.pullRequests[0].state).toBe('merged');
    });

    it('applies a delayed reopened transition after a newer synchronize', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      await patchGithubConnection(project, connection, {
        autoTransitions: {
          openedStatusId: null,
          reopenedStatusId: project.doneStatusId,
        },
      });
      const task = await createTask(project, 'Delayed reopened');
      const title = `Delayed reopened ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title,
          body: '',
          state: 'closed',
          merged: false,
          updatedAt: '2026-12-22T11:30:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('synchronize', {
          title,
          body: '',
          state: 'open',
          merged: false,
          updatedAt: '2026-12-22T12:00:01Z',
        }),
      ).expect(200);
      const beforeReopened = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(beforeReopened.body.status.id).not.toBe(project.doneStatusId);

      await sendWebhook(
        'pull_request',
        pullRequestPayload('reopened', {
          title,
          body: '',
          state: 'open',
          merged: false,
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);

      const taskNow = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(taskNow.body.status.id).toBe(project.doneStatusId);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const rootId = page.body.messages[0].id as string;
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${rootId}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [
          `PR по задаче ${task.key}: закрыт без merge.`,
          `PR по задаче ${task.key}: переоткрыт.`,
        ],
      );
    });

    it('notifies a second reopen after an edit closed the PR without a closed webhook', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      await patchGithubConnection(project, connection, {
        autoTransitions: {
          openedStatusId: null,
          reopenedStatusId: project.doneStatusId,
        },
      });
      const task = await createTask(project, 'Reopen after edit-only close');
      const title = `Reopen after edit ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title,
          body: '',
          state: 'closed',
          merged: false,
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('reopened', {
          title,
          body: '',
          state: 'open',
          merged: false,
          updatedAt: '2026-12-22T12:00:01Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('edited', {
          title,
          body: 'edited after close',
          state: 'closed',
          merged: false,
          updatedAt: '2026-12-22T12:00:02Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('reopened', {
          title,
          body: 'edited after close',
          state: 'open',
          merged: false,
          updatedAt: '2026-12-22T12:00:03Z',
        }),
      ).expect(200);

      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const rootId = page.body.messages[0].id as string;
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${rootId}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [
          `PR по задаче ${task.key}: закрыт без merge.`,
          `PR по задаче ${task.key}: переоткрыт.`,
          `PR по задаче ${task.key}: переоткрыт.`,
        ],
      );
    });

    it('applies a delayed closed-without-merge transition after a newer edit', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      await patchGithubConnection(project, connection, {
        autoTransitions: {
          openedStatusId: null,
          closedStatusId: project.doneStatusId,
        },
      });
      const task = await createTask(project, 'Delayed closed');
      const title = `Delayed closed ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('edited', {
          title,
          body: '',
          state: 'closed',
          merged: false,
          updatedAt: '2026-12-22T12:00:01Z',
        }),
      ).expect(200);
      const beforeClosed = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(beforeClosed.body.status.id).not.toBe(project.doneStatusId);

      const delayedClosed = pullRequestPayload('closed', {
        title,
        body: '',
        state: 'closed',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      });
      const delayedDeliveryId = randomUUID();
      await sendWebhook('pull_request', delayedClosed, {
        deliveryId: delayedDeliveryId,
      }).expect(200);
      // A redelivery of the same webhook keeps X-GitHub-Delivery and must not
      // repeat the message.
      await sendWebhook('pull_request', delayedClosed, {
        deliveryId: delayedDeliveryId,
      }).expect(200);

      const taskNow = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(taskNow.body.status.id).toBe(project.doneStatusId);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const rootId = page.body.messages[0].id as string;
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${rootId}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [`PR по задаче ${task.key}: закрыт без merge.`],
      );
    });

    it('processes a second reopen with the same updated_at while close is delayed', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      await patchGithubConnection(project, connection, {
        autoTransitions: {
          openedStatusId: null,
          reopenedStatusId: project.doneStatusId,
        },
      });
      const task = await createTask(project, 'Same-time reopen');
      const title = `Same-time reopen ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('reopened', {
          title,
          body: '',
          state: 'open',
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);
      // The task moves back manually, then the PR is closed and opened again
      // within the same second while the intermediate `closed` is delayed.
      await signedIn()
        .patch(`${project.tasksPath}/${task.id}`)
        .send({ statusId: task.status.id })
        .expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('reopened', {
          title,
          body: '',
          state: 'open',
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);

      const taskNow = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(taskNow.body.status.id).toBe(project.doneStatusId);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const rootId = page.body.messages[0].id as string;
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${rootId}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [
          `PR по задаче ${task.key}: переоткрыт.`,
          `PR по задаче ${task.key}: переоткрыт.`,
        ],
      );
    });

    it('processes a second close with the same updated_at while reopen is delayed', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      await patchGithubConnection(project, connection, {
        autoTransitions: {
          openedStatusId: null,
          closedStatusId: project.doneStatusId,
        },
      });
      const task = await createTask(project, 'Same-time close');
      const title = `Same-time close ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title,
          body: '',
          state: 'closed',
          merged: false,
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);
      // The task moves back manually, then the PR is opened and closed again
      // within the same second while the intermediate `reopened` is delayed.
      await signedIn()
        .patch(`${project.tasksPath}/${task.id}`)
        .send({ statusId: task.status.id })
        .expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title,
          body: '',
          state: 'closed',
          merged: false,
          updatedAt: '2026-12-22T12:00:00Z',
        }),
      ).expect(200);

      const taskNow = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(taskNow.body.status.id).toBe(project.doneStatusId);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const rootId = page.body.messages[0].id as string;
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${rootId}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [
          `PR по задаче ${task.key}: закрыт без merge.`,
          `PR по задаче ${task.key}: закрыт без merge.`,
        ],
      );
    });

    it('processes a late merge webhook even after a newer edit snapshot', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Late merge');
      const title = `Late ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('edited', {
          title,
          body: '',
          state: 'closed',
          merged: true,
          updatedAt: '2026-12-22T12:00:02Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title,
          body: '',
          state: 'closed',
          merged: true,
          updatedAt: '2026-12-22T12:00:01Z',
        }),
      ).expect(200);
      const taskNow = await signedIn()
        .get(`${project.tasksPath}/${task.id}`)
        .expect(200);
      expect(taskNow.body.status.id).toBe(project.doneStatusId);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const texts = (page.body.messages as Array<{ text: string }>).map(
        (message) => message.text,
      );
      expect(texts).toContain(`PR по задаче ${task.key} влит.`);
    });

    it('refetches every linked task when a PR event makes the repository private', async () => {
      const project = await createProject();
      const publicRepository = repositoryBody(
        REPOSITORY_ID,
        'octo/messenger',
        false,
        '2026-12-22T11:00:00Z',
      );
      await linkGithub(
        adminCookie,
        defaultHandlerWithRepos([publicRepository]),
      );
      mockGithub(defaultHandlerWithRepos([publicRepository]));
      await signedIn()
        .post(`${project.github}/connection`)
        .send({
          installationId: INSTALLATION_ID,
          repositoryId: REPOSITORY_ID,
          channelId: project.channelId,
        })
        .expect(201);
      const first = await createTask(project, 'Public PR one');
      const second = await createTask(project, 'Public PR two');
      const openPublic = (number: number, title: string) =>
        pullRequestPayload('opened', {
          number,
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:00Z',
          repository: publicRepository,
        });
      await sendWebhook(
        'pull_request',
        openPublic(51, `PR ${first.key}`),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        openPublic(52, `PR ${second.key}`),
      ).expect(200);
      const rooms = app.get(ProjectRoomsService);
      const emit = vi.spyOn(rooms, 'emitGithubPullRequestsUpdated');

      await sendWebhook(
        'pull_request',
        pullRequestPayload('edited', {
          number: 51,
          title: `PR ${first.key}`,
          body: '',
          updatedAt: '2026-12-22T11:00:01Z',
          repository: repositoryBody(
            REPOSITORY_ID,
            'octo/messenger',
            true,
            '2026-12-22T11:00:01Z',
          ),
        }),
      ).expect(200);

      expect(emit).toHaveBeenCalledTimes(1);
      expect([...(emit.mock.calls[0][1] as readonly string[])].sort()).toEqual(
        [first.id, second.id].sort(),
      );
    });

    it('refetches every linked task when a check event makes the repository private', async () => {
      const project = await createProject();
      const publicRepository = repositoryBody(
        REPOSITORY_ID,
        'octo/messenger',
        false,
        '2026-12-22T11:00:00Z',
      );
      await linkGithub(
        adminCookie,
        defaultHandlerWithRepos([publicRepository]),
      );
      mockGithub(defaultHandlerWithRepos([publicRepository]));
      await signedIn()
        .post(`${project.github}/connection`)
        .send({
          installationId: INSTALLATION_ID,
          repositoryId: REPOSITORY_ID,
          channelId: project.channelId,
        })
        .expect(201);
      const first = await createTask(project, 'Check private one');
      const second = await createTask(project, 'Check private two');
      for (const [number, task] of [
        [51, first],
        [52, second],
      ] as const) {
        await sendWebhook(
          'pull_request',
          pullRequestPayload('opened', {
            number,
            title: `PR ${task.key}`,
            body: '',
            updatedAt: '2026-12-22T11:00:00Z',
            repository: publicRepository,
          }),
        ).expect(200);
      }
      const rooms = app.get(ProjectRoomsService);
      const emit = vi.spyOn(rooms, 'emitGithubPullRequestsUpdated');

      await sendWebhook('check_suite', {
        action: 'completed',
        repository: repositoryBody(
          REPOSITORY_ID,
          'octo/messenger',
          true,
          '2026-12-22T11:00:01Z',
        ),
        check_suite: {
          id: 8400,
          head_sha: 'f'.repeat(40),
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-22T11:00:01Z',
        },
      }).expect(200);

      expect(emit).toHaveBeenCalledTimes(1);
      expect([...(emit.mock.calls[0][1] as readonly string[])].sort()).toEqual(
        [first.id, second.id].sort(),
      );
    });

    it('posts a later failed CI result on the same head into the thread', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'CI failure after success');
      const title = `CI ${task.key}`;
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', { title, body: '' }),
      ).expect(200);
      await sendWebhook('check_suite', {
        action: 'completed',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 8300,
          head_sha: HEAD_SHA,
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-22T12:00:00Z',
        },
      }).expect(200);
      await sendWebhook('check_suite', {
        action: 'completed',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 8301,
          head_sha: HEAD_SHA,
          status: 'completed',
          conclusion: 'failure',
          updated_at: '2026-12-22T12:00:01Z',
        },
      }).expect(200);
      // A redelivery of the same failed result does not add another message.
      await sendWebhook('check_suite', {
        action: 'completed',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 8301,
          head_sha: HEAD_SHA,
          status: 'completed',
          conclusion: 'failure',
          updated_at: '2026-12-22T12:00:02Z',
        },
      }).expect(200);
      // A second success on the same commit must not repeat the first success.
      await sendWebhook('check_suite', {
        action: 'completed',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 8301,
          head_sha: HEAD_SHA,
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-22T12:00:03Z',
        },
      }).expect(200);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const root = page.body.messages[0];
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${root.id}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [
          `Проверки PR по задаче ${task.key} завершены.`,
          `Проверки PR по задаче ${task.key} не пройдены.`,
        ],
      );
    });

    it('does not let stale public PR or check payloads reopen a privatized repository', async () => {
      const project = await createProject();
      const publicRepo = repositoryBody(REPOSITORY_ID, 'octo/messenger', false);
      await linkGithub(adminCookie, defaultHandlerWithRepos([publicRepo]));
      mockGithub(defaultHandlerWithRepos([publicRepo]));
      await signedIn()
        .post(`${project.github}/connection`)
        .send({
          installationId: INSTALLATION_ID,
          repositoryId: REPOSITORY_ID,
          channelId: project.channelId,
        })
        .expect(201);
      const task = await createTask(project, 'Privacy order');
      const title = `Leaked ${task.key}`;
      await sendWebhook('repository', {
        action: 'privatized',
        repository: repositoryBody(REPOSITORY_ID, 'octo/messenger', true),
      }).expect(200);
      const staleOpen = pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      });
      await sendWebhook('pull_request', {
        ...staleOpen,
        repository: publicRepo,
      }).expect(200);
      await sendWebhook('check_suite', {
        action: 'completed',
        repository: publicRepo,
        check_suite: {
          id: 8400,
          head_sha: HEAD_SHA,
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-22T12:00:00Z',
        },
      }).expect(200);
      const settings = await signedIn().get(project.github).expect(200);
      expect(settings.body.connection.repository).toMatchObject({
        isPrivate: true,
      });
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      const root = page.body.messages[0];
      expect(root.text).toBe(`PR по задаче ${task.key} открыт.`);
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${root.id}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [`Проверки PR по задаче ${task.key} завершены.`],
      );
      expect(`${root.text}\n${thread.body.messages[0].text}`).not.toContain(
        title,
      );
    });

    it('removes auto links when a PR edit drops the key but keeps manual links', async () => {
      const project = await createProject();
      await connectGithub(project);
      const first = await createTask(project, 'First linked task');
      const second = await createTask(project, 'Second linked task');
      const firstPrs = taskPrsPath(project, first.id);
      const secondPrs = taskPrsPath(project, second.id);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title: `Work ${first.key}`,
          body: `Closes ${first.key}`,
        }),
      ).expect(200);
      expect(
        (await signedIn().get(firstPrs).expect(200)).body.pullRequests,
      ).toHaveLength(1);

      await sendWebhook(
        'pull_request',
        pullRequestPayload('edited', {
          title: 'Work changed',
          body: `Closes ${second.key}`,
        }),
      ).expect(200);
      expect(
        (await signedIn().get(firstPrs).expect(200)).body.pullRequests,
      ).toEqual([]);
      expect(
        (await signedIn().get(secondPrs).expect(200)).body.pullRequests,
      ).toHaveLength(1);

      await signedIn()
        .post(firstPrs)
        .send({ url: 'https://github.com/octo/messenger/pull/55' })
        .expect(201);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('edited', {
          title: 'Work changed again',
          body: `Closes ${second.key}`,
        }),
      ).expect(200);
      expect(
        (await signedIn().get(firstPrs).expect(200)).body.pullRequests,
      ).toHaveLength(1);
      expect(
        (await signedIn().get(secondPrs).expect(200)).body.pullRequests,
      ).toHaveLength(1);
    });

    it('clears stored tokens on github_app_authorization revoked', async () => {
      const revocationUser = await createUser('revocation');
      const linkBase = defaultHandlerWithRepos();
      await linkGithub(revocationUser.cookie, (url, init, calls) => {
        if (url === USER_URL) {
          return jsonResponse({
            id: 333333333,
            login: 'revoke-user',
            name: 'Revoke User',
          });
        }
        return linkBase(url, init, calls);
      });
      const project = await createProject(revocationUser.cookie);
      const linkedProject = await signedIn(revocationUser.cookie)
        .get(project.github)
        .expect(200);
      expect(linkedProject.body.viewer.githubLogin).toBe('revoke-user');

      await sendWebhook('github_app_authorization', {
        action: 'revoked',
        sender: { id: 333333333, login: 'revoke-user' },
      }).expect(200);
      const [account] = await db
        .select()
        .from(userGithubAccounts)
        .where(eq(userGithubAccounts.userId, revocationUser.id));
      expect(account).toMatchObject({
        accessTokenEncrypted: null,
        refreshTokenEncrypted: null,
        tokenUpdatedAt: null,
      });
      const after = await signedIn(revocationUser.cookie)
        .get(project.github)
        .expect(200);
      expect(after.body.viewer).toEqual({
        githubLogin: null,
        githubLinked: true,
        hasPassword: true,
      });
      await signedIn(revocationUser.cookie)
        .delete('/api/auth/github/link')
        .expect(204);
      const unlinked = await signedIn(revocationUser.cookie)
        .get(project.github)
        .expect(200);
      expect(unlinked.body.viewer).toEqual({
        githubLogin: null,
        githubLinked: false,
        hasPassword: true,
      });
    });

    it('refuses manual linking of an archived task', async () => {
      const project = await createProject();
      await connectGithub(project);
      const task = await createTask(project, 'Archived PR task');
      await signedIn()
        .post(`${project.tasksPath}/${task.id}/archive`)
        .expect(200);
      const response = await signedIn()
        .post(taskPrsPath(project, task.id))
        .send({ url: 'https://github.com/octo/messenger/pull/55' })
        .expect(409);
      expect(response.body.errorCode).toBe('task_archived');
    });

    it('posts private PR notifications as integration roots and thread replies', async () => {
      const project = await createProject();
      const connection = await connectGithub(project);
      const task = await createTask(project, 'Notifications task');
      const channelMessages = `/api/conversations/${project.channelId}/messages`;
      const history = () =>
        signedIn().get(channelMessages).query({ limit: 50 }).expect(200);
      const secretTitle = `Secret title ${task.key}`;
      const realtimeRooms = app.get(RealtimeRooms);
      const emitNewMessage = vi.spyOn(realtimeRooms, 'emitNewMessage');

      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          title: secretTitle,
          body: `Closes ${task.key}`,
          updatedAt: '2026-12-22T11:00:01Z',
        }),
      ).expect(200);
      let page = await history();
      expect(page.body.messages).toHaveLength(1);
      const root = page.body.messages[0];
      expect(emitNewMessage).toHaveBeenCalledWith(project.channelId, root);
      expect(root).toMatchObject({
        kind: 'integration',
        userId: null,
        parentId: null,
        text: `PR по задаче ${task.key} открыт.`,
        replyCount: 0,
      });

      await sendWebhook(
        'pull_request',
        pullRequestPayload('review_requested', {
          title: secretTitle,
          body: `Closes ${task.key}`,
          updatedAt: '2026-12-22T11:00:02Z',
        }),
      ).expect(200);
      const reviewThread = await signedIn()
        .get(`${channelMessages}/${root.id}/replies`)
        .expect(200);
      expect(
        reviewThread.body.messages.map((m: { text: string }) => m.text),
      ).toEqual([`PR по задаче ${task.key}: запрошено ревью.`]);

      await sendWebhook('check_suite', {
        action: 'completed',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 8100,
          head_sha: HEAD_SHA,
          status: 'in_progress',
          conclusion: null,
          updated_at: '2026-12-22T12:00:00Z',
        },
      }).expect(200);
      expect(
        (
          await signedIn()
            .get(`${channelMessages}/${root.id}/replies`)
            .expect(200)
        ).body.messages,
      ).toHaveLength(1);

      const completedSuite = {
        action: 'completed',
        repository: { id: Number(REPOSITORY_ID) },
        check_suite: {
          id: 8100,
          head_sha: HEAD_SHA,
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-22T12:00:01Z',
        },
      };
      await sendWebhook('check_suite', completedSuite).expect(200);
      // A redelivery of the same final result does not create another message.
      await sendWebhook('check_suite', completedSuite).expect(200);
      let thread = await signedIn()
        .get(`${channelMessages}/${root.id}/replies`)
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [
          `PR по задаче ${task.key}: запрошено ревью.`,
          `Проверки PR по задаче ${task.key} завершены.`,
        ],
      );

      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title: secretTitle,
          body: `Closes ${task.key}`,
          state: 'closed',
          merged: false,
          updatedAt: '2026-12-22T11:00:03Z',
        }),
      ).expect(200);
      await sendWebhook(
        'pull_request',
        pullRequestPayload('closed', {
          title: secretTitle,
          body: `Closes ${task.key}`,
          state: 'closed',
          merged: true,
          updatedAt: '2026-12-22T11:00:04Z',
        }),
      ).expect(200);

      page = await history();
      expect(
        page.body.messages.map(
          (m: {
            kind: string;
            userId: string | null;
            parentId: string | null;
            text: string;
          }) => ({
            kind: m.kind,
            userId: m.userId,
            parentId: m.parentId,
            text: m.text,
          }),
        ),
      ).toEqual([
        {
          kind: 'integration',
          userId: null,
          parentId: null,
          text: `PR по задаче ${task.key} открыт.`,
        },
        {
          kind: 'integration',
          userId: null,
          parentId: null,
          text: `PR по задаче ${task.key} влит.`,
        },
      ]);
      thread = await signedIn()
        .get(`${channelMessages}/${root.id}/replies`)
        .expect(200);
      expect(thread.body.messages).toHaveLength(3);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [
          `PR по задаче ${task.key}: запрошено ревью.`,
          `Проверки PR по задаче ${task.key} завершены.`,
          `PR по задаче ${task.key}: закрыт без merge.`,
        ],
      );
      const allTexts = [
        ...page.body.messages.map((m: { text: string }) => m.text),
        ...thread.body.messages.map((m: { text: string }) => m.text),
      ].join('\n');
      expect(allTexts).not.toContain(secretTitle);
      expect(allTexts).not.toContain('octocat');
      expect(allTexts).not.toContain('github.com');
      expect(allTexts).not.toContain('messenger');
      expect(page.body.messages[0]).toMatchObject({
        replyCount: 3,
        replyParticipantIds: [],
      });

      // A channel change keeps old messages and starts a new thread for the next event.
      const channel = await signedIn()
        .post(
          `/api/workspaces/${project.workspaceId}/projects/${project.projectId}/channels`,
        )
        .send({ name: 'GitHub notifications', isPrivate: false })
        .expect(201);
      await patchGithubConnection(project, connection, {
        channelId: channel.body.id,
      });
      await sendWebhook(
        'pull_request',
        pullRequestPayload('reopened', {
          title: secretTitle,
          body: `Closes ${task.key}`,
          state: 'open',
          merged: false,
          updatedAt: '2026-12-22T11:00:05Z',
        }),
      ).expect(200);
      const oldPage = await history();
      expect(oldPage.body.messages).toHaveLength(2);
      const newPage = await signedIn()
        .get(`/api/conversations/${channel.body.id}/messages`)
        .query({ limit: 50 })
        .expect(200);
      expect(newPage.body.messages).toHaveLength(1);
      const newRoot = newPage.body.messages[0];
      expect(newRoot).toMatchObject({
        kind: 'integration',
        userId: null,
        parentId: null,
        text: `PR по задаче ${task.key}.`,
        replyCount: 1,
      });
      const newThread = await signedIn()
        .get(
          `/api/conversations/${channel.body.id}/messages/${newRoot.id}/replies`,
        )
        .expect(200);
      expect(
        newThread.body.messages.map((m: { text: string }) => m.text),
      ).toEqual([`PR по задаче ${task.key}: переоткрыт.`]);
    });

    it('notifies thread subscribers about integration replies with a null author', async () => {
      const project = await createProject();
      await connectGithub(project);
      const channelMessages = `/api/conversations/${project.channelId}/messages`;
      const realtimeRooms = app.get(RealtimeRooms);
      const emitThreadStateUpdated = vi.spyOn(
        realtimeRooms,
        'emitThreadStateUpdated',
      );
      const emitNotificationChanged = vi.spyOn(
        realtimeRooms,
        'emitNotificationChanged',
      );

      await sendWebhook(
        'pull_request',
        pullRequestPayload('opened', {
          updatedAt: '2026-12-22T11:00:01Z',
        }),
      ).expect(200);
      const page = await signedIn().get(channelMessages).expect(200);
      const root = page.body.messages[0] as {
        id: string;
        changeSeq: string;
        threadSubscribed: boolean;
        threadUnreadCount: number;
      };
      expect(root).toMatchObject({
        threadSubscribed: false,
        threadUnreadCount: 0,
      });

      const subscribed = await signedIn()
        .put(`${channelMessages}/${root.id}/thread/subscription`)
        .expect(200);
      expect(subscribed.body).toEqual({
        subscribed: true,
        lastReadSeq: root.changeSeq,
        unreadCount: 0,
      });

      await sendWebhook(
        'pull_request',
        pullRequestPayload('review_requested', {
          updatedAt: '2026-12-22T11:00:02Z',
        }),
      ).expect(200);

      const list = (await signedIn().get('/api/notifications').expect(200))
        .body as Array<{
        id: string;
        type: string;
        data: {
          conversationId: string;
          messageId: string;
          rootMessageId: string;
          author: unknown;
        };
      }>;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        type: 'thread_reply',
        data: {
          conversationId: project.channelId,
          messageId: expect.any(String),
          rootMessageId: root.id,
          author: null,
        },
      });
      expect(emitNotificationChanged).toHaveBeenCalledWith(adminId, {
        kind: 'created',
        type: 'thread_reply',
        notificationId: list[0]!.id,
        conversationId: project.channelId,
        messageId: list[0]!.data.messageId,
        rootMessageId: root.id,
      });
      expect(emitThreadStateUpdated).toHaveBeenLastCalledWith(adminId, {
        conversationId: project.channelId,
        rootMessageId: root.id,
        subscribed: true,
        lastReadSeq: root.changeSeq,
        unreadCount: 1,
      });

      const after = await signedIn().get(channelMessages).expect(200);
      expect(after.body.messages[0]).toMatchObject({
        id: root.id,
        threadSubscribed: true,
        threadUnreadCount: 1,
      });
    });

    it('syncs repository visibility from check payloads before posting CI text', async () => {
      const project = await createProject();
      await linkGithub(
        adminCookie,
        defaultHandlerWithRepos([
          repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
        ]),
      );
      mockGithub(
        defaultHandlerWithRepos([
          repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
        ]),
      );
      await signedIn()
        .post(`${project.github}/connection`)
        .send({
          installationId: INSTALLATION_ID,
          repositoryId: REPOSITORY_ID,
          channelId: project.channelId,
        })
        .expect(201);
      const task = await createTask(project, 'Visibility CI');
      const title = `Public CI ${task.key}`;
      await sendWebhook('pull_request', {
        ...pullRequestPayload('opened', {
          title,
          body: '',
          updatedAt: '2026-12-22T11:00:01Z',
        }),
        repository: repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
      }).expect(200);
      await sendWebhook('check_suite', {
        action: 'completed',
        // GitHub says the repository is private now; the repository event has
        // not arrived yet. The CI notification must already be safe.
        repository: repositoryBody(REPOSITORY_ID, 'octo/messenger', true),
        check_suite: {
          id: 8200,
          head_sha: HEAD_SHA,
          status: 'completed',
          conclusion: 'success',
          updated_at: '2026-12-22T12:00:00Z',
        },
      }).expect(200);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      expect(page.body.messages).toHaveLength(1);
      const root = page.body.messages[0];
      expect(root.text).toContain(`PR #55 «${title}» открыт`);
      const thread = await signedIn()
        .get(
          `/api/conversations/${project.channelId}/messages/${root.id}/replies`,
        )
        .expect(200);
      expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual(
        [`Проверки PR по задаче ${task.key} завершены.`],
      );
      const settings = await signedIn().get(project.github).expect(200);
      expect(settings.body.connection.repository).toMatchObject({
        fullName: 'octo/messenger',
        isPrivate: true,
      });
    });

    it('shows public PR details in integration messages', async () => {
      const project = await createProject();
      await linkGithub(
        adminCookie,
        defaultHandlerWithRepos([
          repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
        ]),
      );
      mockGithub(
        defaultHandlerWithRepos([
          repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
        ]),
      );
      await signedIn()
        .post(`${project.github}/connection`)
        .send({
          installationId: INSTALLATION_ID,
          repositoryId: REPOSITORY_ID,
          channelId: project.channelId,
        })
        .expect(201);
      const task = await createTask(project, 'Public notifications');
      const opened = {
        ...pullRequestPayload('opened', {
          title: `Public title ${task.key}`,
          body: `Closes ${task.key}`,
          updatedAt: '2026-12-22T11:00:01Z',
        }),
        repository: repositoryBody(REPOSITORY_ID, 'octo/messenger', false),
      };
      await sendWebhook('pull_request', opened).expect(200);
      const page = await signedIn()
        .get(`/api/conversations/${project.channelId}/messages`)
        .query({ limit: 50 })
        .expect(200);
      expect(page.body.messages).toHaveLength(1);
      expect(page.body.messages[0].text).toBe(
        [
          `PR #55 «Public title ${task.key}» открыт`,
          'Автор: @octocat',
          'https://github.com/octo/messenger/pull/55',
          'Проверки: нет данных',
        ].join('\n'),
      );
    });
  });

  it('posts a delayed opened event in the thread created by earlier CI', async () => {
    const project = await createProject();
    await connectGithub(project);
    const task = await createTask(project, 'Late opened');
    const title = `Late opened ${task.key}`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('edited', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);
    await sendWebhook('check_suite', {
      action: 'completed',
      repository: { id: Number(REPOSITORY_ID) },
      check_suite: {
        id: 8600,
        head_sha: HEAD_SHA,
        status: 'completed',
        conclusion: 'success',
        updated_at: '2026-12-22T12:00:00Z',
      },
    }).expect(200);
    const before = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages`)
      .query({ limit: 50 })
      .expect(200);
    expect(before.body.messages).toHaveLength(1);
    const rootId = before.body.messages[0].id as string;

    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);

    const after = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages`)
      .query({ limit: 50 })
      .expect(200);
    expect(after.body.messages).toHaveLength(1);
    const thread = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages/${rootId}/replies`)
      .expect(200);
    expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual([
      `Проверки PR по задаче ${task.key} завершены.`,
      `PR по задаче ${task.key} открыт.`,
    ]);
  });

  it('publishes a stale opened event that was not processed yet', async () => {
    const project = await createProject();
    await connectGithub(project);
    const task = await createTask(project, 'Stale opened');
    const title = `Stale opened ${task.key}`;
    const settings = await signedIn().get(project.github).expect(200);
    expect(settings.body.connection.autoTransitions.openedStatusId).toBe(
      project.openedStatusId,
    );
    await sendWebhook(
      'pull_request',
      pullRequestPayload('edited', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:30:00Z',
      }),
    ).expect(200);
    await sendWebhook('check_suite', {
      action: 'completed',
      repository: { id: Number(REPOSITORY_ID) },
      check_suite: {
        id: 8601,
        head_sha: HEAD_SHA,
        status: 'completed',
        conclusion: 'success',
        updated_at: '2026-12-22T12:00:00Z',
      },
    }).expect(200);
    const page = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages`)
      .query({ limit: 50 })
      .expect(200);
    const rootId = page.body.messages[0].id as string;
    const beforeOpen = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(beforeOpen.body.status.id).not.toBe(project.openedStatusId);

    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);

    const taskNow = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(taskNow.body.status.id).toBe(project.openedStatusId);
    const thread = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages/${rootId}/replies`)
      .expect(200);
    expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual([
      `Проверки PR по задаче ${task.key} завершены.`,
      `PR по задаче ${task.key} открыт.`,
    ]);
  });

  it('keeps the closed status when a delayed opened arrives after closed without merge', async () => {
    const project = await createProject();
    const connection = await connectGithub(project);
    await patchGithubConnection(project, connection, {
      autoTransitions: { closedStatusId: project.doneStatusId },
    });
    const task = await createTask(project, 'Closed before opened');
    const title = `Closed before opened ${task.key}`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('closed', {
        title,
        body: '',
        state: 'closed',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);
    const afterClosed = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(afterClosed.body.status.id).toBe(project.doneStatusId);

    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);

    const taskNow = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(taskNow.body.status.id).toBe(project.doneStatusId);
    const listed = await signedIn()
      .get(`${project.tasksPath}/${task.id}/pull-requests`)
      .expect(200);
    expect(listed.body.pullRequests[0].state).toBe('closed');
  });

  it('keeps the merged status when a delayed opened arrives after merge', async () => {
    const project = await createProject();
    await connectGithub(project);
    const task = await createTask(project, 'Merged before opened');
    const title = `Merged before opened ${task.key}`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('closed', {
        title,
        body: '',
        state: 'closed',
        merged: true,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);
    const page = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages`)
      .query({ limit: 50 })
      .expect(200);
    expect(page.body.messages).toHaveLength(1);
    const root = page.body.messages[0] as { id: string; text: string };
    expect(root.text).toBe(`PR по задаче ${task.key} влит.`);

    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);

    const taskNow = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(taskNow.body.status.id).toBe(project.doneStatusId);
    const thread = await signedIn()
      .get(
        `/api/conversations/${project.channelId}/messages/${root.id}/replies`,
      )
      .expect(200);
    expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual([
      `PR по задаче ${task.key} открыт.`,
    ]);
  });

  it('checks GitHub before locking the project and retries when the connection changes', async () => {
    const project = await createProject();
    let connection = await connectGithub(project);
    connection = await patchGithubConnection(project, connection, {
      autoTransitions: { closedStatusId: project.openedStatusId },
    });
    const task = await createTask(project, 'Retry after connection change');
    const title = `Retry after connection change ${task.key}`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);

    let markFetchStarted!: () => void;
    const fetchStarted = new Promise<void>((resolve) => {
      markFetchStarted = resolve;
    });
    let releaseFetch!: () => void;
    const fetchGate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const base = defaultHandlerWithRepos();
    let pullsCalls = 0;
    mockGithub(async (url, init, calls) => {
      if (
        url ===
        `https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`
      ) {
        return jsonResponse({
          token: INSTALLATION_TOKEN,
          expires_at: '2026-12-23T00:00:00Z',
        });
      }
      if (url === 'https://api.github.com/repos/octo/messenger/pulls/55') {
        pullsCalls += 1;
        if (pullsCalls === 1) {
          markFetchStarted();
          await fetchGate;
        }
        return jsonResponse(
          currentPullRequestBody('closed', {
            updatedAt: '2026-12-22T12:00:00Z',
          }),
        );
      }
      return base(url, init, calls);
    });

    const webhook = sendWebhook(
      'pull_request',
      pullRequestPayload('closed', {
        title,
        body: '',
        state: 'closed',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    )
      .expect(200)
      .then((response) => response);
    await fetchStarted;
    // The webhook's GitHub request is pending. It must not hold the project
    // lock while waiting: this PATCH updates the connection and runs to
    // completion before GitHub answers.
    await patchGithubConnection(project, connection, {
      autoTransitions: { closedStatusId: project.doneStatusId },
    });
    expect(pullsCalls).toBe(1);
    releaseFetch();
    await webhook;
    expect(pullsCalls).toBe(2);

    const taskNow = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(taskNow.body.status.id).toBe(project.doneStatusId);
  }, 10000);

  it('keeps reopened when a same-time closed arrives last and GitHub is open', async () => {
    const project = await createProject();
    const connection = await connectGithub(project);
    await patchGithubConnection(project, connection, {
      autoTransitions: {
        openedStatusId: null,
        reopenedStatusId: project.doneStatusId,
        closedStatusId: project.openedStatusId,
      },
    });
    const task = await createTask(project, 'Closed last after reopen');
    const title = `Closed last ${task.key}`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);
    await sendWebhook(
      'pull_request',
      pullRequestPayload('reopened', {
        title,
        body: '',
        state: 'open',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);
    const current = mockGithubWithCurrentPullRequest(
      currentPullRequestBody('open', {
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    );

    await sendWebhook(
      'pull_request',
      pullRequestPayload('closed', {
        title,
        body: '',
        state: 'closed',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);

    expect(
      current.calls.some(
        (call) =>
          call.url === 'https://api.github.com/repos/octo/messenger/pulls/55',
      ),
    ).toBe(true);
    const taskNow = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(taskNow.body.status.id).toBe(project.doneStatusId);
    const listed = await signedIn()
      .get(`${project.tasksPath}/${task.id}/pull-requests`)
      .expect(200);
    expect(listed.body.pullRequests[0].state).toBe('open');
    const page = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages`)
      .query({ limit: 50 })
      .expect(200);
    const rootId = page.body.messages[0].id as string;
    const thread = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages/${rootId}/replies`)
      .expect(200);
    expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual([
      `PR по задаче ${task.key}: переоткрыт.`,
    ]);
  });

  it('keeps closed when a same-time reopened arrives last and GitHub is closed', async () => {
    const project = await createProject();
    const connection = await connectGithub(project);
    await patchGithubConnection(project, connection, {
      autoTransitions: {
        openedStatusId: null,
        reopenedStatusId: project.doneStatusId,
        closedStatusId: project.openedStatusId,
      },
    });
    const task = await createTask(project, 'Reopened last after close');
    const title = `Reopened last ${task.key}`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);
    await sendWebhook(
      'pull_request',
      pullRequestPayload('closed', {
        title,
        body: '',
        state: 'closed',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);
    mockGithubWithCurrentPullRequest(
      currentPullRequestBody('closed', {
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    );

    await sendWebhook(
      'pull_request',
      pullRequestPayload('reopened', {
        title,
        body: '',
        state: 'open',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);

    const taskNow = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(taskNow.body.status.id).toBe(project.openedStatusId);
    const listed = await signedIn()
      .get(`${project.tasksPath}/${task.id}/pull-requests`)
      .expect(200);
    expect(listed.body.pullRequests[0].state).toBe('closed');
    const page = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages`)
      .query({ limit: 50 })
      .expect(200);
    const rootId = page.body.messages[0].id as string;
    const thread = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages/${rootId}/replies`)
      .expect(200);
    expect(thread.body.messages.map((m: { text: string }) => m.text)).toEqual([
      `PR по задаче ${task.key}: закрыт без merge.`,
    ]);
  });

  it('does not let an equal-time reopened snapshot undo a merge', async () => {
    const project = await createProject();
    await connectGithub(project);
    const task = await createTask(project, 'Merged stays merged');
    const title = `Merged ${task.key}`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title,
        body: '',
        updatedAt: '2026-12-22T11:00:00Z',
      }),
    ).expect(200);
    await sendWebhook(
      'pull_request',
      pullRequestPayload('closed', {
        title,
        body: '',
        state: 'closed',
        merged: true,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);
    await sendWebhook(
      'pull_request',
      pullRequestPayload('reopened', {
        title,
        body: '',
        state: 'open',
        merged: false,
        updatedAt: '2026-12-22T12:00:00Z',
      }),
    ).expect(200);
    const taskNow = await signedIn()
      .get(`${project.tasksPath}/${task.id}`)
      .expect(200);
    expect(taskNow.body.status.id).toBe(project.doneStatusId);
    const listed = await signedIn()
      .get(`${project.tasksPath}/${task.id}/pull-requests`)
      .expect(200);
    expect(listed.body.pullRequests[0].state).toBe('merged');
    const page = await signedIn()
      .get(`/api/conversations/${project.channelId}/messages`)
      .query({ limit: 50 })
      .expect(200);
    const root = page.body.messages[0];
    const thread = await signedIn()
      .get(
        `/api/conversations/${project.channelId}/messages/${root.id}/replies`,
      )
      .expect(200);
    expect(
      (thread.body.messages as Array<{ text: string }>).some((message) =>
        message.text.includes('переоткрыт'),
      ),
    ).toBe(false);
  });

  it('ignores a stale repository event that would make a privatized repository public', async () => {
    const project = await createProject();
    const publicRepo = repositoryBody(
      REPOSITORY_ID,
      'octo/messenger',
      false,
      '2026-12-22T11:00:00Z',
    );
    await linkGithub(adminCookie, defaultHandlerWithRepos([publicRepo]));
    mockGithub(defaultHandlerWithRepos([publicRepo]));
    await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);

    await sendWebhook('repository', {
      action: 'privatized',
      repository: repositoryBody(
        REPOSITORY_ID,
        'octo/messenger',
        true,
        '2026-12-22T12:00:00Z',
      ),
    }).expect(200);
    await sendWebhook('repository', {
      action: 'publicized',
      repository: publicRepo,
    }).expect(200);
    const stillPrivate = await signedIn().get(project.github).expect(200);
    expect(stillPrivate.body.connection.repository).toMatchObject({
      isPrivate: true,
    });

    await sendWebhook('repository', {
      action: 'publicized',
      repository: repositoryBody(
        REPOSITORY_ID,
        'octo/messenger',
        false,
        '2026-12-22T13:00:00Z',
      ),
    }).expect(200);
    const nowPublic = await signedIn().get(project.github).expect(200);
    expect(nowPublic.body.connection.repository).toMatchObject({
      isPrivate: false,
    });
  });

  it('does not roll back the installation from a stale repository event', async () => {
    const project = await createProject();
    const publicRepo = repositoryBody(
      REPOSITORY_ID,
      'octo/messenger',
      false,
      '2026-12-22T10:00:00Z',
    );
    await linkGithub(adminCookie, defaultHandlerWithRepos([publicRepo]));
    mockGithub(defaultHandlerWithRepos([publicRepo]));
    await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    const connectionInstallation = async () => {
      const [connection] = await db
        .select({ installationId: githubConnections.installationId })
        .from(githubConnections)
        .where(eq(githubConnections.projectId, project.projectId));
      return connection.installationId;
    };
    expect(await connectionInstallation()).toBe(INSTALLATION_ID);

    const movedInstallationId = '222222222';
    await sendWebhook('repository', {
      action: 'transferred',
      installation: { id: Number(movedInstallationId) },
      repository: repositoryBody(
        REPOSITORY_ID,
        'octo/messenger',
        false,
        '2026-12-22T12:00:00Z',
      ),
    }).expect(200);
    expect(await connectionInstallation()).toBe(movedInstallationId);

    await sendWebhook('repository', {
      action: 'renamed',
      installation: { id: Number(INSTALLATION_ID) },
      repository: repositoryBody(
        REPOSITORY_ID,
        'octo/messenger',
        false,
        '2026-12-22T11:00:00Z',
      ),
    }).expect(200);
    expect(await connectionInstallation()).toBe(movedInstallationId);
  });

  it('applies a delayed rename independently of a newer visibility watermark', async () => {
    const project = await createProject();
    const publicRepo = repositoryBody(
      REPOSITORY_ID,
      'octo/messenger',
      false,
      '2026-12-22T10:00:00Z',
    );
    await linkGithub(adminCookie, defaultHandlerWithRepos([publicRepo]));
    mockGithub(defaultHandlerWithRepos([publicRepo]));
    await signedIn()
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);

    await sendWebhook('check_suite', {
      action: 'completed',
      repository: repositoryBody(
        REPOSITORY_ID,
        'octo/messenger',
        true,
        '2026-12-22T12:00:00Z',
      ),
      check_suite: {
        id: 8800,
        head_sha: HEAD_SHA,
        status: 'completed',
        conclusion: 'success',
        updated_at: '2026-12-22T12:00:00Z',
      },
    }).expect(200);
    const privatized = await signedIn().get(project.github).expect(200);
    expect(privatized.body.connection.repository).toMatchObject({
      fullName: 'octo/messenger',
      isPrivate: true,
    });

    // The rename happened before the privatization but arrived later: it must
    // update the name, while the stale `private: false` must not open access.
    await sendWebhook('repository', {
      action: 'renamed',
      repository: repositoryBody(
        REPOSITORY_ID,
        'octo/renamed',
        false,
        '2026-12-22T11:00:00Z',
      ),
    }).expect(200);
    const renamed = await signedIn().get(project.github).expect(200);
    expect(renamed.body.connection.repository).toMatchObject({
      fullName: 'octo/renamed',
      isPrivate: true,
    });

    await sendWebhook('repository', {
      action: 'publicized',
      repository: repositoryBody(
        REPOSITORY_ID,
        'octo/renamed',
        false,
        '2026-12-22T13:00:00Z',
      ),
    }).expect(200);
    const nowPublic = await signedIn().get(project.github).expect(200);
    expect(nowPublic.body.connection.repository).toMatchObject({
      fullName: 'octo/renamed',
      isPrivate: false,
    });
  });

  it('resolves equal-time CI events by state and run identity for check_suite and status', async () => {
    const project = await createProject();
    await connectGithub(project);
    const task = await createTask(project, 'CI tie break');
    const taskPrs = `${project.tasksPath}/${task.id}/pull-requests`;
    await sendWebhook(
      'pull_request',
      pullRequestPayload('opened', {
        title: `Checks ${task.key}`,
        body: '',
      }),
    ).expect(200);
    const suite = (status: string, conclusion: string | null) => ({
      action: status === 'completed' ? 'completed' : 'requested',
      repository: { id: Number(REPOSITORY_ID) },
      check_suite: {
        id: 8700,
        head_sha: HEAD_SHA,
        status,
        conclusion,
        updated_at: '2026-12-22T12:00:00Z',
      },
    });
    await sendWebhook('check_suite', suite('completed', 'success')).expect(200);
    await sendWebhook('check_suite', suite('in_progress', null)).expect(200);
    let listed = await signedIn().get(taskPrs).expect(200);
    expect(listed.body.pullRequests[0].checks).toMatchObject({
      state: 'success',
      passed: 1,
      pending: 0,
    });

    const secondSuite = (status: string, conclusion: string | null) => ({
      action: status === 'completed' ? 'completed' : 'requested',
      repository: { id: Number(REPOSITORY_ID) },
      check_suite: {
        id: 8701,
        head_sha: HEAD_SHA,
        status,
        conclusion,
        updated_at: '2026-12-22T12:00:00Z',
      },
    });
    await sendWebhook('check_suite', secondSuite('in_progress', null)).expect(
      200,
    );
    listed = await signedIn().get(taskPrs).expect(200);
    expect(listed.body.pullRequests[0].checks).toMatchObject({
      state: 'pending',
      total: 2,
      passed: 1,
      pending: 1,
    });
    await sendWebhook(
      'check_suite',
      secondSuite('completed', 'success'),
    ).expect(200);
    listed = await signedIn().get(taskPrs).expect(200);
    expect(listed.body.pullRequests[0].checks).toMatchObject({
      state: 'success',
      total: 2,
      passed: 2,
      pending: 0,
    });

    const status = (id: number, state: string) => ({
      id,
      repository: { id: Number(REPOSITORY_ID) },
      sha: HEAD_SHA,
      context: 'ci/lint',
      state,
      updated_at: '2026-12-22T12:00:00Z',
    });
    await sendWebhook('status', status(9202, 'success')).expect(200);
    await sendWebhook('status', status(9201, 'pending')).expect(200);
    listed = await signedIn().get(taskPrs).expect(200);
    expect(listed.body.pullRequests[0].checks).toMatchObject({
      state: 'success',
      total: 3,
      passed: 3,
      pending: 0,
    });

    await sendWebhook('status', status(9203, 'pending')).expect(200);
    listed = await signedIn().get(taskPrs).expect(200);
    expect(listed.body.pullRequests[0].checks).toMatchObject({
      state: 'pending',
      total: 3,
      passed: 2,
      pending: 1,
    });
    await sendWebhook('status', status(9204, 'success')).expect(200);
    listed = await signedIn().get(taskPrs).expect(200);
    expect(listed.body.pullRequests[0].checks).toMatchObject({
      state: 'success',
      total: 3,
      passed: 3,
      pending: 0,
    });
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

    it('PATCH connection validates that a field and the expected connection are given', async () => {
      const project = await createProject();
      const response = await signedIn()
        .patch(`${project.github}/connection`)
        .send({
          expectedConnectionId: randomUUID(),
          expectedVersion: 1,
        })
        .expect(400);
      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: '', code: 'custom' }],
      });
      await signedIn()
        .patch(`${project.github}/connection`)
        .send({
          expectedConnectionId: randomUUID(),
          expectedVersion: 1,
          autoTransitions: {},
        })
        .expect(400);
      const missing = await signedIn()
        .patch(`${project.github}/connection`)
        .send({ autoTransitions: {} })
        .expect(400);
      expect(
        (missing.body.errors as Array<{ path: string }>).map(
          (error) => error.path,
        ),
      ).toEqual(
        expect.arrayContaining(['expectedConnectionId', 'expectedVersion']),
      );
      const badDelete = await signedIn()
        .delete(`${project.github}/connection`)
        .query({ expectedConnectionId: randomUUID(), expectedVersion: '0' })
        .expect(400);
      expect(badDelete.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'expectedVersion' }],
      });
    });

    it('task pull request endpoints validate ids and the URL body', async () => {
      const taskPrs = `/api/workspaces/0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b/projects/3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f/tasks/6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c/pull-requests`;
      await signedIn().get(taskPrs).expect(404);
      const empty = await signedIn().post(taskPrs).send({}).expect(400);
      expect(empty.body.errors[0]).toMatchObject({ path: 'url' });
      await signedIn().delete(`${taskPrs}/not-a-uuid`).expect(400);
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
      const installations =
        doc.paths[
          '/api/workspaces/{id}/projects/{projectId}/github/installations'
        ];
      expect(json(installations.get.responses['200'])).toEqual(
        arrayOf('GithubInstallation'),
      );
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
      expect(connection.patch.responses['409']).toBeDefined();
      expect(connection.delete.responses['409']).toBeDefined();
      expect(
        (connection.delete.parameters as Array<{ name: string }>).map(
          (parameter) => parameter.name,
        ),
      ).toEqual(
        expect.arrayContaining(['expectedConnectionId', 'expectedVersion']),
      );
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
          'github_connection_conflict',
          'github_installation_not_found',
          'github_repository_not_found',
        ]),
      );
    });
  });
});
