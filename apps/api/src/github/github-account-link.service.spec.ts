import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { GithubAccountsService } from '../auth/github-accounts.service.js';
import { GithubAccountLinkError } from '../auth/github-accounts.service.js';
import type { GithubOAuthStateStore } from '../auth/github-oauth-state.store.js';
import { serializeOAuthState } from '../auth/github-oauth.js';
import type { GithubOAuthClient } from '../auth/github.client.js';
import type { GithubTokenCipher } from '../auth/github-token-cipher.js';
import type { Env } from '../config/env.schema.js';
import { GithubAccountLinkService } from './github-account-link.service.js';
import type { GithubIntegrationConfig } from './github-integration.config.js';

const FRONTEND = 'http://localhost:3000';
const STATE = 'a'.repeat(43);
const TOKEN = 'ghu_secret_access_token';
const CODE = 'secret-code';
const STATE_COOKIE = serializeOAuthState(STATE, '/settings/github');
const TOKENS = {
  accessToken: TOKEN,
  refreshToken: 'ghr_secret_refresh_token',
  accessTokenExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
  refreshTokenExpiresAt: new Date('2027-06-01T00:00:00.000Z'),
};
const COLUMNS = {
  accessTokenEncrypted: 'v1.access',
  refreshTokenEncrypted: 'v1.refresh',
  accessTokenExpiresAt: TOKENS.accessTokenExpiresAt,
  refreshTokenExpiresAt: TOKENS.refreshTokenExpiresAt,
  tokenUpdatedAt: new Date('2026-12-22T00:00:00.000Z'),
};

function setup(
  overrides: {
    configured?: boolean;
    callbackUrl?: string;
  } = {},
) {
  const configured = overrides.configured ?? true;
  const github = {
    isConfigured: vi.fn(() => configured),
    authorizeUrl: vi.fn(
      (state: string, redirectUri: string) =>
        `https://github.com/login/oauth/authorize?state=${state}&redirect_uri=${encodeURIComponent(redirectUri)}`,
    ),
    exchangeCode: vi.fn(async () => TOKENS),
    fetchUser: vi.fn(async () => ({
      id: '123456789',
      login: 'octocat',
      name: 'Octo Cat',
    })),
  };
  const accounts = {
    linkToUser: vi.fn(async () => undefined),
    unlinkFromUser: vi.fn(async () => undefined),
  };
  const cipher = {
    isConfigured: vi.fn(() => configured),
    encryptTokenSet: vi.fn((): typeof COLUMNS | null => COLUMNS),
  };
  const integration = { isConfigured: vi.fn(() => configured) };
  const values: Record<string, unknown> = {
    CORS_ORIGIN: FRONTEND,
    PORT: 3001,
    GITHUB_LINK_CALLBACK_URL: overrides.callbackUrl,
  };
  const config = {
    get: (key: string) => values[key],
  } as unknown as ConfigService<Env, true>;
  const states = {
    saveLink: vi.fn(async () => true),
    consumeLink: vi.fn(async () => true),
  };
  const service = new GithubAccountLinkService(
    github as unknown as GithubOAuthClient,
    accounts as unknown as GithubAccountsService,
    cipher as unknown as GithubTokenCipher,
    integration as unknown as GithubIntegrationConfig,
    config,
    states as unknown as Pick<
      GithubOAuthStateStore,
      'saveLink' | 'consumeLink'
    >,
  );
  return { service, github, accounts, cipher, states };
}

const callbackInput = (overrides: Record<string, unknown> = {}) => ({
  userId: 'user-1',
  code: CODE,
  state: STATE,
  error: undefined,
  stateCookie: STATE_COOKIE,
  callbackUrl: 'http://localhost:3001/api/auth/github/link/callback',
  ...overrides,
});

