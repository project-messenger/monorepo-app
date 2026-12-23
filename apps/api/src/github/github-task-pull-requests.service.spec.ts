import { ConflictException, HttpException } from '@nestjs/common';
import { fakeDatabase } from '../../test/fake-database.js';
import type { ProjectRoomsService } from '../realtime/project-rooms.js';
import type { GithubApiClient } from './github-api.client.js';
import type { GithubAppClient } from './github-app.client.js';
import type { GithubIntegrationConfig } from './github-integration.config.js';
import type { GithubRepositoryAccessService } from './github-repository-access.service.js';
import type { GithubPullRequestRow } from './github-pull-requests.store.js';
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

function setup(
  answers: unknown[][],
  mocks: {
    github?: Partial<Pick<GithubApiClient, 'fetchPullRequest'>>;
    appClient?: Partial<Pick<GithubAppClient, 'createInstallationToken'>>;
    access?: Partial<Pick<GithubRepositoryAccessService, 'check'>>;
    integration?: Partial<Pick<GithubIntegrationConfig, 'isConfigured'>>;
  } = {},
) {
  const { db, queries } = fakeDatabase(answers);
  const github = {
    fetchPullRequest: vi.fn(),
    ...mocks.github,
  };
  const appClient = {
    createInstallationToken: vi.fn(),
    ...mocks.appClient,
  };
  const access = {
    check: vi.fn(async () => 'granted'),
    ...mocks.access,
  };
  const integration = {
    isConfigured: () => true,
    ...mocks.integration,
  };
  const projectRooms = {
    emitGithubPullRequestsUpdated: vi.fn(),
  };
  const service = new GithubTaskPullRequestsService(
    db,
    github as unknown as Pick<GithubApiClient, 'fetchPullRequest'>,
    appClient as unknown as Pick<GithubAppClient, 'createInstallationToken'>,
    access as unknown as Pick<GithubRepositoryAccessService, 'check'>,
    integration as unknown as Pick<GithubIntegrationConfig, 'isConfigured'>,
    projectRooms as unknown as Pick<
      ProjectRoomsService,
      'emitGithubPullRequestsUpdated'
    >,
  );
  return { service, queries, github, appClient, access, projectRooms };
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

  it('returns task pull requests after rechecking the connection visibility', async () => {
    const connection = {
      id: 'conn-1',
      installationId: '123',
      repositoryId: '987654321',
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: false,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
    };
    const pr = {
      id: 'pr-1',
      connectionId: 'conn-1',
      number: 7,
      title: 'Public PR',
      body: '',
      htmlUrl: 'https://github.com/octo/messenger/pull/7',
      authorLogin: 'octocat',
      authorAvatarUrl: null,
      state: 'open',
      isDraft: false,
      headSha: 'a'.repeat(40),
      checksState: null,
      checksTotal: null,
      checksPassed: null,
      checksFailed: null,
      checksPending: null,
      checksUpdatedAt: null,
      openedProcessedAt: null,
      reopenedProcessedAt: null,
      reopenedProcessedDeliveryId: null,
      closedProcessedAt: null,
      closedProcessedDeliveryId: null,
      mergeProcessedAt: null,
      createdAt: new Date('2026-12-22T10:00:00Z'),
      updatedAt: new Date('2026-12-22T10:00:00Z'),
      mergedAt: null,
      closedAt: null,
    };
    const { service } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [connection],
      [pr],
      [connection],
    ]);

    await expect(
      service.findForTask('user-1', 'ws-1', 'project-1', 'task-1'),
    ).resolves.toMatchObject({
      access: 'granted',
      pullRequests: [
        {
          id: 'pr-1',
          number: 7,
          repository: { isPrivate: false },
        },
      ],
    });
  });

  it('aborts reading task pull requests when the repository became private', async () => {
    const publicConnection = {
      id: 'conn-1',
      installationId: '123',
      repositoryId: '987654321',
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: false,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
    };
    const privateConnection = {
      ...publicConnection,
      repositoryPrivate: true,
    };
    const { service } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [publicConnection],
      [],
      [privateConnection],
    ]);

    const error = await service
      .findForTask('user-1', 'ws-1', 'project-1', 'task-1')
      .then(
        () => undefined,
        (err: unknown) => err,
      );

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
    expect((error as HttpException).getResponse()).toMatchObject({
      errorCode: 'github_unavailable',
    });
  });

  it('rejects a task archived while a manual link waited for the project lock', async () => {
    const connection = {
      id: 'conn-1',
      installationId: '123',
      repositoryId: '987654321',
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: true,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
    };
    const { service, queries, appClient, github } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [connection],
      [{ id: 'pr-1' }],
      [{ id: 'ws-1' }],
      [{ role: 'member' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [{ id: 'project-1' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: new Date() }],
    ]);

    const error = await service
      .link(
        'user-1',
        'ws-1',
        'project-1',
        'task-1',
        'https://github.com/octo/messenger/pull/77',
      )
      .then(
        () => undefined,
        (err: unknown) => err,
      );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      errorCode: 'task_archived',
    });
    expect(appClient.createInstallationToken).not.toHaveBeenCalled();
    expect(github.fetchPullRequest).not.toHaveBeenCalled();
    expect(queries.some((query) => query.kind === 'update')).toBe(false);
  });

  it('rejects a task archived while a manual unlink waited for the project lock', async () => {
    const connection = {
      id: 'conn-1',
      installationId: '123',
      repositoryId: '987654321',
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: true,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
    };
    const { service, queries } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [connection],
      [{ id: 'ws-1' }],
      [{ role: 'member' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [{ id: 'project-1' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: new Date() }],
    ]);

    const error = await service
      .unlink('user-1', 'ws-1', 'project-1', 'task-1', 'pr-1')
      .then(
        () => undefined,
        (err: unknown) => err,
      );

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      errorCode: 'task_archived',
    });
    expect(queries.some((query) => query.kind === 'update')).toBe(false);
  });

  it('scopes the installation token and PR lookup to the connected repository', async () => {
    const connection = {
      id: 'conn-1',
      installationId: '123',
      repositoryId: '987654321',
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: true,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
    };
    const snapshot = {
      number: 77,
      title: 'Manual PR',
      body: '',
      htmlUrl: 'https://github.com/octo/messenger/pull/77',
      authorLogin: 'octocat',
      authorAvatarUrl: null,
      state: 'open' as const,
      isDraft: false,
      headSha: 'a'.repeat(40),
      createdAt: new Date('2026-12-22T10:00:00Z'),
      updatedAt: new Date('2026-12-22T10:00:00Z'),
      merged: false,
      mergedAt: null,
      closedAt: null,
    };
    const linkedRow: GithubPullRequestRow = {
      id: 'pr-77',
      connectionId: connection.id,
      number: 77,
      title: 'Manual PR',
      body: '',
      htmlUrl: snapshot.htmlUrl,
      authorLogin: 'octocat',
      authorAvatarUrl: null,
      state: 'open',
      isDraft: false,
      headSha: snapshot.headSha,
      checksState: null,
      checksTotal: null,
      checksPassed: null,
      checksFailed: null,
      checksPending: null,
      checksUpdatedAt: null,
      openedProcessedAt: null,
      reopenedProcessedAt: null,
      reopenedProcessedDeliveryId: null,
      closedProcessedAt: null,
      closedProcessedDeliveryId: null,
      mergeProcessedAt: null,
      createdAt: snapshot.createdAt,
      updatedAt: snapshot.updatedAt,
      mergedAt: null,
      closedAt: null,
    };
    const { service, appClient, github, projectRooms } = setup(
      [
        [ACCESS_ROW],
        [{ id: 'task-1', archivedAt: null }],
        [connection],
        [],
        [{ id: 'ws-1' }],
        [{ role: 'member' }],
        [ACCESS_ROW],
        [{ id: 'task-1', archivedAt: null }],
        [{ id: 'project-1' }],
        [ACCESS_ROW],
        [{ id: 'task-1', archivedAt: null }],
        [connection],
        [],
        [],
        [],
        [linkedRow],
        [],
        [],
      ],
      {
        appClient: {
          createInstallationToken: vi.fn(async () => ({
            token: 'ghs_token',
            expiresAt: new Date(),
          })),
        },
        github: { fetchPullRequest: vi.fn(async () => snapshot) },
      },
    );

    await expect(
      service.link(
        'user-1',
        'ws-1',
        'project-1',
        'task-1',
        'https://github.com/octo/messenger/pull/77',
      ),
    ).resolves.toMatchObject({ id: 'pr-77', number: 77 });

    expect(appClient.createInstallationToken).toHaveBeenCalledWith(
      connection.installationId,
      [connection.repositoryId],
    );
    expect(github.fetchPullRequest).toHaveBeenCalledWith(
      'ghs_token',
      connection.repositoryFullName,
      77,
      connection.repositoryId,
    );
    expect(projectRooms.emitGithubPullRequestsUpdated).toHaveBeenCalledWith(
      'project-1',
      ['task-1'],
    );
  });

  it('aborts a manual link when the repository became private after the access check', async () => {
    const publicConnection = {
      id: 'conn-1',
      installationId: '123',
      repositoryId: '987654321',
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: false,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
    };
    const privateConnection = {
      ...publicConnection,
      repositoryPrivate: true,
    };
    const { service, appClient, github } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [publicConnection],
      [{ id: 'pr-1' }],
      [{ id: 'ws-1' }],
      [{ role: 'member' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [{ id: 'project-1' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [privateConnection],
    ]);

    const error = await service
      .link(
        'user-1',
        'ws-1',
        'project-1',
        'task-1',
        'https://github.com/octo/messenger/pull/77',
      )
      .then(
        () => undefined,
        (err: unknown) => err,
      );

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
    expect((error as HttpException).getResponse()).toMatchObject({
      errorCode: 'github_unavailable',
    });
    expect(appClient.createInstallationToken).not.toHaveBeenCalled();
    expect(github.fetchPullRequest).not.toHaveBeenCalled();
  });

  it('aborts a manual unlink when the repository became private after the access check', async () => {
    const publicConnection = {
      id: 'conn-1',
      installationId: '123',
      repositoryId: '987654321',
      repositoryFullName: 'octo/messenger',
      repositoryPrivate: false,
      repositoryDefaultBranch: 'main',
      repositoryHtmlUrl: 'https://github.com/octo/messenger',
    };
    const privateConnection = {
      ...publicConnection,
      repositoryPrivate: true,
    };
    const { service } = setup([
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [publicConnection],
      [{ id: 'ws-1' }],
      [{ role: 'member' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [{ id: 'project-1' }],
      [ACCESS_ROW],
      [{ id: 'task-1', archivedAt: null }],
      [privateConnection],
    ]);

    const error = await service
      .unlink('user-1', 'ws-1', 'project-1', 'task-1', 'pr-1')
      .then(
        () => undefined,
        (err: unknown) => err,
      );

    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(503);
    expect((error as HttpException).getResponse()).toMatchObject({
      errorCode: 'github_unavailable',
    });
  });
});
