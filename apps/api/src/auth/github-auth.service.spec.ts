import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { SignInService } from '@nestjs/authentication';
import type { Env } from '../config/env.schema.js';
import type { GithubAccountsService } from './github-accounts.service.js';
import { GithubAccountLinkError } from './github-accounts.service.js';
import { GithubAuthService } from './github-auth.service.js';
import type { GithubOAuthClient } from './github.client.js';
import { GithubOAuthError } from './github.client.js';
import { serializeOAuthState } from './github-oauth.js';

const FRONTEND = 'http://localhost:3000';
const STATE = 'a'.repeat(43);
const TOKEN = 'gho_secret_access_token';
const CODE = 'secret-code';
const TOKENS = {
  accessToken: TOKEN,
  refreshToken: 'ghr_secret_refresh_token',
  accessTokenExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
  refreshTokenExpiresAt: new Date('2027-06-01T00:00:00.000Z'),
};
const TOKEN_COLUMNS = {
  accessTokenEncrypted: 'encrypted-access',
  refreshTokenEncrypted: 'encrypted-refresh',
  accessTokenExpiresAt: TOKENS.accessTokenExpiresAt,
  refreshTokenExpiresAt: TOKENS.refreshTokenExpiresAt,
  tokenUpdatedAt: new Date('2026-12-22T00:00:00.000Z'),
};
const STATE_COOKIE = serializeOAuthState(STATE, '/chats/42');

