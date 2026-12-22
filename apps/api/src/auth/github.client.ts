import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.schema.js';
import type {
  GithubInstallation,
  GithubRepository,
} from '../github/github.schema.js';
import type {
  GithubEmail,
  GithubProfile,
  GithubUserTokens,
} from './github-oauth.js';

const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const API_URL = 'https://api.github.com';
const REQUEST_TIMEOUT_MS = 10_000;
const API_VERSION = '2022-11-28';
const USER_AGENT = 'messenger-api';
const REPOSITORIES_PER_PAGE = 100;
const INSTALLATIONS_PER_PAGE = 100;
const MAX_PAGES = 50;

/**
 * A failed GitHub call. The message is a fixed, safe description: tokens,
 * codes and response bodies never end up in it (and so never in logs).
 */
export class GithubOAuthError extends Error {
  /** HTTP status of a failed GitHub API response, when there was one. */
  readonly status?: number;
  /** The OAuth `error` code from a token response, e.g. `bad_refresh_token`. */
  readonly oauthError?: string;
  /** GitHub answered with a primary or secondary rate limit. */
  readonly rateLimited: boolean;

  constructor(
    message: string,
    details: {
      status?: number;
      oauthError?: string;
      rateLimited?: boolean;
    } = {},
  ) {
    super(message);
    this.name = 'GithubOAuthError';
    this.status = details.status;
    this.oauthError = details.oauthError;
    this.rateLimited = details.rateLimited ?? false;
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
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value)
    ? value
    : undefined;
}

function parseExpiry(seconds: unknown): Date | null {
  return typeof seconds === 'number' &&
    Number.isFinite(seconds) &&
    Number.isInteger(seconds) &&
    seconds > 0
    ? new Date(Date.now() + seconds * 1000)
    : null;
}

function parseRepository(value: unknown): GithubRepository {
  if (!isJsonObject(value)) {
    throw new GithubOAuthError('GitHub repository response is invalid');
  }
  const id = parseGithubId(value.id);
  const fullName =
    typeof value.full_name === 'string' ? value.full_name.trim() : '';
  const defaultBranch =
    typeof value.default_branch === 'string' ? value.default_branch.trim() : '';
  const htmlUrl = typeof value.html_url === 'string' ? value.html_url : '';
  if (
    !id ||
    !fullName ||
    typeof value.private !== 'boolean' ||
    !defaultBranch ||
    !htmlUrl.startsWith('https://github.com/')
  ) {
    throw new GithubOAuthError('GitHub repository response is invalid');
  }
  return {
    id,
    fullName,
    isPrivate: value.private,
    defaultBranch,
    htmlUrl,
  };
}

function parseInstallation(value: unknown): GithubInstallation {
  if (!isJsonObject(value)) {
    throw new GithubOAuthError('GitHub installation response is invalid');
  }
  const id = parseGithubId(value.id);
  const account = isJsonObject(value.account) ? value.account : null;
  const login =
    account && typeof account.login === 'string' ? account.login.trim() : '';
  const type =
    account && typeof account.type === 'string' ? account.type.trim() : '';
  if (id && login && type) {
    return { id, accountLogin: login, accountType: type };
  }
  // GitHub's installation account union also includes Enterprise, which
  // exposes name/slug instead of login/type.
  const enterpriseName =
    account && typeof account.name === 'string' ? account.name.trim() : '';
  const enterpriseSlug =
    account && typeof account.slug === 'string' ? account.slug.trim() : '';
  const enterpriseLogin = enterpriseName || enterpriseSlug;
  if (id && !login && enterpriseLogin) {
    return { id, accountLogin: enterpriseLogin, accountType: 'Enterprise' };
  }
  throw new GithubOAuthError('GitHub installation response is invalid');
}

export interface GithubPullRequestSnapshot {
  number: number;
  title: string;
  body: string;
  htmlUrl: string;
  authorLogin: string;
  authorAvatarUrl: string | null;
  state: 'open' | 'closed';
  isDraft: boolean;
  headSha: string;
  createdAt: Date;
  updatedAt: Date;
  merged: boolean;
  mergedAt: Date | null;
  closedAt: Date | null;
}

function parseTimestamp(value: unknown): Date | null {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    return null;
  }
  return new Date(value);
}

function parsePullRequestSnapshot(
  value: unknown,
  expectedNumber: number,
): GithubPullRequestSnapshot {
  const invalid = new GithubOAuthError(
    'GitHub pull request response is invalid',
  );
  if (!isJsonObject(value)) throw invalid;
  const number = value.number;
  const title = typeof value.title === 'string' ? value.title : null;
  const body =
    value.body === null || value.body === undefined
      ? ''
      : typeof value.body === 'string'
        ? value.body
        : null;
  const htmlUrl = typeof value.html_url === 'string' ? value.html_url : null;
  const state =
    value.state === 'open' || value.state === 'closed' ? value.state : null;
  const draft = typeof value.draft === 'boolean' ? value.draft : null;
  const head = isJsonObject(value.head) ? value.head : null;
  const headSha =
    head && typeof head.sha === 'string' && head.sha.length > 0
      ? head.sha
      : null;
  const user = isJsonObject(value.user) ? value.user : null;
  const authorLogin =
    user && typeof user.login === 'string' && user.login.trim().length > 0
      ? user.login.trim()
      : null;
  const authorAvatarUrl =
    user && typeof user.avatar_url === 'string' && user.avatar_url.length > 0
      ? user.avatar_url
      : null;
  const createdAt = parseTimestamp(value.created_at);
  const updatedAt = parseTimestamp(value.updated_at);
  const mergedAt = parseTimestamp(value.merged_at);
  const closedAt = parseTimestamp(value.closed_at);
  if (
    number !== expectedNumber ||
    !title ||
    body === null ||
    !htmlUrl ||
    !state ||
    draft === null ||
    !headSha ||
    !authorLogin ||
    !createdAt ||
    !updatedAt
  ) {
    throw invalid;
  }
  return {
    number,
    title,
    body,
    htmlUrl,
    authorLogin,
    authorAvatarUrl,
    state,
    isDraft: draft,
    headSha,
    createdAt,
    updatedAt,
    merged: value.merged === true || mergedAt !== null,
    mergedAt,
    closedAt,
  };
}

