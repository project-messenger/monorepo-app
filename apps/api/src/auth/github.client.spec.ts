import type { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import { GithubOAuthClient, GithubOAuthError } from './github.client.js';

const CLIENT_ID = 'client-id-test';
const CLIENT_SECRET = 'client-secret-test';
const TOKEN = 'gho_secret_access_token';
const REFRESH = 'ghr_secret_refresh_token';

type ConfigValues = Partial<Record<keyof Env, string | undefined>>;

function config(values: ConfigValues): ConfigService<Env, true> {
  return {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GithubOAuthClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('configuration', () => {
    it('needs both the client id and the secret', () => {
      expect(
        new GithubOAuthClient(
          config({ GITHUB_CLIENT_ID: CLIENT_ID }),
        ).isConfigured(),
      ).toBe(false);
      expect(
        new GithubOAuthClient(
          config({ GITHUB_CLIENT_SECRET: CLIENT_SECRET }),
        ).isConfigured(),
      ).toBe(false);
      expect(
        new GithubOAuthClient(
          config({
            GITHUB_CLIENT_ID: CLIENT_ID,
            GITHUB_CLIENT_SECRET: CLIENT_SECRET,
          }),
        ).isConfigured(),
      ).toBe(true);
    });

    it('builds the authorize URL with the state and callback', () => {
      const client = new GithubOAuthClient(
        config({
          GITHUB_CLIENT_ID: CLIENT_ID,
          GITHUB_CLIENT_SECRET: CLIENT_SECRET,
        }),
      );

      const url = new URL(
        client.authorizeUrl(
          'state-123',
          'http://localhost:3001/api/auth/github/callback',
        ),
      );

      expect(url.origin + url.pathname).toBe(
        'https://github.com/login/oauth/authorize',
      );
      expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
      expect(url.searchParams.get('state')).toBe('state-123');
      expect(url.searchParams.get('redirect_uri')).toBe(
        'http://localhost:3001/api/auth/github/callback',
      );
      expect(url.searchParams.get('scope')).toBe('offline_access');
    });

    it('throws a fixed error without credentials when not configured', () => {
      const client = new GithubOAuthClient(config({}));
      expect(() =>
        client.authorizeUrl('state-123', 'http://localhost/cb'),
      ).toThrow(new GithubOAuthError('GitHub OAuth is not configured'));
    });
  });

  describe('exchangeCode', () => {
    const configured = () =>
      new GithubOAuthClient(
        config({
          GITHUB_CLIENT_ID: CLIENT_ID,
          GITHUB_CLIENT_SECRET: CLIENT_SECRET,
        }),
      );

    it('posts the code on the server and returns the expiring tokens', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        jsonResponse({
          access_token: TOKEN,
          refresh_token: REFRESH,
          expires_in: 28800,
          refresh_token_expires_in: 15897600,
          token_type: 'bearer',
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const before = Date.now();
      const tokens = await configured().exchangeCode(
        'code-123',
        'http://localhost:3001/cb',
      );

      expect(tokens).toMatchObject({
        accessToken: TOKEN,
        refreshToken: REFRESH,
      });
      expect(tokens.accessTokenExpiresAt?.getTime()).toBeGreaterThanOrEqual(
        before + 28800 * 1000,
      );
      expect(tokens.refreshTokenExpiresAt?.getTime()).toBeGreaterThanOrEqual(
        before + 15897600 * 1000,
      );

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://github.com/login/oauth/access_token');
      expect(init.method).toBe('POST');
      expect(init.headers).toMatchObject({
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      });
      expect(init.body).toBe(
        new URLSearchParams({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code: 'code-123',
          redirect_uri: 'http://localhost:3001/cb',
        }).toString(),
      );
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it.each([
      ['an HTTP error', () => jsonResponse({}, 500), /failed with 500/],
      [
        'an OAuth error body',
        () => jsonResponse({ error: 'bad_verification_code' }),
        /returned no token/,
      ],
      [
        'an empty token',
        () => jsonResponse({ access_token: '' }),
        /returned no token/,
      ],
      [
        'invalid JSON',
        () => new Response('not-json', { status: 200 }),
        /invalid JSON/,
      ],
    ])(
      'fails on %s without leaking values',
      async (_name, response, message) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response()));

        const error = await configured()
          .exchangeCode('secret-code', 'http://localhost/cb')
          .then(
            () => undefined,
            (err: unknown) => err,
          );

        expect(error).toBeInstanceOf(GithubOAuthError);
        expect((error as Error).message).toMatch(message);
        expect((error as Error).message).not.toContain('secret-code');
        expect((error as Error).message).not.toContain(CLIENT_SECRET);
        expect((error as Error).message).not.toContain(TOKEN);
      },
    );

    it('turns a network error into a fixed error', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockRejectedValue(new Error(`request failed for code-123 ${TOKEN}`)),
      );

      const error = await configured()
        .exchangeCode('code-123', 'http://localhost/cb')
        .then(
          () => undefined,
          (err: unknown) => err,
        );

      expect(error).toBeInstanceOf(GithubOAuthError);
      expect((error as Error).message).toBe(
        'GitHub token exchange request failed',
      );
    });
  });

  describe('fetchUser and fetchEmails', () => {
    const configured = () =>
      new GithubOAuthClient(
        config({
          GITHUB_CLIENT_ID: CLIENT_ID,
          GITHUB_CLIENT_SECRET: CLIENT_SECRET,
        }),
      );

    it('reads the numeric id, login and name with the Bearer token', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          jsonResponse({ id: 123456789, login: ' ann ', name: 'Ann Smith' }),
        );
      vi.stubGlobal('fetch', fetchMock);

      await expect(configured().fetchUser(TOKEN)).resolves.toEqual({
        id: '123456789',
        login: 'ann',
        name: 'Ann Smith',
      });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://api.github.com/user');
      expect(init.headers).toMatchObject({
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${TOKEN}`,
        'X-GitHub-Api-Version': '2022-11-28',
      });
    });

    it('accepts a decimal string id and a missing name', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            jsonResponse({ id: '9007199254740993', login: 'ann' }),
          ),
      );

      await expect(configured().fetchUser(TOKEN)).resolves.toEqual({
        id: '9007199254740993',
        login: 'ann',
        name: null,
      });
    });

    it.each([
      { id: 0, login: 'ann' },
      { id: -1, login: 'ann' },
      { id: 1.5, login: 'ann' },
      { id: Number.MAX_SAFE_INTEGER + 1, login: 'ann' },
      { id: 'abc', login: 'ann' },
      { id: 1, login: ' ' },
    ])('rejects an invalid user response %j', async (body) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(body)));

      await expect(configured().fetchUser(TOKEN)).rejects.toThrow(
        'GitHub user response is invalid',
      );
    });

    it('filters the email list down to well-formed entries', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            jsonResponse([
              { email: 'ann@example.com', primary: true, verified: true },
              { email: 'broken' },
              null,
            ]),
          ),
      );

      await expect(configured().fetchEmails(TOKEN)).resolves.toEqual([
        { email: 'ann@example.com', primary: true, verified: true },
      ]);
    });

    it('fails on non-2xx and invalid responses', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 403)));
      await expect(configured().fetchUser(TOKEN)).rejects.toMatchObject({
        message: 'GitHub user request failed with 403',
        status: 403,
      });

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, 404)));
      await expect(configured().fetchEmails(TOKEN)).rejects.toThrow(
        'GitHub email request failed with 404',
      );

      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({})));
      await expect(configured().fetchEmails(TOKEN)).rejects.toThrow(
        'GitHub email response is invalid',
      );
    });
  });

  describe('refreshUserToken', () => {
    const configured = () =>
      new GithubOAuthClient(
        config({
          GITHUB_CLIENT_ID: CLIENT_ID,
          GITHUB_CLIENT_SECRET: CLIENT_SECRET,
        }),
      );

    it('refreshes the pair with grant_type=refresh_token', async () => {
      const fetchMock = vi.fn().mockResolvedValue(
        jsonResponse({
          access_token: TOKEN,
          refresh_token: 'ghr_new_refresh',
          expires_in: 28800,
          refresh_token_expires_in: 15897600,
        }),
      );
      vi.stubGlobal('fetch', fetchMock);

      const tokens = await configured().refreshUserToken(REFRESH);

      expect(tokens).toMatchObject({
        accessToken: TOKEN,
        refreshToken: 'ghr_new_refresh',
      });
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://github.com/login/oauth/access_token');
      expect(init.method).toBe('POST');
      expect(init.body).toBe(
        new URLSearchParams({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          grant_type: 'refresh_token',
          refresh_token: REFRESH,
        }).toString(),
      );
    });

    it('keeps the OAuth error code without leaking values', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(jsonResponse({ error: 'bad_refresh_token' })),
      );

      const error = await configured()
        .refreshUserToken(REFRESH)
        .then(
          () => undefined,
          (err: unknown) => err,
        );

      expect(error).toBeInstanceOf(GithubOAuthError);
      expect(error).toMatchObject({ oauthError: 'bad_refresh_token' });
      expect((error as Error).message).not.toContain(REFRESH);
    });

    it('reads the OAuth error code from a non-2xx token response', async () => {
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(jsonResponse({ error: 'bad_refresh_token' }, 400)),
      );

      await expect(
        configured().refreshUserToken(REFRESH),
      ).rejects.toMatchObject({
        status: 400,
        oauthError: 'bad_refresh_token',
      });
    });
  });

  describe('user repositories', () => {
    const configured = () =>
      new GithubOAuthClient(
        config({
          GITHUB_CLIENT_ID: CLIENT_ID,
          GITHUB_CLIENT_SECRET: CLIENT_SECRET,
        }),
      );
    const repo = (id: number, name: string, isPrivate = true) => ({
      id,
      full_name: `octo/${name}`,
      private: isPrivate,
      default_branch: 'main',
      html_url: `https://github.com/octo/${name}`,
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
    const configured = () =>
      new GithubOAuthClient(
        config({
          GITHUB_CLIENT_ID: CLIENT_ID,
          GITHUB_CLIENT_SECRET: CLIENT_SECRET,
        }),
      );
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
