import { randomBytes, timingSafeEqual } from 'node:crypto';
import { normalizedEmailSchema } from '../common/email.schema.js';

/** Cookie holding the OAuth state and the validated `returnTo` (KAN-56). */
export const GITHUB_OAUTH_STATE_COOKIE = 'github_oauth_state';
/** Cookie path: both the start route and its callback match it. */
export const GITHUB_OAUTH_STATE_PATH = '/api/auth/github';
/** How long a GitHub sign-in attempt may take. */
export const GITHUB_OAUTH_STATE_TTL_SECONDS = 10 * 60;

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
  /** Verified and normalized email. */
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

/** The verified email to use: the verified primary one first, then any verified. */
export function pickVerifiedEmail(
  emails: readonly GithubEmail[],
): string | undefined {
  const candidates = emails
    .filter((entry) => entry.verified)
    .sort((a, b) => Number(b.primary) - Number(a.primary));
  for (const candidate of candidates) {
    const parsed = normalizedEmailSchema.safeParse(candidate.email);
    if (parsed.success) return parsed.data;
  }
  return undefined;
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

/**
 * The callback URL sent to GitHub. GITHUB_OAUTH_CALLBACK_URL wins when set
 * (behind a proxy); otherwise it comes from the request's protocol and host.
 */
export function githubCallbackUrl(
  configured: string | undefined,
  protocol: string,
  host: string | undefined,
  port: number,
): string {
  if (configured) return configured;
  const resolvedHost = host?.trim() || `localhost:${port}`;
  return `${protocol}://${resolvedHost}/api/auth/github/callback`;
}
