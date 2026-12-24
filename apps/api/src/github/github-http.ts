export const GITHUB_API_URL = 'https://api.github.com';
export const GITHUB_API_VERSION = '2022-11-28';
export const GITHUB_USER_AGENT = 'messenger-api';
export const GITHUB_REQUEST_TIMEOUT_MS = 10_000;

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

export function isJsonObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** GitHub's numeric user id as a decimal string (`bigint` in the database). */
export function parseGithubId(value: unknown): string | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : undefined;
  }
  return typeof value === 'string' && /^[1-9][0-9]{0,18}$/.test(value)
    ? value
    : undefined;
}

export async function githubRequest(
  url: string,
  init: RequestInit,
  action: string,
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(GITHUB_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GithubOAuthError(`GitHub ${action} request failed`);
  }
}

export async function readGithubJson(
  response: Response,
  action: string,
): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new GithubOAuthError(`GitHub ${action} returned invalid JSON`);
  }
}

export async function githubApiRequest(
  token: string,
  path: string,
  action: string,
): Promise<unknown> {
  const response = await githubRequest(
    `${GITHUB_API_URL}${path}`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': GITHUB_API_VERSION,
        'User-Agent': GITHUB_USER_AGENT,
      },
    },
    action,
  );
  if (!response.ok) {
    throw await githubErrorFromResponse(response, action);
  }
  return readGithubJson(response, action);
}

export async function githubErrorFromResponse(
  response: Response,
  action: string,
): Promise<GithubOAuthError> {
  let oauthError: string | undefined;
  let message = '';
  try {
    const body: unknown = await response.json();
    if (isJsonObject(body)) {
      if (typeof body.error === 'string') oauthError = body.error;
      if (typeof body.message === 'string') message = body.message;
    }
  } catch {
    // A non-JSON error page still becomes a safe fixed message.
  }
  // GitHub may answer 403 for a secondary rate limit without Retry-After and
  // with a positive x-ratelimit-remaining; the body says so explicitly.
  const secondaryRateLimit =
    response.status === 403 &&
    message.toLowerCase().includes('secondary rate limit');
  const rateLimited =
    response.status === 429 ||
    response.headers.get('x-ratelimit-remaining') === '0' ||
    response.headers.has('retry-after') ||
    secondaryRateLimit;
  return new GithubOAuthError(
    `GitHub ${action} failed with ${response.status}`,
    {
      status: response.status,
      oauthError,
      rateLimited,
    },
  );
}