/**
 * Server-side calls of the GitHub App OAuth2 flow (KAN-56, KAN-133): authorize
 * URL, `code` → user tokens, refresh, `/user`, `/user/emails`, installation
 * repositories and one repository checked with the user token. Uses native
 * fetch; tests stub global fetch, so no request ever reaches GitHub. Tokens
 * are returned to the caller in memory only: they are never logged.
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
    const body = await this.apiRequest(token, '/user', 'user request');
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
    const body = await this.apiRequest(token, '/user/emails', 'email request');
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

  /**
   * `GET /user/installations`: GitHub App installations the user can access
   * through their user token, across pages (ADR-0027). Lets the UI choose an
   * installation without copying its id from the Setup URL.
   */
  async fetchUserInstallations(token: string): Promise<GithubInstallation[]> {
    const installations: GithubInstallation[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.apiRequest(
        token,
        `/user/installations?per_page=${INSTALLATIONS_PER_PAGE}&page=${page}`,
        'installations request',
      );
      if (!isJsonObject(body) || !Array.isArray(body.installations)) {
        throw new GithubOAuthError('GitHub installations response is invalid');
      }
      for (const entry of body.installations) {
        installations.push(parseInstallation(entry));
      }
      if (body.installations.length < INSTALLATIONS_PER_PAGE) break;
    }
    return installations;
  }

  /**
   * Repositories of one GitHub App installation that this user can access
   * through their user token. Checks the setup URL's `installation_id` against
   * GitHub instead of trusting it (ADR-0027).
   */
  async fetchInstallationRepositories(
    token: string,
    installationId: string,
  ): Promise<GithubRepository[]> {
    if (!/^[1-9][0-9]{0,18}$/.test(installationId)) {
      throw new GithubOAuthError('Invalid GitHub installation id');
    }
    const repositories: GithubRepository[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const body = await this.apiRequest(
        token,
        `/user/installations/${installationId}/repositories?per_page=${REPOSITORIES_PER_PAGE}&page=${page}`,
        'installation repositories request',
      );
      if (!isJsonObject(body) || !Array.isArray(body.repositories)) {
        throw new GithubOAuthError(
          'GitHub installation repositories response is invalid',
        );
      }
      for (const entry of body.repositories) {
        repositories.push(parseRepository(entry));
      }
      if (body.repositories.length < REPOSITORIES_PER_PAGE) break;
    }
    return repositories;
  }

  /** `GET /repos/{owner}/{repo}` with the user token, to check its access. */
  async fetchRepository(
    token: string,
    fullName: string,
  ): Promise<GithubRepository> {
    const parts = fullName.split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw new GithubOAuthError('Invalid GitHub repository name');
    }
    const body = await this.apiRequest(
      token,
      `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`,
      'repository request',
    );
    return parseRepository(body);
  }

  /** `GET /repos/{owner}/{repo}/pulls/{number}` for a manual task link. */
  async fetchPullRequest(
    token: string,
    fullName: string,
    number: number,
  ): Promise<GithubPullRequestSnapshot> {
    const parts = fullName.split('/');
    if (
      parts.length !== 2 ||
      !parts[0] ||
      !parts[1] ||
      !Number.isSafeInteger(number) ||
      number <= 0
    ) {
      throw new GithubOAuthError('Invalid GitHub pull request reference');
    }
    const body = await this.apiRequest(
      token,
      `/repos/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}/pulls/${number}`,
      'pull request request',
    );
    return parsePullRequestSnapshot(body, number);
  }

  private apiHeaders(token: string): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': USER_AGENT,
    };
  }

  private async apiRequest(
    token: string,
    path: string,
    action: string,
  ): Promise<unknown> {
    const response = await this.request(
      `${API_URL}${path}`,
      { headers: this.apiHeaders(token) },
      action,
    );
    if (!response.ok) {
      throw await this.errorFromResponse(response, action);
    }
    return this.readJson(response, action);
  }

  private async errorFromResponse(
    response: Response,
    action: string,
  ): Promise<GithubOAuthError> {
    let oauthError: string | undefined;
    try {
      const body: unknown = await response.json();
      if (isJsonObject(body) && typeof body.error === 'string') {
        oauthError = body.error;
      }
    } catch {
      // A non-JSON error page still becomes a safe fixed message.
    }
    const rateLimited =
      response.status === 429 ||
      response.headers.get('x-ratelimit-remaining') === '0' ||
      response.headers.has('retry-after');
    return new GithubOAuthError(
      `GitHub ${action} failed with ${response.status}`,
      { status: response.status, oauthError, rateLimited },
    );
  }

  private async tokenRequest(
    params: Record<string, string>,
    action: string,
  ): Promise<GithubUserTokens> {
    const response = await this.request(
      TOKEN_URL,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': USER_AGENT,
        },
        body: new URLSearchParams(params).toString(),
      },
      action,
    );
    if (!response.ok) {
      throw await this.errorFromResponse(response, action);
    }
    const body = await this.readJson(response, action);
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