function setup(
  overrides: {
    configured?: boolean;
    callbackUrl?: string | undefined;
  } = {},
) {
  const configured = overrides.configured ?? true;
  const github = {
    isConfigured: vi.fn(() => configured),
    authorizeUrl: vi.fn(
      (state: string, redirectUri: string) =>
        `https://github.com/login/oauth/authorize?client_id=id&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
    ),
    exchangeCode: vi.fn(async () => TOKENS),
    fetchUser: vi.fn(async () => ({
      id: '123456789',
      login: 'ann',
      name: 'Ann',
    })),
    fetchEmails: vi.fn(async () => [
      { email: 'ann@example.com', primary: true, verified: true },
    ]),
  };
  const accounts = {
    findOrCreateLinked: vi.fn(async () => ({ id: 'user-1' })),
  };
  const signInService = { signIn: vi.fn(async () => ({})) };
  const tokenCipher = {
    encryptTokenSet: vi.fn((): typeof TOKEN_COLUMNS | null => TOKEN_COLUMNS),
  };
  const states = {
    save: vi.fn(async () => true),
    consume: vi.fn(async () => true),
  };
  const values: Record<string, unknown> = {
    CORS_ORIGIN: FRONTEND,
    PORT: 3001,
    GITHUB_OAUTH_CALLBACK_URL: overrides.callbackUrl,
  };
  const config = {
    get: (key: string) => values[key],
  } as unknown as ConfigService<Env, true>;
  const service = new GithubAuthService(
    github as unknown as GithubOAuthClient,
    accounts as unknown as GithubAccountsService,
    signInService as unknown as SignInService,
    config,
    states,
    tokenCipher,
  );
  return { service, github, accounts, signInService, states, tokenCipher };
}

const callbackInput = (overrides: Record<string, unknown> = {}) => ({
  code: CODE,
  state: STATE,
  error: undefined,
  stateCookie: STATE_COOKIE,
  callbackUrl: 'http://localhost:3001/api/auth/github/callback',
  ...overrides,
});

describe('GithubAuthService', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('start', () => {
    it('redirects to GitHub with a fresh one-time state and safe returnTo', async () => {
      const { service, github, states } = setup();

      const result = await service.start(
        'https://evil.com',
        'http://localhost:3001/api/auth/github/callback',
      );

      expect(result).toMatchObject({
        ok: true,
        returnTo: '/',
      });
      if (!result.ok) throw new Error('expected a redirect to GitHub');
      expect(result.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(states.save).toHaveBeenCalledWith(result.state, 600_000);
      expect(github.authorizeUrl).toHaveBeenCalledWith(
        result.state,
        'http://localhost:3001/api/auth/github/callback',
      );
      expect(result.authorizeUrl).toContain(`state=${result.state}`);
    });

    it('redirects to the login error page when GitHub is not configured', async () => {
      const { service, github, states } = setup({ configured: false });

      await expect(
        service.start(
          '/chats',
          'http://localhost:3001/api/auth/github/callback',
        ),
      ).resolves.toEqual({
        ok: false,
        redirectTo: `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats`,
      });
      expect(github.authorizeUrl).not.toHaveBeenCalled();
      expect(states.save).not.toHaveBeenCalled();
    });

    it('denies sign-in when Redis cannot save the state', async () => {
      const { service, github, states } = setup();
      states.save.mockResolvedValue(false);

      await expect(
        service.start(
          '/chats',
          'http://localhost:3001/api/auth/github/callback',
        ),
      ).resolves.toEqual({
        ok: false,
        redirectTo: `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats`,
      });
      expect(github.authorizeUrl).not.toHaveBeenCalled();
    });
  });

  describe('callbackUrl', () => {
    it('uses GITHUB_OAUTH_CALLBACK_URL when configured', () => {
      const { service } = setup({
        callbackUrl: 'https://95.182.102.76/api/auth/github/callback',
      });

      expect(service.callbackUrl('http', '95.182.102.76')).toBe(
        'https://95.182.102.76/api/auth/github/callback',
      );
    });

    it('keeps the callback on CORS_ORIGIN when a proxy forwards the browser host', () => {
      const { service } = setup({
        callbackUrl: 'https://95.182.102.76/api/auth/github/callback',
      });

      expect(
        service.callbackUrl('https', '95.182.102.76', 'localhost:3000'),
      ).toBe(`${FRONTEND}/api/auth/github/callback`);
    });

    it('ignores a forwarded host that is not CORS_ORIGIN', () => {
      const { service } = setup({
        callbackUrl: 'https://95.182.102.76/api/auth/github/callback',
      });

      expect(
        service.callbackUrl('https', '95.182.102.76', 'preview.example.com'),
      ).toBe('https://95.182.102.76/api/auth/github/callback');
    });

    it('derives it from the request when not configured', () => {
      const { service } = setup();

      expect(service.callbackUrl('https', '95.182.102.76')).toBe(
        'https://95.182.102.76/api/auth/github/callback',
      );
    });
  });

  describe('callback', () => {
    it('signs the user in, links the account and redirects to returnTo', async () => {
      const { service, github, accounts, signInService, states } = setup();

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/chats/42`,
      );

      expect(states.consume).toHaveBeenCalledWith(STATE);
      expect(github.exchangeCode).toHaveBeenCalledWith(
        CODE,
        'http://localhost:3001/api/auth/github/callback',
      );
      expect(github.fetchUser).toHaveBeenCalledWith(TOKEN);
      expect(github.fetchEmails).toHaveBeenCalledWith(TOKEN);
      expect(accounts.findOrCreateLinked).toHaveBeenCalledWith(
        {
          githubId: '123456789',
          login: 'ann',
          name: 'Ann',
          email: 'ann@example.com',
        },
        TOKEN_COLUMNS,
      );
      expect(signInService.signIn).toHaveBeenCalledWith('user-1', {
        method: 'github',
      });
    });

    it('still signs in without storing tokens when token encryption is not configured', async () => {
      const { service, accounts, tokenCipher } = setup();
      tokenCipher.encryptTokenSet.mockReturnValue(null);

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/chats/42`,
      );

      expect(accounts.findOrCreateLinked).toHaveBeenCalledWith(
        expect.objectContaining({ githubId: '123456789' }),
        undefined,
      );
    });

    it.each([
      ['a missing cookie', { stateCookie: undefined }],
      ['a mismatched state', { state: 'b'.repeat(43) }],
      ['a malformed cookie', { stateCookie: 'broken' }],
    ])(
      'refuses %s before consuming state or calling GitHub',
      async (_name, overrides) => {
        const { service, github, accounts, signInService, states } = setup();

        await expect(service.callback(callbackInput(overrides))).resolves.toBe(
          `${FRONTEND}/login?error=oauth_failed`,
        );

        expect(states.consume).not.toHaveBeenCalled();
        expect(github.exchangeCode).not.toHaveBeenCalled();
        expect(accounts.findOrCreateLinked).not.toHaveBeenCalled();
        expect(signInService.signIn).not.toHaveBeenCalled();
      },
    );

    it('refuses an already used state and keeps returnTo', async () => {
      const { service, github, accounts, signInService, states } = setup();
      states.consume.mockResolvedValue(false);

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats%2F42`,
      );

      expect(states.consume).toHaveBeenCalledWith(STATE);
      expect(github.exchangeCode).not.toHaveBeenCalled();
      expect(accounts.findOrCreateLinked).not.toHaveBeenCalled();
      expect(signInService.signIn).not.toHaveBeenCalled();
    });

    it('maps access_denied to its own error code, consumes the state and keeps returnTo', async () => {
      const { service, github, states } = setup();

      await expect(
        service.callback(
          callbackInput({ code: undefined, error: 'access_denied' }),
        ),
      ).resolves.toBe(
        `${FRONTEND}/login?error=access_denied&returnTo=%2Fchats%2F42`,
      );
      expect(states.consume).toHaveBeenCalledWith(STATE);
      expect(github.exchangeCode).not.toHaveBeenCalled();
    });

    it('maps another GitHub error or a missing code to oauth_failed and keeps returnTo', async () => {
      const { service, states } = setup();

      await expect(
        service.callback(
          callbackInput({ code: undefined, error: 'server_error' }),
        ),
      ).resolves.toBe(
        `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats%2F42`,
      );
      await expect(
        service.callback(callbackInput({ code: undefined })),
      ).resolves.toBe(
        `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats%2F42`,
      );
      expect(states.consume).toHaveBeenCalledTimes(2);
    });

    it('fails without a verified primary email and creates no user', async () => {
      const { service, github, accounts, signInService } = setup();
      github.fetchEmails.mockResolvedValue([
        { email: 'ann@example.com', primary: true, verified: false },
        { email: 'other@example.com', primary: false, verified: true },
      ]);

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats%2F42`,
      );

      expect(accounts.findOrCreateLinked).not.toHaveBeenCalled();
      expect(signInService.signIn).not.toHaveBeenCalled();
    });

    it('logs only a safe reason when GitHub fails and returns oauth_failed', async () => {
      const { service, github, signInService } = setup();
      const warn = vi
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      github.exchangeCode.mockRejectedValue(
        new GithubOAuthError('GitHub token exchange failed with 400'),
      );

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats%2F42`,
      );

      expect(signInService.signIn).not.toHaveBeenCalled();
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).toContain('GitHub sign-in failed');
      expect(logged).toContain('token exchange failed with 400');
      for (const secret of [CODE, TOKEN, 'client-secret']) {
        expect(logged).not.toContain(secret);
      }
    });

    it('returns oauth_failed when the user already has another GitHub account', async () => {
      const { service, accounts, signInService } = setup();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      accounts.findOrCreateLinked.mockRejectedValue(
        new GithubAccountLinkError(
          'This user already has another GitHub account linked',
        ),
      );

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats%2F42`,
      );
      expect(signInService.signIn).not.toHaveBeenCalled();
    });

    it('returns oauth_failed when signing in throws', async () => {
      const { service, signInService } = setup();
      vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      signInService.signIn.mockRejectedValue(
        new Error(`sign-in failed ${TOKEN}`),
      );

      await expect(service.callback(callbackInput())).resolves.toBe(
        `${FRONTEND}/login?error=oauth_failed&returnTo=%2Fchats%2F42`,
      );
    });

    it('normalizes a tampered returnTo to the frontend root', async () => {
      const { service, github } = setup();
      const tampered = `${STATE}.${Buffer.from('//evil.com', 'utf8').toString('base64url')}`;

      await expect(
        service.callback(callbackInput({ stateCookie: tampered })),
      ).resolves.toBe(`${FRONTEND}/`);

      github.exchangeCode.mockRejectedValue(
        new GithubOAuthError('GitHub token exchange failed with 400'),
      );
      await expect(
        service.callback(callbackInput({ stateCookie: tampered })),
      ).resolves.toBe(`${FRONTEND}/login?error=oauth_failed`);
    });
  });
});
