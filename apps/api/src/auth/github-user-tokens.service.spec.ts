import { fakeDatabase } from '../../test/fake-database.js';
import { GithubOAuthError } from './github.client.js';
import {
  GithubTokenCipherError,
  type GithubTokenCipher,
} from './github-token-cipher.js';
import { GithubUserTokensService } from './github-user-tokens.service.js';

const USER = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const FUTURE = new Date(Date.now() + 2 * 60 * 60 * 1000);
const SOON = new Date(Date.now() + 30 * 1000);
const NEW_TOKENS = {
  accessToken: 'ghu_new_access',
  refreshToken: 'ghr_new_refresh',
  accessTokenExpiresAt: new Date(Date.now() + 8 * 60 * 60 * 1000),
  refreshTokenExpiresAt: new Date(Date.now() + 6 * 30 * 24 * 60 * 60 * 1000),
};
const ENCRYPTED = {
  accessTokenEncrypted: 'v1.new-access',
  refreshTokenEncrypted: 'v1.new-refresh',
  accessTokenExpiresAt: NEW_TOKENS.accessTokenExpiresAt,
  refreshTokenExpiresAt: NEW_TOKENS.refreshTokenExpiresAt,
  tokenUpdatedAt: new Date(),
};

function tokenRow(overrides: Record<string, unknown> = {}) {
  return {
    accessTokenEncrypted: 'v1.access',
    refreshTokenEncrypted: 'v1.refresh',
    accessTokenExpiresAt: FUTURE,
    refreshTokenExpiresAt: FUTURE,
    ...overrides,
  };
}

function setup(answers: unknown[][], options: { configured?: boolean } = {}) {
  const { db, queries, transactions } = fakeDatabase(answers);
  const github = {
    refreshUserToken: vi.fn(async () => NEW_TOKENS),
  };
  const cipher = {
    isConfigured: vi.fn(() => options.configured ?? true),
    decrypt: vi.fn((value: string) => {
      if (value === 'v1.access') return 'ghu_old_access';
      if (value === 'v1.refresh') return 'ghr_old_refresh';
      if (value === 'v1.new-access') return 'ghu_new_access';
      return 'ghr_new_refresh';
    }),
    encrypt: vi.fn(),
    encryptTokenSet: vi.fn(() => ENCRYPTED),
  };
  const service = new GithubUserTokensService(
    db,
    github as never,
    cipher as unknown as Pick<
      GithubTokenCipher,
      'isConfigured' | 'encrypt' | 'decrypt' | 'encryptTokenSet'
    >,
  );
  return { service, github, cipher, queries, transactions };
}

