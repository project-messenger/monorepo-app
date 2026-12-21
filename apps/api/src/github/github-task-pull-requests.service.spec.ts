import { fakeDatabase } from '../../test/fake-database.js';
import type { GithubOAuthClient } from '../auth/github.client.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import type { GithubAppClient } from './github-app.client.js';
import type { GithubIntegrationConfig } from './github-integration.config.js';
import type { GithubRepositoryAccessService } from './github-repository-access.service.js';
import {
  GithubTaskPullRequestsService,
  parsePullRequestUrl,
} from './github-task-pull-requests.service.js';

describe('parsePullRequestUrl', () => {
  it('parses a canonical GitHub pull request URL', () => {
    expect(
      parsePullRequestUrl('https://github.com/octo/messenger/pull/123'),
    ).toEqual({ owner: 'octo', repo: 'messenger', number: 123 });
    expect(
      parsePullRequestUrl('https://github.com/octo/messenger/pull/123/'),
    ).toEqual({ owner: 'octo', repo: 'messenger', number: 123 });
  });

  it.each([
    'http://github.com/octo/messenger/pull/1',
    'https://evil.example/octo/messenger/pull/1',
    'https://github.com/octo/messenger/issues/1',
    'https://github.com/octo/messenger/pull/0',
    'https://github.com/octo/messenger/pull/123/files',
    'not a url',
  ])('rejects %s', (url) => {
    expect(parsePullRequestUrl(url)).toBeNull();
  });
});

const ACCESS_ROW = {
  id: 'project-1',
  key: 'GIT',
  name: 'GitHub',
  description: '',
  workspaceRole: 'member',
  projectRole: 'developer',
};

function setup(answers: unknown[][]) {
  const { db, queries } = fakeDatabase(answers);
  const service = new GithubTaskPullRequestsService(
    db,
    {} as unknown as Pick<GithubOAuthClient, 'fetchPullRequest'>,
    {} as unknown as Pick<GithubAppClient, 'createInstallationToken'>,
    {} as unknown as Pick<GithubRepositoryAccessService, 'check'>,
    { isConfigured: () => true } as unknown as Pick<
      GithubIntegrationConfig,
      'isConfigured'
    >,
    {
      emitGithubPullRequestsUpdated: vi.fn(),
    } as unknown as Pick<ProjectRoomsService, 'emitGithubPullRequestsUpdated'>,
  );
  return { service, queries };
}

describe('GithubTaskPullRequestsService', () => {
  it('returns not_connected and an empty list when the project has no connection', async () => {
    const { service } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [],
    ]);

    await expect(
      service.findForTask('user-1', 'ws-1', 'project-1', 'task-1'),
    ).resolves.toEqual({ access: 'not_connected', pullRequests: [] });
  });

  it('allows reading an archived task PR list', async () => {
    const { service } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: new Date() }],
      [],
    ]);

    await expect(
      service.findForTask('user-1', 'ws-1', 'project-1', 'task-1'),
    ).resolves.toEqual({ access: 'not_connected', pullRequests: [] });
  });
});
