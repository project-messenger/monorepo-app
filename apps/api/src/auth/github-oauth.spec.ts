import {
  GITHUB_LINK_OAUTH_STATE_COOKIE,
  GITHUB_LINK_OAUTH_STATE_HOST_COOKIE,
  GITHUB_OAUTH_STATE_COOKIE,
  GITHUB_OAUTH_STATE_HOST_COOKIE,
  createOAuthState,
  githubCallbackUrl,
  githubDisplayName,
  githubLinkCallbackUrl,
  githubLinkOAuthStateCookie,
  githubOAuthStateCookie,
  parseOAuthState,
  pickPrimaryVerifiedEmail,
  readCookie,
  safeRelativePath,
  safeReturnTo,
  serializeOAuthState,
  stateMatches,
} from './github-oauth.js';

describe('GitHub OAuth helpers (KAN-56)', () => {
  describe('safeReturnTo / safeRelativePath', () => {
    it.each(['/', '/chats', '/chats/42?tab=files#top'])(
      'keeps the frontend path %s',
      (path) => {
        expect(safeReturnTo(path)).toBe(path);
        expect(safeRelativePath(path)).toBe(path);
      },
    );

    it.each([
      null,
      undefined,
      '',
      'chats',
      'https://evil.com',
      '//evil.com',
      '/\\evil.com',
      '\\\\evil.com',
      '/\t/evil.com',
      '/\n/evil.com',
      '/\r\n/evil.com',
      '/.//evil.com',
      '/a/..//evil.com',
      'javascript:alert(1)',
      '/login',
      '/login/',
      '/register',
      '/register/?x=1',
    ])('rejects %j and falls back to /', (value) => {
      expect(safeRelativePath(value)).toBeNull();
      expect(safeReturnTo(value)).toBe('/');
    });

    it('normalizes like a browser', () => {
      expect(safeReturnTo('/chats/\t42')).toBe('/chats/42');
    });
  });

  describe('state cookie name and path', () => {
    it('uses __Host- and Path=/ on an HTTPS frontend', () => {
      expect(githubOAuthStateCookie('https://app.example.com')).toEqual({
        name: GITHUB_OAUTH_STATE_HOST_COOKIE,
        path: '/',
      });
      expect(GITHUB_OAUTH_STATE_HOST_COOKIE).toBe('__Host-github_oauth_state');
    });

    it('keeps the scoped cookie on plain HTTP localhost', () => {
      expect(githubOAuthStateCookie('http://localhost:3000')).toEqual({
        name: GITHUB_OAUTH_STATE_COOKIE,
        path: '/api/auth/github',
      });
      expect(GITHUB_OAUTH_STATE_COOKIE).toBe('github_oauth_state');
    });

    it('uses a separate cookie for GitHub account linking (KAN-133)', () => {
      expect(githubLinkOAuthStateCookie('https://app.example.com')).toEqual({
        name: GITHUB_LINK_OAUTH_STATE_HOST_COOKIE,
        path: '/',
      });
      expect(githubLinkOAuthStateCookie('http://localhost:3000')).toEqual({
        name: GITHUB_LINK_OAUTH_STATE_COOKIE,
        path: '/api/auth/github',
      });
      expect(GITHUB_LINK_OAUTH_STATE_COOKIE).not.toBe(
        GITHUB_OAUTH_STATE_COOKIE,
      );
    });
  });

  describe('state cookie value', () => {
    it('generates random URL-safe states of 256 bits', () => {
      const first = createOAuthState();
      const second = createOAuthState();

      expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(second).not.toBe(first);
    });

    it('round-trips the state and the safe returnTo', () => {
      const state = createOAuthState();
      const serialized = serializeOAuthState(state, '/chats/42?tab=files');

      expect(parseOAuthState(serialized)).toEqual({
        state,
        returnTo: '/chats/42?tab=files',
      });
    });

    it('never stores an unsafe returnTo in the cookie', () => {
      const serialized = serializeOAuthState('state-1234567890abcd', '//evil');

      expect(parseOAuthState(serialized)).toEqual({
        state: 'state-1234567890abcd',
        returnTo: '/',
      });
    });

    it('re-sanitizes a tampered cookie on read', () => {
      const state = createOAuthState();
      const tampered = `${state}.${Buffer.from('https://evil.com', 'utf8').toString('base64url')}`;

      expect(parseOAuthState(tampered)).toEqual({ state, returnTo: '/' });
    });

    it.each([
      undefined,
      '',
      'no-dot',
      '.abc',
      'short.Lw',
      'short.state.extra',
      'state-1234567890abcd.!not-base64!',
      'state-1234567890abcd.',
    ])('rejects a malformed cookie %j', (value) => {
      expect(parseOAuthState(value)).toBeUndefined();
    });

    it('compares the state in constant time', () => {
      const state = createOAuthState();

      expect(stateMatches(state, state)).toBe(true);
      expect(stateMatches(state, `${state}x`)).toBe(false);
      expect(stateMatches(state, undefined)).toBe(false);
    });
  });

  describe('pickPrimaryVerifiedEmail', () => {
    it('uses the normalized verified primary email', () => {
      expect(
        pickPrimaryVerifiedEmail([
          { email: 'first@example.com', primary: false, verified: true },
          { email: ' Main@Example.COM ', primary: true, verified: true },
        ]),
      ).toBe('main@example.com');
    });

    it('does not fall back to another verified email when primary is unverified', () => {
      expect(
        pickPrimaryVerifiedEmail([
          { email: 'unverified@example.com', primary: true, verified: false },
          { email: 'second@example.com', primary: false, verified: true },
        ]),
      ).toBeUndefined();
    });

    it('does not use a verified non-primary email', () => {
      expect(
        pickPrimaryVerifiedEmail([
          { email: 'second@example.com', primary: false, verified: true },
        ]),
      ).toBeUndefined();
    });

    it('returns undefined without a valid verified primary email', () => {
      expect(
        pickPrimaryVerifiedEmail([
          { email: 'unverified@example.com', primary: true, verified: false },
          { email: 'not-an-email', primary: true, verified: true },
        ]),
      ).toBeUndefined();
      expect(pickPrimaryVerifiedEmail([])).toBeUndefined();
    });
  });

  describe('githubDisplayName', () => {
    it('uses the GitHub name when present and falls back to login', () => {
      expect(githubDisplayName({ name: ' Ann ', login: 'ann' })).toBe('Ann');
      expect(githubDisplayName({ name: '   ', login: ' ann-login ' })).toBe(
        'ann-login',
      );
      expect(githubDisplayName({ name: null, login: 'ann' })).toBe('ann');
    });

    it('strips NUL and limits the stored name to 100 characters', () => {
      expect(githubDisplayName({ name: 'A\u0000nn', login: 'ann' })).toBe(
        'Ann',
      );
      expect(
        Array.from(githubDisplayName({ name: 'a'.repeat(200), login: 'ann' })),
      ).toHaveLength(100);
    });

    it('never returns an empty name', () => {
      expect(githubDisplayName({ name: '\u0000', login: ' ' })).toBe(
        'GitHub user',
      );
    });
  });

  describe('readCookie', () => {
    it('reads the cookie by name and keeps the first occurrence', () => {
      expect(
        readCookie(
          'sid=one; github_oauth_state=abc.def; theme=dark',
          'github_oauth_state',
        ),
      ).toBe('abc.def');
      expect(
        readCookie(
          'github_oauth_state=first; github_oauth_state=second',
          'github_oauth_state',
        ),
      ).toBe('first');
      expect(readCookie('malformed; =x', 'github_oauth_state')).toBeUndefined();
      expect(readCookie(undefined, 'github_oauth_state')).toBeUndefined();
    });
  });

  describe('githubCallbackUrl', () => {
    const base = {
      corsOrigin: 'http://localhost:3000',
      protocol: 'http',
      port: 3001,
    };

    it('prefers the configured callback URL for another host', () => {
      expect(
        githubCallbackUrl({
          ...base,
          configured: 'https://95.182.102.76/api/auth/github/callback',
          host: '95.182.102.76',
        }),
      ).toBe('https://95.182.102.76/api/auth/github/callback');
    });

    it('stays on CORS_ORIGIN when the forwarded browser host is its host', () => {
      expect(
        githubCallbackUrl({
          ...base,
          configured: 'https://95.182.102.76/api/auth/github/callback',
          protocol: 'https',
          host: '95.182.102.76',
          forwardedHost: 'LOCALHOST:3000, proxy.internal',
        }),
      ).toBe('http://localhost:3000/api/auth/github/callback');
    });

    it('ignores a forwarded host that is not CORS_ORIGIN', () => {
      expect(
        githubCallbackUrl({
          ...base,
          configured: 'https://95.182.102.76/api/auth/github/callback',
          host: 'api.internal',
          forwardedHost: 'deploy-preview-74--syncapp11.netlify.app',
        }),
      ).toBe('https://95.182.102.76/api/auth/github/callback');
    });

    it('builds it from the request protocol and host otherwise', () => {
      expect(
        githubCallbackUrl({
          ...base,
          protocol: 'https',
          host: '95.182.102.76',
        }),
      ).toBe('https://95.182.102.76/api/auth/github/callback');
      expect(githubCallbackUrl(base)).toBe(
        'http://localhost:3001/api/auth/github/callback',
      );
    });

    it('builds the GitHub account-link callback URL (KAN-133)', () => {
      expect(
        githubLinkCallbackUrl({
          ...base,
          protocol: 'https',
          host: '95.182.102.76',
          forwardedHost: 'localhost:3000',
        }),
      ).toBe('http://localhost:3000/api/auth/github/link/callback');
      expect(
        githubLinkCallbackUrl({
          ...base,
          configured: 'https://api.example.test/api/auth/github/link/callback',
          host: 'api.example.test',
        }),
      ).toBe('https://api.example.test/api/auth/github/link/callback');
      expect(githubLinkCallbackUrl(base)).toBe(
        'http://localhost:3001/api/auth/github/link/callback',
      );
    });
  });
});