describe('GithubUserTokensService', () => {
  it('returns null without touching the database when encryption is not configured', async () => {
    const { service, queries } = setup([], { configured: false });
    const action = vi.fn();

    await expect(service.withValidToken(USER, action)).resolves.toBeNull();

    expect(action).not.toHaveBeenCalled();
    expect(queries).toEqual([]);
  });

  it('uses a valid access token without refreshing', async () => {
    const { service, github, queries } = setup([[tokenRow()]]);
    const action = vi.fn(async (token: string) => `ok:${token}`);

    await expect(service.withValidToken(USER, action)).resolves.toBe(
      'ok:ghu_old_access',
    );

    expect(github.refreshUserToken).not.toHaveBeenCalled();
    expect(action).toHaveBeenCalledWith('ghu_old_access');
    expect(queries.map((query) => query.kind)).toEqual(['select']);
  });

  it('returns null for a user without linked tokens', async () => {
    const { service } = setup([[]]);
    const action = vi.fn();

    await expect(service.withValidToken(USER, action)).resolves.toBeNull();
    expect(action).not.toHaveBeenCalled();
  });

  it('returns null when stored ciphertext cannot be decrypted', async () => {
    const { service, cipher } = setup([[tokenRow()]]);
    cipher.decrypt.mockImplementation(() => {
      throw new GithubTokenCipherError('Stored GitHub token is invalid');
    });
    const action = vi.fn();

    await expect(service.withValidToken(USER, action)).resolves.toBeNull();
    expect(action).not.toHaveBeenCalled();
  });

  it('refreshes an expiring token under a row lock and stores the new pair', async () => {
    const row = tokenRow({ accessTokenExpiresAt: SOON });
    const { service, github, cipher, queries, transactions } = setup([
      [row],
      [row],
      [],
    ]);
    const action = vi.fn(async (token: string) => token);

    await expect(service.withValidToken(USER, action)).resolves.toBe(
      'ghu_new_access',
    );

    expect(cipher.decrypt).toHaveBeenCalledWith('v1.refresh');
    expect(github.refreshUserToken).toHaveBeenCalledWith('ghr_old_refresh');
    expect(transactions).toHaveLength(1);
    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'select',
      'update',
    ]);
    expect(queries[2].args.set).toEqual(ENCRYPTED);
    expect(action).toHaveBeenCalledWith('ghu_new_access');
  });

  it('refreshes once after a GitHub 401 and retries the action', async () => {
    const { service, github } = setup([
      [tokenRow()],
      [tokenRow()],
      [tokenRow()],
      [],
    ]);
    const action = vi
      .fn()
      .mockRejectedValueOnce(
        new GithubOAuthError('unauthorized', { status: 401 }),
      )
      .mockResolvedValueOnce('retried');

    await expect(service.withValidToken(USER, action)).resolves.toBe('retried');

    expect(github.refreshUserToken).toHaveBeenCalledTimes(1);
    expect(action).toHaveBeenNthCalledWith(1, 'ghu_old_access');
    expect(action).toHaveBeenNthCalledWith(2, 'ghu_new_access');
  });

  it('reuses a token refreshed by another request while waiting for the lock', async () => {
    const { service, github, queries } = setup([
      [tokenRow()],
      [tokenRow()],
      [tokenRow({ accessTokenEncrypted: 'v1.new-access' })],
    ]);
    const action = vi
      .fn()
      .mockRejectedValueOnce(
        new GithubOAuthError('unauthorized', { status: 401 }),
      )
      .mockResolvedValueOnce('retried');

    await expect(service.withValidToken(USER, action)).resolves.toBe('retried');

    expect(github.refreshUserToken).not.toHaveBeenCalled();
    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'select',
      'select',
    ]);
    expect(action).toHaveBeenNthCalledWith(1, 'ghu_old_access');
    expect(action).toHaveBeenNthCalledWith(2, 'ghu_new_access');
  });

  it.each(['bad_refresh_token', 'invalid_grant'])(
    'clears tokens when refreshing reports %s',
    async (oauthError) => {
      const row = tokenRow({ accessTokenExpiresAt: SOON });
      const { service, github, queries } = setup([[row], [row], []]);
      github.refreshUserToken.mockRejectedValue(
        new GithubOAuthError('GitHub token refresh returned no token', {
          oauthError,
        }),
      );

      await expect(service.withValidToken(USER, vi.fn())).resolves.toBeNull();

      expect(queries[2].kind).toBe('update');
      expect(queries[2].args.set).toEqual({
        accessTokenEncrypted: null,
        refreshTokenEncrypted: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        tokenUpdatedAt: null,
      });
    },
  );

  it('keeps tokens on a token-endpoint 401 without an invalid-refresh error code', async () => {
    const row = tokenRow({ accessTokenExpiresAt: SOON });
    const { service, github, queries } = setup([[row], [row]]);
    github.refreshUserToken.mockRejectedValue(
      new GithubOAuthError('GitHub token refresh failed with 401', {
        status: 401,
      }),
    );

    await expect(service.withValidToken(USER, vi.fn())).rejects.toMatchObject({
      status: 401,
    });
    expect(queries.some((query) => query.kind === 'update')).toBe(false);
  });

  it('clears the refreshed token under a row lock when the retry still gets 401', async () => {
    const { service, queries } = setup([
      [tokenRow()],
      [tokenRow()],
      [tokenRow()],
      [],
      [tokenRow({ accessTokenEncrypted: 'v1.new-access' })],
      [],
    ]);
    const action = vi
      .fn()
      .mockRejectedValue(new GithubOAuthError('unauthorized', { status: 401 }));

    await expect(service.withValidToken(USER, action)).resolves.toBeNull();

    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'select',
      'select',
      'update',
      'select',
      'update',
    ]);
    expect(queries[5].args.set).toMatchObject({
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
    });
  });

  it('keeps a newer token stored while an old request was failing', async () => {
    const { service, queries } = setup([
      [tokenRow()],
      [tokenRow()],
      [tokenRow()],
      [],
      [tokenRow({ accessTokenEncrypted: 'v1.other-login-token' })],
    ]);
    const action = vi
      .fn()
      .mockRejectedValue(new GithubOAuthError('unauthorized', { status: 401 }));

    await expect(service.withValidToken(USER, action)).resolves.toBeNull();

    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'select',
      'select',
      'update',
      'select',
    ]);
  });

  it('clears expired refresh tokens without calling GitHub', async () => {
    const row = tokenRow({
      accessTokenExpiresAt: SOON,
      refreshTokenExpiresAt: new Date(Date.now() - 1000),
    });
    const { service, github, queries } = setup([[row], [row], []]);

    await expect(service.withValidToken(USER, vi.fn())).resolves.toBeNull();

    expect(github.refreshUserToken).not.toHaveBeenCalled();
    expect(queries[2].kind).toBe('update');
  });

  it('keeps stored tokens when GitHub is unavailable during refresh', async () => {
    const row = tokenRow({ accessTokenExpiresAt: SOON });
    const { service, github, queries } = setup([[row], [row]]);
    github.refreshUserToken.mockRejectedValue(
      new GithubOAuthError('GitHub token refresh request failed'),
    );

    await expect(service.withValidToken(USER, vi.fn())).rejects.toThrow(
      'GitHub token refresh request failed',
    );
    expect(queries.some((query) => query.kind === 'update')).toBe(false);
  });

  it('clears tokens on request', async () => {
    const { service, queries } = setup([[]]);

    await service.clearTokens(USER);

    expect(queries[0].args.set).toMatchObject({
      accessTokenEncrypted: null,
      refreshTokenEncrypted: null,
    });
  });
});
