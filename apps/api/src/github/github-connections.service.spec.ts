import { HttpException } from '@nestjs/common';
import { fakeDatabase } from '../../test/fake-database.js';
import { GithubOAuthError } from '../auth/github.client.js';
import type { GithubUserTokensService } from '../auth/github-user-tokens.service.js';
import type { GithubApiClient } from './github-api.client.js';
import {
  defaultAutoTransitions,
  GithubConnectionsService,
  resolveCreateAutoTransitions,
} from './github-connections.service.js';
import type { GithubIntegrationConfig } from './github-integration.config.js';
import type { GithubInstallation, GithubRepository } from './github.schema.js';

const ME = 'user-me';
const WORKSPACE = 'ws-1';
const PROJECT = 'project-1';
const STATUS_OPENED = 'status-opened';
const STATUS_DONE = 'status-done';
const STATUS_CLOSED = 'status-closed';
const STATUSES = [
  { id: STATUS_OPENED, name: ' На проверке ' },
  { id: STATUS_DONE, name: 'ГОТОВО' },
  { id: STATUS_CLOSED, name: 'Закрыто' },
];
const PROJECT_ROW = {
  id: PROJECT,
  key: 'KAN',
  name: 'Messenger',
  description: '',
  workspaceRole: 'member',
  projectRole: 'project_admin',
};

const CHANNEL = 'channel-1';
const REPOSITORY = {
  id: '987654321',
  fullName: 'octo/repo',
  isPrivate: true,
  defaultBranch: 'main',
  htmlUrl: 'https://github.com/octo/repo',
};
const CONNECTION_ROW = {
  id: 'connection-1',
  version: 1,
  repositoryId: REPOSITORY.id,
  repositoryFullName: REPOSITORY.fullName,
  repositoryPrivate: REPOSITORY.isPrivate,
  repositoryDefaultBranch: REPOSITORY.defaultBranch,
  repositoryHtmlUrl: REPOSITORY.htmlUrl,
  channelId: CHANNEL,
  openedStatusId: STATUS_OPENED,
  reopenedStatusId: STATUS_OPENED,
  mergedStatusId: STATUS_DONE,
  closedStatusId: null,
  createdAt: new Date('2026-12-22T10:00:00.000Z'),
  updatedAt: new Date('2026-12-22T11:00:00.000Z'),
};
const WORKSPACE_LOCK_ANSWERS = [
  [{ id: WORKSPACE, name: 'Workspace' }],
  [{ role: 'member' }],
  [PROJECT_ROW],
  [{ id: PROJECT }],
];

async function errorOf(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (err: unknown) => err,
  );
  if (!(error instanceof HttpException)) throw new Error('No HttpException');
  return { status: error.getStatus(), body: error.getResponse() };
}

function setup(answers: unknown[][], options: { configured?: boolean } = {}) {
  const { db, queries } = fakeDatabase(answers);
  const github = {
    fetchInstallationRepositories: vi.fn(
      async (
        _token: string,
        _installationId: string,
      ): Promise<GithubRepository[]> => [],
    ),
    fetchUserInstallations: vi.fn(
      async (_token: string): Promise<GithubInstallation[]> => [],
    ),
  };
  const tokens = {
    withValidToken: vi.fn(
      async (_userId: string, action: (token: string) => Promise<unknown>) =>
        action('ghu_token'),
    ),
  };
  const integration = {
    isConfigured: vi.fn(() => options.configured ?? true),
    installUrl: vi.fn(() =>
      (options.configured ?? true)
        ? 'https://github.com/apps/messenger-test/installations/new'
        : null,
    ),
  };
  const projectRooms = {
    emitGithubPullRequestsUpdated: vi.fn(),
  };
  const service = new GithubConnectionsService(
    db,
    github as unknown as Pick<
      GithubApiClient,
      'fetchInstallationRepositories' | 'fetchUserInstallations'
    >,
    tokens as unknown as Pick<GithubUserTokensService, 'withValidToken'>,
    integration as unknown as Pick<
      GithubIntegrationConfig,
      'isConfigured' | 'installUrl'
    >,
    projectRooms as never,
  );
  return { service, github, tokens, integration, projectRooms, queries };
}

