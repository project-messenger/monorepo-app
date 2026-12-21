import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import type { GithubEmail, GithubProfile } from './github-oauth.js';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const API_URL = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 10_000;
const API_VERSION = '2022-11-28';
const USER_AGENT = 'messenger-api';

/**
 * A failed GitHub call. The message is a fixed, safe description: tokens,
 * codes and response bodies never end up in it (and so never in logs).
 */
export class GithubOAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GithubOAuthError';
  }
}

type JsonObject = Record<string, unknown>;

function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

interface GithubCredentials {
  clientId: string;
  clientSecret: string;
}

/** GitHub's numeric user id as a decimal string (`bigint` in the database). */
function parseGithubId(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  }
  return typeof value === 'string' && /^\d+$/.test(value) ? value : undefined;
}

/**
 * Server-side calls of the GitHub App OAuth2 flow (KAN-56): authorize URL,
 * `code` → user access token, `/user` and `/user/emails`. Uses native fetch;
 * tests stub global fetch, so no request ever reaches GitHub. The token is
 * returned to the caller in memory only: it is not stored or logged.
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
    return url.toString();
  }

  /** Exchanges the one-time `code` for a GitHub App user access token. */
  async exchangeCode(code: string, redirectUri: string): Promise<string> {
    const credentials = this.credentials();
    if (!credentials) {
      throw new GithubOAuthError('GitHub OAuth is not configured');
    }
    const response = await this.request(
      TOKEN_URL,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': USER_AGENT,
        },
        body: new URLSearchParams({
          client_id: credentials.clientId,
          client_secret: credentials.clientSecret,
          code,
          redirect_uri: redirectUri,
        }).toString(),
      },
      'token exchange',
    );
    if (!response.ok) {
      throw new GithubOAuthError(
        `GitHub token exchange failed with ${response.status}`,
      );
    }
    const body = await this.readJson(response, 'token exchange');
    if (
      !isJsonObject(body) ||
      typeof body.error === 'string' ||
      typeof body.access_token !== 'string' ||
      body.access_token.length === 0
    ) {
      throw new GithubOAuthError('GitHub token exchange returned no token');
    }
    return body.access_token;
  }

  /** `GET /user`: the numeric id, login and display name. */
  async fetchUser(token: string): Promise<GithubProfile> {
    const response = await this.request(
      `${API_URL}/user`,
      { headers: this.apiHeaders(token) },
      'user request',
    );
    if (!response.ok) {
      throw new GithubOAuthError(
        `GitHub user request failed with ${response.status}`,
      );
    }
    const body = await this.readJson(response, 'user request');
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
    const response = await this.request(
      `${API_URL}/user/emails`,
      { headers: this.apiHeaders(token) },
      'email request',
    );
    if (!response.ok) {
      throw new GithubOAuthError(
        `GitHub email request failed with ${response.status}`,
      );
    }
    const body = await this.readJson(response, 'email request');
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

  private apiHeaders(token: string): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': USER_AGENT,
    };
  }

  private async request(
    url: string,
    init: RequestInit,
    action: string,
  ): Promise<Response> {
    try {
      return await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new GithubOAuthError(`GitHub ${action} request failed`);
    }
  }

  private async readJson(response: Response, action: string): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new GithubOAuthError(`GitHub ${action} returned invalid JSON`);
    }
  }
}
