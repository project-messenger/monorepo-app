import { randomBytes, timingSafeEqual } from 'node:crypto';
import { normalizedEmailSchema } from '../common/email.schema.js';

/** Cookie holding the OAuth state and the validated `returnTo` (KAN-56). */
export const GITHUB_OAUTH_STATE_COOKIE = 'github_oauth_state';
/** HTTPS variant: `__Host-` stops a sibling subdomain from planting the cookie. */
export const GITHUB_OAUTH_STATE_HOST_COOKIE = `__Host-${GITHUB_OAUTH_STATE_COOKIE}`;
/** Same for connecting a GitHub account to an already signed-in user (KAN-139). */
export const GITHUB_LINK_OAUTH_STATE_COOKIE = 'github_link_oauth_state';
export const GITHUB_LINK_OAUTH_STATE_HOST_COOKIE = `__Host-${GITHUB_LINK_OAUTH_STATE_COOKIE}`;
/** Cookie path on plain HTTP localhost: both the start route and its callback match it. */
export const GITHUB_OAUTH_STATE_PATH = '/api/auth/github';
/** How long a GitHub sign-in or account-link attempt may take. */
export const GITHUB_OAUTH_STATE_TTL_SECONDS = 10 * 60;

export interface GithubOAuthStateCookie {
  name: string;
  path: string;
}

function githubStateCookie(
  frontendOrigin: string,
  baseName: string,
): GithubOAuthStateCookie {
  const hostName = `__Host-${baseName}`;
  return new URL(frontendOrigin).protocol === 'http:'
    ? { name: baseName, path: GITHUB_OAUTH_STATE_PATH }
    : { name: hostName, path: '/' };
}

/**
 * State cookie name and path for a frontend at `frontendOrigin` (`CORS_ORIGIN`):
 * `__Host-github_oauth_state` with `Path=/` on HTTPS, `github_oauth_state` with
 * `Path=/api/auth/github` on plain HTTP localhost (Safari drops `__Host-`
 * cookies from `http://localhost`). Same rule as `sessionCookieName()`.
 */
export function githubOAuthStateCookie(
  frontendOrigin: string,
): GithubOAuthStateCookie {
  return githubStateCookie(frontendOrigin, GITHUB_OAUTH_STATE_COOKIE);
}

/** State cookie of connecting a GitHub account (KAN-139). */
export function githubLinkOAuthStateCookie(
  frontendOrigin: string,
): GithubOAuthStateCookie {
  return githubStateCookie(frontendOrigin, GITHUB_LINK_OAUTH_STATE_COOKIE);
}

export interface GithubUserTokens {
  accessToken: string;
  refreshToken: string | null;
  accessTokenExpiresAt: Date | null;
  refreshTokenExpiresAt: Date | null;
}

export interface GithubProfile {
  /** GitHub's numeric id as a decimal string (bigint in the database). */
  id: string;
  login: string;
  name: string | null;
}

export interface GithubEmail {
  email: string;
  primary: boolean;
  verified: boolean;
}

export interface GithubIdentity {
  githubId: string;
  login: string;
  name: string;
  /** Verified and normalized primary email. */
  email: string;
}

export type GithubOAuthErrorCode = 'access_denied' | 'oauth_failed';

/** Random, unguessable OAuth state (256 bits, URL-safe). */
export function createOAuthState(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Encodes the state and the frontend path to return to into one cookie value.
 * Both parts are URL-safe: Express sends them unchanged and the cookie header
 * parser in the callback can split on the one dot.
 */
export function serializeOAuthState(state: string, returnTo: string): string {
  const safe = safeReturnTo(returnTo);
  return `${state}.${Buffer.from(safe, 'utf8').toString('base64url')}`;
}

/**
 * Reads the cookie from the start route. `returnTo` is validated again: a
 * tampered cookie must never become an open redirect. `undefined` for a
 * malformed or missing cookie.
 */
export function parseOAuthState(
  value: string | undefined,
): { state: string; returnTo: string } | undefined {
  if (!value) return undefined;
  const dot = value.indexOf('.');
  if (dot <= 0 || dot !== value.lastIndexOf('.')) return undefined;
  const state = value.slice(0, dot);
  const encodedReturnTo = value.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]{20,}$/.test(state)) return undefined;
  if (!/^[A-Za-z0-9_-]+$/.test(encodedReturnTo)) return undefined;
  const returnTo = Buffer.from(encodedReturnTo, 'base64url').toString('utf8');
  return { state, returnTo: safeReturnTo(returnTo) };
}

