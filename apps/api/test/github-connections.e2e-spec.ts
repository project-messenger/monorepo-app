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
import type { Database } from './../src/database/database.js';
import {
  githubConnections,
  githubPullRequests,
  taskPullRequests,
} from './../src/github/github.table.js';
import { users } from './../src/users/users.table.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';

// KAN-139: project GitHub connection routes (ADR-0027) against real
// PostgreSQL, with GitHub mocked through global fetch. Covers routing,
// session guard, Project Admin access, validation and all six endpoints.

const INSTALLATION_ID = '123456789';
const REPOSITORY_ID = '987654321';
const ACCESS_TOKEN = 'ghu_e2e_access_never_leak';
const REFRESH_TOKEN = 'ghr_e2e_refresh_never_leak';

interface TestUser {
  id: string;
  name: string;
  cookie: string;
}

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

function repositoryBody(id: string | number = REPOSITORY_ID) {
  return {
    id,
    full_name: 'octo/messenger',
    private: true,
    default_branch: 'main',
    html_url: 'https://github.com/octo/messenger',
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
    installations?: unknown[];
  } = {},
): GithubHandler {
  return (url) => {
    if (url.startsWith('https://api.github.com/user/installations?')) {
      return jsonResponse({
        total_count: options.installations?.length ?? 1,
        installations: options.installations ?? [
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
    return undefined;
  };
}

describe('Project GitHub connection (e2e, PostgreSQL, GitHub mocked)', () => {
  let app: INestApplication<App>;
  let db: Database;
  let admin: TestUser;
  let developer: TestUser;
  let outsider: TestUser;
  const userIds: string[] = [];
  const workspaceIds: string[] = [];

  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `github-connections-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id });
    userIds.push(user.id);
    const issued = await app.get(SessionService).create(user.id);
    return { ...user, name, cookie: issued.cookie.split(';')[0] };
  }

  function signedIn(user: TestUser) {
    return request.agent(app.getHttpServer()).set('Cookie', user.cookie);
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());
    [admin, developer, outsider] = await Promise.all([
      createUser('Admin'),
      createUser('Developer'),
      createUser('Outsider'),
    ]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (workspaceIds.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
      workspaceIds.length = 0;
    }
    if (userIds.length > 0) {
      await db
        .delete(userGithubAccounts)
        .where(inArray(userGithubAccounts.userId, userIds));
    }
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

  async function createFixture() {
    const workspace = await signedIn(admin)
      .post('/api/workspaces')
      .send({ name: `GitHub connections ${randomUUID()}` })
      .expect(201);
    const workspaceId = workspace.body.id as string;
    workspaceIds.push(workspaceId);
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: developer.id, role: 'member' },
      { workspaceId, userId: outsider.id, role: 'member' },
    ]);
    const project = await signedIn(admin)
      .post(`/api/workspaces/${workspaceId}/projects`)
      .send({
        key: 'GIT',
        name: 'GitHub repo',
        members: [{ userId: developer.id, role: 'developer' }],
      })
      .expect(201);
    const projectId = project.body.id as string;
    const base = `/api/workspaces/${workspaceId}/projects/${projectId}`;
    const channels = await signedIn(admin).get(`${base}/channels`).expect(200);
    const statuses = await signedIn(admin)
      .get(`${base}/tasks/statuses`)
      .expect(200);
    const statusId = (name: string): string => {
      const status = (
        statuses.body as Array<{ id: string; name: string }>
      ).find((item) => item.name === name);
      if (!status) throw new Error(`No status ${name}`);
      return status.id;
    };
    return {
      workspaceId,
      projectId,
      channelId: channels.body[0].id as string,
      openedStatusId: statusId('На проверке'),
      doneStatusId: statusId('Готово'),
      channelsPath: `${base}/channels`,
      tasksPath: `${base}/tasks`,
      github: `${base}/github`,
    };
  }

  async function linkGithubTokens(userId: string) {
    const cipher = app.get(GithubTokenCipher);
    const now = new Date();
    await db.insert(userGithubAccounts).values({
      userId,
      githubId: String(100_000_000 + Math.floor(Math.random() * 800_000_000)),
      login: 'octocat',
      accessTokenEncrypted: cipher.encrypt(ACCESS_TOKEN),
      refreshTokenEncrypted: cipher.encrypt(REFRESH_TOKEN),
      accessTokenExpiresAt: new Date(now.getTime() + 8 * 60 * 60 * 1000),
      refreshTokenExpiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      tokenUpdatedAt: now,
    });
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
  ] as const)('%s %s answers 401 without a session', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  it('lists installations and repositories, connects, updates and disconnects a repository', async () => {
    const project = await createFixture();
    await linkGithubTokens(admin.id);
    const { calls } = mockGithub(defaultGithubHandler());

    const settings = await signedIn(admin).get(project.github).expect(200);
    expect(settings.body).toEqual({
      configured: true,
      installUrl: 'https://github.com/apps/messenger-test/installations/new',
      viewer: { githubLogin: 'octocat', githubLinked: true, hasPassword: true },
      connection: null,
    });

    const installations = await signedIn(admin)
      .get(`${project.github}/installations`)
      .expect(200);
    expect(installations.body).toEqual([
      {
        id: INSTALLATION_ID,
        accountLogin: 'octocat',
        accountType: 'User',
      },
    ]);

    const repositories = await signedIn(admin)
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
    for (const call of calls) {
      expect(call.init.headers).toMatchObject({
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${ACCESS_TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      });
    }

    const created = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      id: expect.any(String),
      version: 1,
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

    const [row] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(row).toMatchObject({
      id: created.body.id,
      version: 1,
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
      createdBy: admin.id,
    });

    const connectionSettings = await signedIn(admin)
      .get(project.github)
      .expect(200);
    expect(connectionSettings.body.connection).toMatchObject({
      id: created.body.id,
      version: 1,
      repository: { id: REPOSITORY_ID },
      channelId: project.channelId,
    });

    const secondChannel = await signedIn(admin)
      .post(project.channelsPath)
      .send({ name: 'GitHub updates' })
      .expect(201);
    const updated = await signedIn(admin)
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: created.body.id,
        expectedVersion: created.body.version,
        channelId: secondChannel.body.id,
        autoTransitions: {
          reopenedStatusId: null,
          closedStatusId: project.openedStatusId,
        },
      })
      .expect(200);
    expect(updated.body).toMatchObject({
      id: created.body.id,
      version: 2,
      channelId: secondChannel.body.id,
      autoTransitions: {
        openedStatusId: project.openedStatusId,
        reopenedStatusId: null,
        mergedStatusId: project.doneStatusId,
        closedStatusId: project.openedStatusId,
      },
    });
    const [updatedRow] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(updatedRow).toMatchObject({
      version: 2,
      channelId: secondChannel.body.id,
      reopenedStatusId: null,
      closedStatusId: project.openedStatusId,
    });

    await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({
        expectedConnectionId: created.body.id,
        expectedVersion: updated.body.version as number,
      })
      .expect(204);
    const afterDelete = await signedIn(admin).get(project.github).expect(200);
    expect(afterDelete.body.connection).toBeNull();
    const rows = await db
      .select({ id: githubConnections.id })
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(rows).toEqual([]);

    const again = await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({ expectedConnectionId: randomUUID(), expectedVersion: 1 })
      .expect(404);
    expect(again.body.errorCode).toBe('github_not_connected');
  });

  it('refuses a stale PATCH without overwriting newer connection edits', async () => {
    const project = await createFixture();
    await linkGithubTokens(admin.id);
    mockGithub(defaultGithubHandler());
    const created = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    const secondChannel = await signedIn(admin)
      .post(project.channelsPath)
      .send({ name: 'GitHub updates' })
      .expect(201);
    await signedIn(admin)
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: created.body.id,
        expectedVersion: created.body.version,
        channelId: secondChannel.body.id,
      })
      .expect(200);

    const stale = await signedIn(admin)
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: created.body.id,
        expectedVersion: created.body.version,
        channelId: project.channelId,
      })
      .expect(409);
    expect(stale.body.errorCode).toBe('github_connection_conflict');

    const settings = await signedIn(admin).get(project.github).expect(200);
    expect(settings.body.connection).toMatchObject({
      id: created.body.id,
      version: 2,
      channelId: secondChannel.body.id,
    });
    const [row] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(row).toMatchObject({
      version: 2,
      channelId: secondChannel.body.id,
    });
  });

  it('refuses a stale PATCH after the connection was replaced', async () => {
    const project = await createFixture();
    await linkGithubTokens(admin.id);
    mockGithub(defaultGithubHandler());
    const original = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({
        expectedConnectionId: original.body.id,
        expectedVersion: original.body.version,
      })
      .expect(204);
    const replacement = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    expect(replacement.body.id).not.toBe(original.body.id);
    const secondChannel = await signedIn(admin)
      .post(project.channelsPath)
      .send({ name: 'GitHub updates' })
      .expect(201);

    const stale = await signedIn(admin)
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: original.body.id,
        expectedVersion: original.body.version,
        channelId: secondChannel.body.id,
      })
      .expect(409);
    expect(stale.body.errorCode).toBe('github_connection_conflict');

    const settings = await signedIn(admin).get(project.github).expect(200);
    expect(settings.body.connection).toMatchObject({
      id: replacement.body.id,
      version: 1,
      channelId: project.channelId,
    });
    const [row] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(row).toMatchObject({
      id: replacement.body.id,
      version: 1,
      channelId: project.channelId,
    });
  });

  it('refuses a stale DELETE and keeps replacement connection, PR and task link data', async () => {
    const project = await createFixture();
    await linkGithubTokens(admin.id);
    mockGithub(defaultGithubHandler());
    const original = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({
        expectedConnectionId: original.body.id,
        expectedVersion: original.body.version,
      })
      .expect(204);
    const replacement = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
      })
      .expect(201);
    const task = await signedIn(admin)
      .post(project.tasksPath)
      .send({ title: 'Linked PR task' })
      .expect(201);
    const now = new Date();
    const [pr] = await db
      .insert(githubPullRequests)
      .values({
        connectionId: replacement.body.id,
        number: 77,
        title: 'Linked PR',
        htmlUrl: 'https://github.com/octo/messenger/pull/77',
        authorLogin: 'octocat',
        state: 'open',
        headSha: 'a'.repeat(40),
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const [link] = await db
      .insert(taskPullRequests)
      .values({
        taskId: task.body.id as string,
        pullRequestId: pr.id,
        source: 'auto',
      })
      .returning();

    const staleReplacement = await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({
        expectedConnectionId: original.body.id,
        expectedVersion: original.body.version,
      })
      .expect(409);
    expect(staleReplacement.body.errorCode).toBe('github_connection_conflict');

    const updated = await signedIn(admin)
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: replacement.body.id,
        expectedVersion: replacement.body.version,
        autoTransitions: { reopenedStatusId: null },
      })
      .expect(200);
    expect(updated.body.version).toBe(2);

    const staleVersion = await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({
        expectedConnectionId: replacement.body.id,
        expectedVersion: replacement.body.version,
      })
      .expect(409);
    expect(staleVersion.body.errorCode).toBe('github_connection_conflict');

    const [connectionRow] = await db
      .select()
      .from(githubConnections)
      .where(eq(githubConnections.projectId, project.projectId));
    expect(connectionRow).toMatchObject({
      id: replacement.body.id,
      version: 2,
    });
    const [prRow] = await db
      .select({ id: githubPullRequests.id })
      .from(githubPullRequests)
      .where(eq(githubPullRequests.id, pr.id));
    expect(prRow).toEqual({ id: pr.id });
    const [linkRow] = await db
      .select({ id: taskPullRequests.id })
      .from(taskPullRequests)
      .where(eq(taskPullRequests.id, link.id));
    expect(linkRow).toEqual({ id: link.id });
  });

  it('maps a plain GitHub 403 to access denied and a rate-limited 403 to unavailable', async () => {
    const project = await createFixture();
    await linkGithubTokens(admin.id);
    const path = `${project.github}/installations/${INSTALLATION_ID}/repositories`;
    const repositoriesUrl = `https://api.github.com/user/installations/${INSTALLATION_ID}/repositories`;

    mockGithub((url) =>
      url.startsWith(repositoriesUrl)
        ? new Response(
            JSON.stringify({
              message: 'Resource not accessible by integration',
            }),
            {
              status: 403,
              headers: {
                'Content-Type': 'application/json',
                'X-RateLimit-Remaining': '4999',
              },
            },
          )
        : undefined,
    );
    const denied = await signedIn(admin).get(path).expect(403);
    expect(denied.body).toMatchObject({
      statusCode: 403,
      errorCode: 'github_installation_access_denied',
    });

    mockGithub((url) =>
      url.startsWith(repositoriesUrl)
        ? new Response(
            JSON.stringify({
              message:
                'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.',
            }),
            {
              status: 403,
              headers: {
                'Content-Type': 'application/json',
                'X-RateLimit-Remaining': '4999',
              },
            },
          )
        : undefined,
    );
    const limited = await signedIn(admin).get(path).expect(503);
    expect(limited.body).toMatchObject({
      statusCode: 503,
      errorCode: 'github_unavailable',
    });
  });

  it('rejects Developers with 403, non-members with 404 and invalid data with 400', async () => {
    const project = await createFixture();
    const routes = [
      ['get', project.github],
      ['get', `${project.github}/installations`],
      [
        'get',
        `${project.github}/installations/${INSTALLATION_ID}/repositories`,
      ],
      ['post', `${project.github}/connection`],
      ['patch', `${project.github}/connection`],
      ['delete', `${project.github}/connection`],
    ] as const;
    for (const [method, path] of routes) {
      const body =
        method === 'post'
          ? {
              installationId: INSTALLATION_ID,
              repositoryId: REPOSITORY_ID,
              channelId: project.channelId,
            }
          : method === 'patch'
            ? {
                expectedConnectionId: randomUUID(),
                expectedVersion: 1,
                channelId: project.channelId,
              }
            : undefined;
      const send = (user: TestUser) => {
        const req = signedIn(user)[method](path);
        if (!body) {
          return method === 'delete'
            ? req.query({
                expectedConnectionId: randomUUID(),
                expectedVersion: 1,
              })
            : req;
        }
        return req.send(body);
      };
      await send(developer).expect(403);
      await send(outsider).expect(404);
    }

    await signedIn(admin)
      .get('/api/workspaces/not-a-uuid/projects/not-a-uuid/github')
      .expect(400);
    await signedIn(admin)
      .get(`${project.github}/installations/not-a-number/repositories`)
      .expect(400);
    await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({})
      .expect(400);
    await signedIn(admin)
      .patch(`${project.github}/connection`)
      .send({})
      .expect(400);
    await signedIn(admin)
      .delete('/api/workspaces/not-a-uuid/projects/x/github/connection')
      .expect(400);

    const missing = await signedIn(admin)
      .patch(`${project.github}/connection`)
      .send({
        expectedConnectionId: randomUUID(),
        expectedVersion: 1,
        channelId: project.channelId,
      })
      .expect(404);
    expect(missing.body.errorCode).toBe('github_not_connected');
    const missingDelete = await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({ expectedConnectionId: randomUUID(), expectedVersion: 1 })
      .expect(404);
    expect(missingDelete.body.errorCode).toBe('github_not_connected');
    const badDelete = await signedIn(admin)
      .delete(`${project.github}/connection`)
      .query({ expectedConnectionId: randomUUID(), expectedVersion: 'bad' })
      .expect(400);
    expect(badDelete.body).toMatchObject({
      errorCode: 'validation_failed',
      errors: [{ path: 'expectedVersion' }],
    });

    await linkGithubTokens(admin.id);
    mockGithub(defaultGithubHandler());
    const foreignChannel = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: randomUUID(),
      })
      .expect(400);
    expect(foreignChannel.body.statusCode).toBe(400);
    const foreignStatus = await signedIn(admin)
      .post(`${project.github}/connection`)
      .send({
        installationId: INSTALLATION_ID,
        repositoryId: REPOSITORY_ID,
        channelId: project.channelId,
        autoTransitions: { mergedStatusId: randomUUID() },
      })
      .expect(400);
    expect(foreignStatus.body.statusCode).toBe(400);
  });
});
