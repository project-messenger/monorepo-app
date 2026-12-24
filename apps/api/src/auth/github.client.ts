import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import {
  GITHUB_USER_AGENT,
  GithubOAuthError,
  githubApiRequest,
  githubErrorFromResponse,
  githubRequest,
  isJsonObject,
  parseGithubId,
  readGithubJson,
} from '../github/github-http.js';
import type {
  GithubEmail,
  GithubProfile,
  GithubUserTokens,
} from './github-oauth.js';

export { GithubOAuthError };

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';

function parseExpiry(seconds: unknown): Date | null {
  return typeof seconds === 'number' &&
    Number.isFinite(seconds) &&
    Number.isInteger(seconds) &&
    seconds > 0
    ? new Date(Date.now() + seconds * 1000)
    : null;
}

interface GithubCredentials {
  clientId: string;
  clientSecret: string;
}

/**
 * Server-side calls of the GitHub App OAuth2 flow (KAN-56, KAN-139):
 * authorize URL, `code` → user tokens, refresh, `/user` and `/user/emails`.
 * Integration requests using the user token (installations, repositories and
 * pull requests) live in `github/github-api.client.ts`. Uses native fetch;
 * tests stub global fetch, so no request ever reaches GitHub. Tokens are
 * returned to the caller in memory only: they are never logged.
 */
@Injectable()
export class GithubOAuthClient {
  constructor(private readonly config: ConfigService<Env, true>) {}

  private credentials(): GithubCredentials | undefined {
    const clientId = this.config.get('GITHUB_CLIENT_ID', { infer: true });
    const clientSecret = this.config.get('GITHUB_CLIENT_SECRET', {
      infer: true,
    });
    if (!clientId || !clientSecret) return undefined;
    return { clientId, clientSecret };
  }

  /** Both GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are set. */
  isConfigured(): boolean {
    return this.credentials() !== undefined;
  }

  authorizeUrl(state: string, redirectUri: string): string {
    const credentials = this.credentials();
    if (!credentials) {
      throw new GithubOAuthError('GitHub OAuth is not configured');
    }
    const url = new URL(AUTHORIZE_URL);
    url.searchParams.set('client_id', credentials.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    // GitHub Apps ignore other scopes; `offline_access` requests an expiring
    // user access token together with its refresh token (ADR-0027).
    url.searchParams.set('scope', 'offline_access');
    return url.toString();
  }

  /**
   * Exchanges the one-time `code` for GitHub App user tokens. A complete setup
   * includes the expiring access token and the refresh token; missing expiry
   * or refresh fields are returned as `null`.
   */
  async exchangeCode(
    code: string,
    redirectUri: string,
  ): Promise<GithubUserTokens> {
    const credentials = this.credentials();
    if (!credentials) {
      throw new GithubOAuthError('GitHub OAuth is not configured');
    }
    return this.tokenRequest(
      {
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        code,
        redirect_uri: redirectUri,
      },
      'token exchange',
    );
  }

  /** Refreshes expired user tokens; GitHub invalidates the old pair. */
  async refreshUserToken(refreshToken: string): Promise<GithubUserTokens> {
    const credentials = this.credentials();
    if (!credentials) {
      throw new GithubOAuthError('GitHub OAuth is not configured');
    }
    return this.tokenRequest(
      {
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
      'token refresh',
    );
  }

  /** `GET /user`: the numeric id, login and display name. */
  async fetchUser(token: string): Promise<GithubProfile> {
    const body = await githubApiRequest(token, '/user', 'user request');
    if (!isJsonObject(body)) {
      throw new GithubOAuthError('GitHub user response is invalid');
    }
    const id = parseGithubId(body.id);
    const login = typeof body.login === 'string' ? body.login.trim() : '';
    if (!id || !login) {
      throw new GithubOAuthError('GitHub user response is invalid');
    }
    const name = typeof body.name === 'string' ? body.name : null;
    return { id, login, name };
  }

  /** `GET /user/emails`: every address with its verified and primary flags. */
  async fetchEmails(token: string): Promise<GithubEmail[]> {
    const body = await githubApiRequest(token, '/user/emails', 'email request');
    if (!Array.isArray(body)) {
      throw new GithubOAuthError('GitHub email response is invalid');
    }
    return body.flatMap((entry) => {
      if (
        !isJsonObject(entry) ||
        typeof entry.email !== 'string' ||
        typeof entry.primary !== 'boolean' ||
        typeof entry.verified !== 'boolean'
      ) {
        return [];
      }
      return [
        {
          email: entry.email,
          primary: entry.primary,
          verified: entry.verified,
        },
      ];
    });
  }

  private async tokenRequest(
    params: Record<string, string>,
    action: string,
  ): Promise<GithubUserTokens> {
    const response = await githubRequest(
      TOKEN_URL,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': GITHUB_USER_AGENT,
        },
        body: new URLSearchParams(params).toString(),
      },
      action,
    );
    if (!response.ok) {
      throw await githubErrorFromResponse(response, action);
    }
    const body = await readGithubJson(response, action);
    if (
      !isJsonObject(body) ||
      typeof body.access_token !== 'string' ||
      body.access_token.length === 0
    ) {
      throw new GithubOAuthError(`GitHub ${action} returned no token`, {
        oauthError:
          isJsonObject(body) && typeof body.error === 'string'
            ? body.error
            : undefined,
      });
    }
    if (typeof body.error === 'string') {
      throw new GithubOAuthError(`GitHub ${action} returned no token`, {
        oauthError: body.error,
      });
    }
    return {
      accessToken: body.access_token,
      refreshToken:
        typeof body.refresh_token === 'string' && body.refresh_token.length > 0
          ? body.refresh_token
          : null,
      accessTokenExpiresAt: parseExpiry(body.expires_in),
      refreshTokenExpiresAt: parseExpiry(body.refresh_token_expires_in),
    };
  }
}
