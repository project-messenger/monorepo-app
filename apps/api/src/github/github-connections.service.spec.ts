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
    fetchInstallationRepositories: vi.fn(async () => []),
    fetchUserInstallations: vi.fn(async () => []),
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
        viewer: { githubLogin: 'octocat' },
        connection: {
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

  it('does not report a GitHub login after tokens are cleared', async () => {
    const { service } = setup([
      [PROJECT_ROW],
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
    ).resolves.toMatchObject({ viewer: { githubLogin: null } });
  });

  it('returns configured false and no connection when settings are absent', async () => {
    const { service } = setup([[PROJECT_ROW], [], []], {
      configured: false,
    });

    await expect(service.findSettings(ME, WORKSPACE, PROJECT)).resolves.toEqual(
      {
        configured: false,
        installUrl: null,
        viewer: { githubLogin: null },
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
      [{ taskId: 'task-1' }, { taskId: 'task-2' }],
      [{ id: 'connection-1' }],
    ]);

    await service.removeConnection(ME, WORKSPACE, PROJECT);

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
});