/** Constant-time comparison of the cookie's state and the callback's `state`. */
export function stateMatches(
  expected: string,
  actual: string | undefined,
): boolean {
  if (!actual) return false;
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(actual, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

// Origin used only to parse relative paths the way a browser would.
const PARSE_BASE = 'http://return-to.invalid';
const AUTH_PATHS: readonly string[] = ['/login', '/register'];

/**
 * Only a path inside the frontend is allowed; anything else becomes `null`.
 * Parsed with URL so tabs/newlines and a backslash are handled like in a
 * browser, and paths that normalize to `//host` are rejected. Same rule as
 * apps/web/src/features/auth/lib/return-path.ts.
 */
export function safeRelativePath(
  value: string | null | undefined,
): string | null {
  if (!value || !value.startsWith('/')) return null;

  let url: URL;
  try {
    url = new URL(value, PARSE_BASE);
  } catch {
    return null;
  }
  if (url.origin !== PARSE_BASE) return null;
  if (url.pathname.startsWith('//')) return null;
  const normalizedPathname = url.pathname.replace(/\/+$/, '');
  if (AUTH_PATHS.includes(normalizedPathname)) return null;

  return url.pathname + url.search + url.hash;
}

export function safeReturnTo(value: string | null | undefined): string {
  return safeRelativePath(value) ?? '/';
}

/**
 * The email to use (KAN-56): GitHub's primary email and only when GitHub
 * marks it verified. A verified secondary address is not a fallback: the
 * primary one proves which mailbox owns the GitHub account.
 */
export function pickPrimaryVerifiedEmail(
  emails: readonly GithubEmail[],
): string | undefined {
  const primary = emails.find((entry) => entry.primary && entry.verified);
  if (!primary) return undefined;
  const parsed = normalizedEmailSchema.safeParse(primary.email);
  return parsed.success ? parsed.data : undefined;
}

/** The name stored in `users.name`: GitHub name, else login, without NUL. */
export function githubDisplayName(
  profile: Pick<GithubProfile, 'name' | 'login'>,
): string {
  const raw = (profile.name?.trim() || profile.login.trim())
    .replaceAll('\u0000', '')
    .trim();
  return Array.from(raw || 'GitHub user')
    .slice(0, 100)
    .join('');
}

/** Reads one cookie from a `Cookie` header without adding a dependency. */
export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) {
      return part.slice(separator + 1).trim();
    }
  }
  return undefined;
}

export interface GithubCallbackUrlInput {
  /** GITHUB_OAUTH_CALLBACK_URL when set. */
  configured?: string;
  /** Browser-facing frontend origin (also the CORS origin). */
  corsOrigin: string;
  protocol: string;
  host?: string;
  /** X-Forwarded-Host set by a proxy such as Next.js rewrites. */
  forwardedHost?: string;
  port: number;
}

function firstHeaderValue(value: string | undefined): string | undefined {
  const first = value?.split(',')[0]?.trim();
  return first ? first : undefined;
}

/**
 * The callback URL sent to GitHub. When the browser talks to the frontend and
 * the frontend proxies `/api` (local `pnpm dev:web` → stand, or → local API),
 * the proxy reports the browser's host in `X-Forwarded-Host`. If that host is
 * the host of `CORS_ORIGIN`, the callback must stay on `CORS_ORIGIN`: the
 * state cookie lives on that browser origin, so a callback on the API's own
 * host would never receive it. Otherwise `GITHUB_OAUTH_CALLBACK_URL` wins;
 * without it the URL comes from the request's protocol and browser host.
 */
export function githubCallbackUrl(
  input: GithubCallbackUrlInput,
  path = '/api/auth/github/callback',
): string {
  const corsHost = new URL(input.corsOrigin).host.toLowerCase();
  const browserHost =
    firstHeaderValue(input.forwardedHost) ?? firstHeaderValue(input.host);
  if (browserHost?.toLowerCase() === corsHost) {
    return `${input.corsOrigin}${path}`;
  }
  if (input.configured) return input.configured;
  const resolvedHost = browserHost || `localhost:${input.port}`;
  return `${input.protocol}://${resolvedHost}${path}`;
}

/** Callback URL of connecting a GitHub account to a signed-in user (KAN-139). */
export function githubLinkCallbackUrl(input: GithubCallbackUrlInput): string {
  return githubCallbackUrl(input, '/api/auth/github/link/callback');
}