describe('GitHub auto-transition helpers', () => {
  it('uses the existing columns named «На проверке» and «Готово» as defaults', () => {
    expect(defaultAutoTransitions(STATUSES)).toEqual({
      openedStatusId: STATUS_OPENED,
      reopenedStatusId: STATUS_OPENED,
      mergedStatusId: STATUS_DONE,
      closedStatusId: null,
    });
    expect(defaultAutoTransitions([{ id: 'x', name: 'Другое' }])).toEqual({
      openedStatusId: null,
      reopenedStatusId: null,
      mergedStatusId: null,
      closedStatusId: null,
    });
  });

  it('resolves omitted fields to defaults, keeps null and validates explicit ids', () => {
    expect(resolveCreateAutoTransitions(STATUSES, undefined)).toEqual({
      openedStatusId: STATUS_OPENED,
      reopenedStatusId: STATUS_OPENED,
      mergedStatusId: STATUS_DONE,
      closedStatusId: null,
    });
    expect(
      resolveCreateAutoTransitions(STATUSES, {
        openedStatusId: null,
        reopenedStatusId: STATUS_CLOSED,
        closedStatusId: STATUS_CLOSED,
      }),
    ).toEqual({
      openedStatusId: null,
      reopenedStatusId: STATUS_CLOSED,
      mergedStatusId: STATUS_DONE,
      closedStatusId: STATUS_CLOSED,
    });
    expect(() =>
      resolveCreateAutoTransitions(STATUSES, { mergedStatusId: 'foreign' }),
    ).toThrow('Status is not a status of this project');
  });
});

