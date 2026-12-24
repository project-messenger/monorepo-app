import { GithubApiClient } from './github-api.client.js';

const TOKEN = 'gho_secret_access_token';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GithubApiClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('user repositories', () => {
    const configured = () => new GithubApiClient();
    const repo = (id: number, name: string, isPrivate = true) => ({
      id,
      full_name: `octo/${name}`,
      private: isPrivate,
      default_branch: 'main',
      html_url: `https://github.com/octo/${name}`,
      updated_at: '2026-12-22T11:00:00Z',
    });

    it('lists installation repositories for the user across pages', async () => {
      const firstPage = Array.from({ length: 100 }, (_, index) =>
        repo(index + 1, `repo-${index + 1}`),
      );
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ repositories: firstPage }))
        .mockResolvedValueOnce(
          jsonResponse({ repositories: [repo(101, 'last', false)] }),
        );
      vi.stubGlobal('fetch', fetchMock);

      const repositories = await configured().fetchInstallationRepositories(
        TOKEN,
        '123456789',
      );

      expect(repositories).toHaveLength(101);
      expect(repositories[0]).toEqual({
        id: '1',
        fullName: 'octo/repo-1',
        isPrivate: true,
        defaultBranch: 'main',
        htmlUrl: 'https://github.com/octo/repo-1',
        updatedAt: new Date('2026-12-22T11:00:00Z'),
      });
      expect(repositories[100]).toMatchObject({
        id: '101',
        fullName: 'octo/last',
        isPrivate: false,
      });
      expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
        'https://api.github.com/user/installations/123456789/repositories?per_page=100&page=1',
        'https://api.github.com/user/installations/123456789/repositories?per_page=100&page=2',
      ]);
      expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
        Authorization: `Bearer ${TOKEN}`,
      });
    });

    it('keeps the status when the installation is not accessible', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(jsonResponse({ message: 'Not Found' }, 404)),
      );

      await expect(
        configured().fetchInstallationRepositories(TOKEN, '123456789'),
      ).rejects.toMatchObject({
        message: 'GitHub installation repositories request failed with 404',
        status: 404,
      });
    });

    it('rejects a malformed repository in the response', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            jsonResponse({ repositories: [{ id: 1, full_name: 42 }] }),
          ),
      );

      await expect(
        configured().fetchInstallationRepositories(TOKEN, '123456789'),
      ).rejects.toThrow('GitHub repository response is invalid');
    });

    it('marks GitHub rate-limit responses as retryable', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
            status: 403,
            headers: {
              'Content-Type': 'application/json',
              'X-RateLimit-Remaining': '0',
            },
          }),
        ),
      );

      await expect(
        configured().fetchRepository(TOKEN, 'octo/messenger'),
      ).rejects.toMatchObject({
        status: 403,
        rateLimited: true,
      });
    });

    it('reads one pull request snapshot by owner/name and number', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(
        jsonResponse({
          number: 12,
          title: 'Fix task',
          body: 'Closes GIT-1',
          html_url: 'https://github.com/octo/messenger/pull/12',
          state: 'closed',
          draft: false,
          merged: true,
          merged_at: '2026-12-22T12:00:00Z',
          closed_at: '2026-12-22T12:00:00Z',
          created_at: '2026-12-22T10:00:00Z',
          updated_at: '2026-12-22T12:00:00Z',
          base: { repo: { id: 987654321 } },
          head: { sha: 'a'.repeat(40) },
          user: {
            login: 'octocat',
            avatar_url: 'https://avatars.githubusercontent.com/u/1',
          },
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const pr = await configured().fetchPullRequest(
        TOKEN,
        'octo/messenger',
        12,
        '987654321',
      );

      expect(pr).toMatchObject({
        number: 12,
        title: 'Fix task',
        body: 'Closes GIT-1',
        authorLogin: 'octocat',
        state: 'closed',
        merged: true,
        headSha: 'a'.repeat(40),
      });
      expect(pr.createdAt).toEqual(new Date('2026-12-22T10:00:00Z'));
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://api.github.com/repos/octo/messenger/pulls/12',
      );
    });

    it('rejects a pull request snapshot from another repository id', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          jsonResponse({
            number: 12,
            title: 'Fix task',
            body: '',
            html_url: 'https://github.com/octo/messenger/pull/12',
            state: 'open',
            draft: false,
            merged: false,
            merged_at: null,
            closed_at: null,
            created_at: '2026-12-22T10:00:00Z',
            updated_at: '2026-12-22T12:00:00Z',
            base: { repo: { id: 111111 } },
            head: { sha: 'a'.repeat(40) },
            user: { login: 'octocat' },
          }),
        ),
      );

      await expect(
        configured().fetchPullRequest(TOKEN, 'octo/messenger', 12, '987654321'),
      ).rejects.toThrow('GitHub pull request response is invalid');
    });

    it('reads one repository by owner/name and keeps a 404 status', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(repo(11, 'messenger')))
        .mockResolvedValueOnce(jsonResponse({}, 404));
      vi.stubGlobal('fetch', fetchMock);

      await expect(
        configured().fetchRepository(TOKEN, 'octo/messenger'),
      ).resolves.toMatchObject({ id: '11', fullName: 'octo/messenger' });
      await expect(
        configured().fetchRepository(TOKEN, 'octo/missing'),
      ).rejects.toMatchObject({ status: 404 });
      expect(fetchMock.mock.calls[0][0]).toBe(
        'https://api.github.com/repos/octo/messenger',
      );
    });
  });
  describe('user installations', () => {
    const configured = () => new GithubApiClient();
    const installation = (id: number, login: string, type = 'User') => ({
      id,
      account: { login, type },
    });

    it('lists accessible installations across pages with the user token', async () => {
      const firstPage = Array.from({ length: 100 }, (_, index) =>
        installation(index + 1, `user-${index + 1}`),
      );
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ installations: firstPage }))
        .mockResolvedValueOnce(
          jsonResponse({
            installations: [installation(101, 'octo-org', 'Organization')],
          }),
        );
      vi.stubGlobal('fetch', fetchMock);

      const installations = await configured().fetchUserInstallations(TOKEN);

      expect(installations).toHaveLength(101);
      expect(installations[0]).toEqual({
        id: '1',
        accountLogin: 'user-1',
        accountType: 'User',
      });
      expect(installations[100]).toEqual({
        id: '101',
        accountLogin: 'octo-org',
        accountType: 'Organization',
      });
      expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
        'https://api.github.com/user/installations?per_page=100&page=1',
        'https://api.github.com/user/installations?per_page=100&page=2',
      ]);
      expect(fetchMock.mock.calls[0][1].headers).toMatchObject({
        Authorization: `Bearer ${TOKEN}`,
      });
    });

    it('maps GitHub Enterprise installation accounts to a name and type', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce(
          jsonResponse({
            installations: [
              { id: 202, account: { name: 'Octo Corp', slug: 'octo-corp' } },
            ],
          }),
        ),
      );

      await expect(configured().fetchUserInstallations(TOKEN)).resolves.toEqual(
        [
          {
            id: '202',
            accountLogin: 'Octo Corp',
            accountType: 'Enterprise',
          },
        ],
      );
    });

    it('rejects malformed installation responses and keeps GitHub failure status', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(
            jsonResponse({
              installations: [{ id: 1, account: { login: 'octocat' } }],
            }),
          )
          .mockResolvedValueOnce(jsonResponse({ message: 'error' }, 500)),
      );

      await expect(configured().fetchUserInstallations(TOKEN)).rejects.toThrow(
        'GitHub installation response is invalid',
      );
      await expect(
        configured().fetchUserInstallations(TOKEN),
      ).rejects.toMatchObject({
        message: 'GitHub installations request failed with 500',
        status: 500,
      });
    });
  });
});