describe('GithubAccountLinkService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('starts OAuth with offline_access and binds the state to the user', async () => {
    const { service, github, states } = setup();

    const result = await service.start(
      'user-1',
      '/settings/github',
      'http://localhost:3001/api/auth/github/link/callback',
    );

    expect(result).toMatchObject({ ok: true, returnTo: '/settings/github' });
    if (!result.ok) throw new Error('expected a redirect to GitHub');
    expect(result.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(states.saveLink).toHaveBeenCalledWith(
      result.state,
      'user-1',
      600_000,
    );
    expect(github.authorizeUrl).toHaveBeenCalledWith(
      result.state,
      'http://localhost:3001/api/auth/github/link/callback',
    );
  });

  it('redirects to the safe returnTo with oauth_failed when not configured', async () => {
    const { service, github, states } = setup({ configured: false });

    await expect(
      service.start('user-1', '/settings', 'http://localhost/cb'),
    ).resolves.toEqual({
      ok: false,
      redirectTo: `${FRONTEND}/settings?github=oauth_failed`,
    });
    expect(github.authorizeUrl).not.toHaveBeenCalled();
    expect(states.saveLink).not.toHaveBeenCalled();
  });

  it('denies linking when Redis cannot save the state', async () => {
    const { service, github, states } = setup();
    states.saveLink.mockResolvedValue(false);

    await expect(
      service.start('user-1', 'https://evil.example', 'http://localhost/cb'),
    ).resolves.toEqual({
      ok: false,
      redirectTo: `${FRONTEND}/?github=oauth_failed`,
    });
    expect(github.authorizeUrl).not.toHaveBeenCalled();
  });

  it('links the GitHub account, stores encrypted tokens and keeps the user session', async () => {
    const { service, github, accounts, cipher, states } = setup();

    await expect(service.callback(callbackInput())).resolves.toBe(
      `${FRONTEND}/settings/github?github=connected`,
    );

    expect(states.consumeLink).toHaveBeenCalledWith(STATE, 'user-1');
    expect(github.exchangeCode).toHaveBeenCalledWith(
      CODE,
      'http://localhost:3001/api/auth/github/link/callback',
    );
    expect(cipher.encryptTokenSet).toHaveBeenCalledWith(TOKENS);
    expect(accounts.linkToUser).toHaveBeenCalledWith(
      'user-1',
      { githubId: '123456789', login: 'octocat' },
      COLUMNS,
    );
  });

  it.each([
    ['missing cookie', { stateCookie: undefined }],
    ['mismatched state', { state: 'b'.repeat(43) }],
    ['malformed cookie', { stateCookie: 'broken' }],
  ])(
    'refuses %s before consuming state or calling GitHub',
    async (_name, overrides) => {
      const { service, github, accounts, states } = setup();

      await expect(service.callback(callbackInput(overrides))).resolves.toBe(
        `${FRONTEND}/?github=oauth_failed`,
      );
      expect(states.consumeLink).not.toHaveBeenCalled();
      expect(github.exchangeCode).not.toHaveBeenCalled();
      expect(accounts.linkToUser).not.toHaveBeenCalled();
    },
  );

  it('refuses a state issued for another user or already used', async () => {
    const { service, github, states } = setup();
    states.consumeLink.mockResolvedValue(false);

    await expect(service.callback(callbackInput())).resolves.toBe(
      `${FRONTEND}/settings/github?github=oauth_failed`,
    );
    expect(states.consumeLink).toHaveBeenCalledWith(STATE, 'user-1');
    expect(github.exchangeCode).not.toHaveBeenCalled();
  });

  it('maps a person refusing access to access_denied', async () => {
    const { service, github } = setup();

    await expect(
      service.callback(
        callbackInput({ code: undefined, error: 'access_denied' }),
      ),
    ).resolves.toBe(`${FRONTEND}/settings/github?github=access_denied`);
    expect(github.exchangeCode).not.toHaveBeenCalled();
  });

  it('fails safely without storing tokens or logging secrets', async () => {
    const { service, github, accounts, cipher } = setup();
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    github.exchangeCode.mockRejectedValue(new Error(`boom ${TOKEN} ${CODE}`));

    await expect(service.callback(callbackInput())).resolves.toBe(
      `${FRONTEND}/settings/github?github=oauth_failed`,
    );

    expect(cipher.encryptTokenSet).not.toHaveBeenCalled();
    expect(accounts.linkToUser).not.toHaveBeenCalled();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain('GitHub account link failed: Error');
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain(CODE);
  });

  it('fails when GitHub returns no refresh token or a generic link error', async () => {
    const noTokens = setup();
    noTokens.cipher.encryptTokenSet.mockReturnValue(null);
    await expect(noTokens.service.callback(callbackInput())).resolves.toBe(
      `${FRONTEND}/settings/github?github=oauth_failed`,
    );
    expect(noTokens.accounts.linkToUser).not.toHaveBeenCalled();

    const conflict = setup();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    conflict.accounts.linkToUser.mockRejectedValue(
      new GithubAccountLinkError(
        'GitHub account could not be linked',
        'link_failed',
      ),
    );
    await expect(conflict.service.callback(callbackInput())).resolves.toBe(
      `${FRONTEND}/settings/github?github=oauth_failed`,
    );
  });

  it.each([
    [
      'another_account_linked',
      'This user already has another GitHub account linked',
    ],
    [
      'account_linked_elsewhere',
      'This GitHub account is already linked to another user',
    ],
  ] as const)(
    'returns %s when the link conflicts with an existing GitHub link',
    async (reason, message) => {
      const { service, accounts } = setup();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      accounts.linkToUser.mockRejectedValue(
        new GithubAccountLinkError(message, reason),
      );

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/settings/github?github=${reason}`,
      );
    },
  );

  it('unlinks the current user GitHub account', async () => {
    const { service, accounts } = setup();

    await service.unlink('user-1');

    expect(accounts.unlinkFromUser).toHaveBeenCalledWith('user-1');
  });

  it('uses the configured fallback callback and the proxying origin', () => {
    const custom = setup({ callbackUrl: 'https://api.example.test/link/cb' });
    expect(custom.service.callbackUrl('https', 'api.example.test')).toBe(
      'https://api.example.test/link/cb',
    );
    expect(
      setup().service.callbackUrl('https', '95.182.102.76', 'localhost:3000'),
    ).toBe(`${FRONTEND}/api/auth/github/link/callback`);
  });
});