describe('GithubConnectionsService', () => {
  it('returns settings with the linked GitHub login and mapped connection', async () => {
    const createdAt = new Date('2026-12-22T10:00:00.000Z');
    const updatedAt = new Date('2026-12-22T11:00:00.000Z');
    const { service } = setup([
      [PROJECT_ROW],
      [{ passwordHash: 'hash' }],
      [
        {
          login: 'octocat',
          accessTokenEncrypted: 'v1.access',
          refreshTokenEncrypted: 'v1.refresh',
          refreshTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        },
      ],
      [
        {
          id: 'connection-1',
          version: 1,
          repositoryId: '987654321',
          repositoryFullName: 'octo/repo',
          repositoryPrivate: true,
          repositoryDefaultBranch: 'main',
          repositoryHtmlUrl: 'https://github.com/octo/repo',
          channelId: 'channel-1',
          openedStatusId: STATUS_OPENED,
          reopenedStatusId: STATUS_CLOSED,
          mergedStatusId: STATUS_DONE,
          closedStatusId: null,
          createdAt,
          updatedAt,
        },
      ],
    ]);

    await expect(service.findSettings(ME, WORKSPACE, PROJECT)).resolves.toEqual(
      {
        configured: true,
        installUrl: 'https://github.com/apps/messenger-test/installations/new',
        viewer: {
          githubLogin: 'octocat',
          githubLinked: true,
          hasPassword: true,
        },
        connection: {
          id: 'connection-1',
          version: 1,
          repository: {
            id: '987654321',
            fullName: 'octo/repo',
            isPrivate: true,
            defaultBranch: 'main',
            htmlUrl: 'https://github.com/octo/repo',
          },
          channelId: 'channel-1',
          autoTransitions: {
            openedStatusId: STATUS_OPENED,
            reopenedStatusId: STATUS_CLOSED,
            mergedStatusId: STATUS_DONE,
            closedStatusId: null,
          },
          createdAt: '2026-12-22T10:00:00.000Z',
          updatedAt: '2026-12-22T11:00:00.000Z',
        },
      },
    );
  });

  it('reports the link without a login after tokens are cleared', async () => {
    const { service } = setup([
      [PROJECT_ROW],
      [{ passwordHash: null }],
      [
        {
          login: 'octocat',
          accessTokenEncrypted: null,
          refreshTokenEncrypted: null,
          refreshTokenExpiresAt: null,
        },
      ],
      [],
    ]);

    await expect(
      service.findSettings(ME, WORKSPACE, PROJECT),
    ).resolves.toMatchObject({
      viewer: { githubLogin: null, githubLinked: true, hasPassword: false },
    });
  });

  it('returns configured false and no connection when settings are absent', async () => {
    const { service } = setup(
      [[PROJECT_ROW], [{ passwordHash: null }], [], []],
      {
        configured: false,
      },
    );

    await expect(service.findSettings(ME, WORKSPACE, PROJECT)).resolves.toEqual(
      {
        configured: false,
        installUrl: null,
        viewer: {
          githubLogin: null,
          githubLinked: false,
          hasPassword: false,
        },
        connection: null,
      },
    );
  });

  it('answers 403 to a Developer and 404 to a non-member', async () => {
    const developer = setup([[{ ...PROJECT_ROW, projectRole: 'developer' }]]);
    const nonMember = setup([
      [{ ...PROJECT_ROW, workspaceRole: 'owner', projectRole: null }],
    ]);

    expect(
      await errorOf(developer.service.findSettings(ME, WORKSPACE, PROJECT)),
    ).toMatchObject({ status: 403 });
    expect(
      await errorOf(nonMember.service.findSettings(ME, WORKSPACE, PROJECT)),
    ).toMatchObject({ status: 404 });
  });

  it('answers 503 github_not_configured before calling GitHub', async () => {
    const { service, tokens } = setup([[PROJECT_ROW]], {
      configured: false,
    });

    expect(
      await errorOf(
        service.listInstallationRepositories(
          ME,
          WORKSPACE,
          PROJECT,
          '123456789',
        ),
      ),
    ).toMatchObject({
      status: 503,
      body: { errorCode: 'github_not_configured' },
    });
    expect(tokens.withValidToken).not.toHaveBeenCalled();
  });

  it('maps missing GitHub link, missing installation and GitHub outage', async () => {
    const noLink = setup([[PROJECT_ROW]]);
    noLink.tokens.withValidToken.mockResolvedValue(null);
    expect(
      await errorOf(
        noLink.service.listInstallationRepositories(
          ME,
          WORKSPACE,
          PROJECT,
          '123456789',
        ),
      ),
    ).toMatchObject({
      status: 403,
      body: { errorCode: 'github_authorization_required' },
    });

    const missing = setup([[PROJECT_ROW]]);
    missing.tokens.withValidToken.mockRejectedValue(
      new GithubOAuthError('not found', { status: 404 }),
    );
    expect(
      await errorOf(
        missing.service.listInstallationRepositories(
          ME,
          WORKSPACE,
          PROJECT,
          '123456789',
        ),
      ),
    ).toMatchObject({
      status: 404,
      body: { errorCode: 'github_installation_not_found' },
    });

    const denied = setup([[PROJECT_ROW]]);
    denied.tokens.withValidToken.mockRejectedValue(
      new GithubOAuthError('forbidden', { status: 403 }),
    );
    expect(
      await errorOf(
        denied.service.listInstallationRepositories(
          ME,
          WORKSPACE,
          PROJECT,
          '123456789',
        ),
      ),
    ).toMatchObject({
      status: 403,
      body: { errorCode: 'github_installation_access_denied' },
    });

    const deniedCreate = setup([[PROJECT_ROW]]);
    deniedCreate.tokens.withValidToken.mockRejectedValue(
      new GithubOAuthError('forbidden', { status: 403 }),
    );
    expect(
      await errorOf(
        deniedCreate.service.createConnection(ME, WORKSPACE, PROJECT, {
          installationId: '123456789',
          repositoryId: REPOSITORY.id,
          channelId: CHANNEL,
        }),
      ),
    ).toMatchObject({
      status: 403,
      body: { errorCode: 'github_installation_access_denied' },
    });

    const rateLimited = setup([[PROJECT_ROW]]);
    rateLimited.tokens.withValidToken.mockRejectedValue(
      new GithubOAuthError('rate limit', { status: 403, rateLimited: true }),
    );
    expect(
      await errorOf(
        rateLimited.service.listInstallationRepositories(
          ME,
          WORKSPACE,
          PROJECT,
          '123456789',
        ),
      ),
    ).toMatchObject({
      status: 503,
      body: { errorCode: 'github_unavailable' },
    });

    const outage = setup([[PROJECT_ROW]]);
    outage.tokens.withValidToken.mockRejectedValue(
      new GithubOAuthError('unavailable', { status: 500 }),
    );
    expect(
      await errorOf(
        outage.service.listInstallationRepositories(
          ME,
          WORKSPACE,
          PROJECT,
          '123456789',
        ),
      ),
    ).toMatchObject({
      status: 503,
      body: { errorCode: 'github_unavailable' },
    });
  });

  it('lists GitHub App installations accessible to the current user', async () => {
    const { service, github, tokens } = setup([[PROJECT_ROW]]);
    github.fetchUserInstallations.mockResolvedValue([
      { id: '123456789', accountLogin: 'octocat', accountType: 'User' },
    ]);

    await expect(
      service.listInstallations(ME, WORKSPACE, PROJECT),
    ).resolves.toEqual([
      { id: '123456789', accountLogin: 'octocat', accountType: 'User' },
    ]);
    expect(github.fetchUserInstallations).toHaveBeenCalledWith('ghu_token');
    expect(tokens.withValidToken).toHaveBeenCalledWith(
      ME,
      expect.any(Function),
    );
  });

  it('maps installation list failures like other GitHub calls', async () => {
    const notConfigured = setup([[PROJECT_ROW]], { configured: false });
    expect(
      await errorOf(
        notConfigured.service.listInstallations(ME, WORKSPACE, PROJECT),
      ),
    ).toMatchObject({
      status: 503,
      body: { errorCode: 'github_not_configured' },
    });
    expect(notConfigured.tokens.withValidToken).not.toHaveBeenCalled();

    const noLink = setup([[PROJECT_ROW]]);
    noLink.tokens.withValidToken.mockResolvedValue(null);
    expect(
      await errorOf(noLink.service.listInstallations(ME, WORKSPACE, PROJECT)),
    ).toMatchObject({
      status: 403,
      body: { errorCode: 'github_authorization_required' },
    });

    const outage = setup([[PROJECT_ROW]]);
    outage.tokens.withValidToken.mockRejectedValue(
      new GithubOAuthError('unavailable', { status: 500 }),
    );
    expect(
      await errorOf(outage.service.listInstallations(ME, WORKSPACE, PROJECT)),
    ).toMatchObject({
      status: 503,
      body: { errorCode: 'github_unavailable' },
    });

    const developer = setup([[{ ...PROJECT_ROW, projectRole: 'developer' }]]);
    expect(
      await errorOf(
        developer.service.listInstallations(ME, WORKSPACE, PROJECT),
      ),
    ).toMatchObject({ status: 403 });
    expect(developer.tokens.withValidToken).not.toHaveBeenCalled();
  });

  it('emits PR updates for linked tasks after disconnecting a repository', async () => {
    const { service, projectRooms } = setup([
      [{ id: WORKSPACE, name: 'Workspace' }],
      [{ role: 'member' }],
      [PROJECT_ROW],
      [{ id: PROJECT }],
      [CONNECTION_ROW],
      [{ taskId: 'task-1' }, { taskId: 'task-2' }],
      [{ id: 'connection-1' }],
    ]);

    await service.removeConnection(ME, WORKSPACE, PROJECT, {
      expectedConnectionId: CONNECTION_ROW.id,
      expectedVersion: CONNECTION_ROW.version,
    });

    expect(projectRooms.emitGithubPullRequestsUpdated).toHaveBeenCalledWith(
      PROJECT,
      ['task-1', 'task-2'],
    );
  });

  it('refuses to connect a repository not returned for the verified installation', async () => {
    const { service } = setup([[PROJECT_ROW]]);

    expect(
      await errorOf(
        service.createConnection(ME, WORKSPACE, PROJECT, {
          installationId: '123456789',
          repositoryId: '987654321',
          channelId: 'channel-1',
        }),
      ),
    ).toMatchObject({
      status: 404,
      body: { errorCode: 'github_repository_not_found' },
    });
  });

  it('saves repository metadata and default auto-transitions when connecting', async () => {
    const { service, github, tokens, queries } = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [{ id: CHANNEL }],
      STATUSES,
      [CONNECTION_ROW],
    ]);
    github.fetchInstallationRepositories.mockResolvedValue([REPOSITORY]);

    await expect(
      service.createConnection(ME, WORKSPACE, PROJECT, {
        installationId: '123456789',
        repositoryId: REPOSITORY.id,
        channelId: CHANNEL,
      }),
    ).resolves.toEqual({
      id: CONNECTION_ROW.id,
      version: CONNECTION_ROW.version,
      repository: REPOSITORY,
      channelId: CHANNEL,
      autoTransitions: {
        openedStatusId: STATUS_OPENED,
        reopenedStatusId: STATUS_OPENED,
        mergedStatusId: STATUS_DONE,
        closedStatusId: null,
      },
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T11:00:00.000Z',
    });
    expect(github.fetchInstallationRepositories).toHaveBeenCalledWith(
      'ghu_token',
      '123456789',
    );
    expect(tokens.withValidToken).toHaveBeenCalledWith(
      ME,
      expect.any(Function),
    );
    const insert = queries.find((query) => query.kind === 'insert');
    expect(insert?.args.values).toMatchObject({
      projectId: PROJECT,
      installationId: '123456789',
      repositoryId: REPOSITORY.id,
      repositoryFullName: REPOSITORY.fullName,
      repositoryPrivate: REPOSITORY.isPrivate,
      repositoryDefaultBranch: REPOSITORY.defaultBranch,
      repositoryHtmlUrl: REPOSITORY.htmlUrl,
      channelId: CHANNEL,
      openedStatusId: STATUS_OPENED,
      reopenedStatusId: STATUS_OPENED,
      mergedStatusId: STATUS_DONE,
      closedStatusId: null,
      createdBy: ME,
    });
  });

  it('rejects a foreign channel or status on creation without inserting', async () => {
    const badChannel = setup([[PROJECT_ROW], ...WORKSPACE_LOCK_ANSWERS, []]);
    badChannel.github.fetchInstallationRepositories.mockResolvedValue([
      REPOSITORY,
    ]);
    expect(
      await errorOf(
        badChannel.service.createConnection(ME, WORKSPACE, PROJECT, {
          installationId: '123456789',
          repositoryId: REPOSITORY.id,
          channelId: 'foreign-channel',
        }),
      ),
    ).toMatchObject({
      status: 400,
      body: { message: 'Channel is not a channel of this project' },
    });
    expect(badChannel.queries.some((query) => query.kind === 'insert')).toBe(
      false,
    );

    const badStatus = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [{ id: CHANNEL }],
      STATUSES,
    ]);
    badStatus.github.fetchInstallationRepositories.mockResolvedValue([
      REPOSITORY,
    ]);
    expect(
      await errorOf(
        badStatus.service.createConnection(ME, WORKSPACE, PROJECT, {
          installationId: '123456789',
          repositoryId: REPOSITORY.id,
          channelId: CHANNEL,
          autoTransitions: { mergedStatusId: 'foreign-status' },
        }),
      ),
    ).toMatchObject({
      status: 400,
      body: { message: 'Status is not a status of this project' },
    });
    expect(badStatus.queries.some((query) => query.kind === 'insert')).toBe(
      false,
    );
  });

  it('updates only supplied connection fields and clears a transition with null', async () => {
    const updatedAt = new Date('2026-12-22T12:00:00.000Z');
    const { service, queries } = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [CONNECTION_ROW],
      STATUSES,
      [{ ...CONNECTION_ROW, version: 2, reopenedStatusId: null, updatedAt }],
    ]);

    await expect(
      service.updateConnection(ME, WORKSPACE, PROJECT, {
        expectedConnectionId: CONNECTION_ROW.id,
        expectedVersion: CONNECTION_ROW.version,
        autoTransitions: { reopenedStatusId: null },
      }),
    ).resolves.toEqual({
      id: CONNECTION_ROW.id,
      version: 2,
      repository: REPOSITORY,
      channelId: CHANNEL,
      autoTransitions: {
        openedStatusId: STATUS_OPENED,
        reopenedStatusId: null,
        mergedStatusId: STATUS_DONE,
        closedStatusId: null,
      },
      createdAt: '2026-12-22T10:00:00.000Z',
      updatedAt: '2026-12-22T12:00:00.000Z',
    });
    const update = queries.find((query) => query.kind === 'update');
    expect(update?.args.set).toEqual({
      version: 2,
      openedStatusId: STATUS_OPENED,
      reopenedStatusId: null,
      mergedStatusId: STATUS_DONE,
      closedStatusId: null,
      updatedAt: expect.any(Date),
    });
  });

  it('updates the channel without changing transition rules', async () => {
    const updatedAt = new Date('2026-12-22T12:00:00.000Z');
    const { service, queries } = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [CONNECTION_ROW],
      [{ id: 'channel-2' }],
      [{ ...CONNECTION_ROW, version: 2, channelId: 'channel-2', updatedAt }],
    ]);

    await expect(
      service.updateConnection(ME, WORKSPACE, PROJECT, {
        expectedConnectionId: CONNECTION_ROW.id,
        expectedVersion: CONNECTION_ROW.version,
        channelId: 'channel-2',
      }),
    ).resolves.toMatchObject({ channelId: 'channel-2', version: 2 });
    const update = queries.find((query) => query.kind === 'update');
    expect(update?.args.set).toEqual({
      version: 2,
      channelId: 'channel-2',
      updatedAt: expect.any(Date),
    });
  });

  it('rejects a stale or replaced connection on update without writing', async () => {
    const staleVersion = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [CONNECTION_ROW],
    ]);
    expect(
      await errorOf(
        staleVersion.service.updateConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: CONNECTION_ROW.id,
          expectedVersion: CONNECTION_ROW.version + 1,
          channelId: 'channel-2',
        }),
      ),
    ).toMatchObject({
      status: 409,
      body: { errorCode: 'github_connection_conflict' },
    });
    expect(staleVersion.queries.some((query) => query.kind === 'update')).toBe(
      false,
    );

    const replaced = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [CONNECTION_ROW],
    ]);
    expect(
      await errorOf(
        replaced.service.updateConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: 'previous-connection',
          expectedVersion: CONNECTION_ROW.version,
          channelId: 'channel-2',
        }),
      ),
    ).toMatchObject({
      status: 409,
      body: { errorCode: 'github_connection_conflict' },
    });
    expect(replaced.queries.some((query) => query.kind === 'update')).toBe(
      false,
    );
  });

  it('rejects a foreign channel or status on update without writing', async () => {
    const badChannel = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [CONNECTION_ROW],
      [],
    ]);
    expect(
      await errorOf(
        badChannel.service.updateConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: CONNECTION_ROW.id,
          expectedVersion: CONNECTION_ROW.version,
          channelId: 'foreign-channel',
        }),
      ),
    ).toMatchObject({
      status: 400,
      body: { message: 'Channel is not a channel of this project' },
    });
    expect(badChannel.queries.some((query) => query.kind === 'update')).toBe(
      false,
    );

    const badStatus = setup([
      [PROJECT_ROW],
      ...WORKSPACE_LOCK_ANSWERS,
      [CONNECTION_ROW],
      STATUSES,
    ]);
    expect(
      await errorOf(
        badStatus.service.updateConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: CONNECTION_ROW.id,
          expectedVersion: CONNECTION_ROW.version,
          autoTransitions: { closedStatusId: 'foreign-status' },
        }),
      ),
    ).toMatchObject({
      status: 400,
      body: { message: 'Status is not a status of this project' },
    });
    expect(badStatus.queries.some((query) => query.kind === 'update')).toBe(
      false,
    );
  });

  it('answers github_not_connected when updating or removing a missing connection', async () => {
    const missingUpdate = setup([[PROJECT_ROW], ...WORKSPACE_LOCK_ANSWERS, []]);
    expect(
      await errorOf(
        missingUpdate.service.updateConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: CONNECTION_ROW.id,
          expectedVersion: CONNECTION_ROW.version,
          channelId: CHANNEL,
        }),
      ),
    ).toMatchObject({
      status: 404,
      body: { errorCode: 'github_not_connected' },
    });

    const missingRemove = setup([...WORKSPACE_LOCK_ANSWERS, []]);
    expect(
      await errorOf(
        missingRemove.service.removeConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: CONNECTION_ROW.id,
          expectedVersion: CONNECTION_ROW.version,
        }),
      ),
    ).toMatchObject({
      status: 404,
      body: { errorCode: 'github_not_connected' },
    });
  });

  it('rejects a stale or replaced connection on remove without deleting', async () => {
    const staleVersion = setup([
      ...WORKSPACE_LOCK_ANSWERS,
      [{ ...CONNECTION_ROW, version: 2 }],
    ]);
    expect(
      await errorOf(
        staleVersion.service.removeConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: CONNECTION_ROW.id,
          expectedVersion: CONNECTION_ROW.version,
        }),
      ),
    ).toMatchObject({
      status: 409,
      body: { errorCode: 'github_connection_conflict' },
    });
    expect(staleVersion.queries.some((query) => query.kind === 'delete')).toBe(
      false,
    );

    const replaced = setup([...WORKSPACE_LOCK_ANSWERS, [CONNECTION_ROW]]);
    expect(
      await errorOf(
        replaced.service.removeConnection(ME, WORKSPACE, PROJECT, {
          expectedConnectionId: 'previous-connection',
          expectedVersion: CONNECTION_ROW.version,
        }),
      ),
    ).toMatchObject({
      status: 409,
      body: { errorCode: 'github_connection_conflict' },
    });
    expect(replaced.queries.some((query) => query.kind === 'delete')).toBe(
      false,
    );
  });

  it('removes the project connection', async () => {
    const { service, queries } = setup([
      ...WORKSPACE_LOCK_ANSWERS,
      [CONNECTION_ROW],
      [],
      [{ id: 'connection-1' }],
    ]);

    await expect(
      service.removeConnection(ME, WORKSPACE, PROJECT, {
        expectedConnectionId: CONNECTION_ROW.id,
        expectedVersion: CONNECTION_ROW.version,
      }),
    ).resolves.toBeUndefined();
    expect(queries.some((query) => query.kind === 'delete')).toBe(true);
  });
});
