import { createHash } from 'node:crypto';
import { normalizeIp } from '@nestjs/throttler';
import { normalizedEmailSchema } from '../common/email.schema.js';
import type { RateLimitPolicyName } from './rate-limit.policies.js';

export type RateLimitCounterKind = 'ip' | 'email';

/** SHA-256 hex: neither an IP, an email nor a token is stored in Redis. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * The client address for the per-IP counter: an IPv4-mapped IPv6 address
 * becomes its IPv4 form and IPv6 is grouped by /64, so rotating addresses in
 * one subnet does not reset the count. The socket address is already picked by
 * Express `trust proxy` (TRUST_PROXY in app.setup.ts).
 */
export function normalizeClientIp(ip: string | undefined): string {
  const value = typeof ip === 'string' ? ip.trim() : '';
  return value ? normalizeIp(value) : 'unknown';
}

/**
 * The normalized email from a request body, if it is a valid address: the
 * same trim → NFC → lower case rule as register/login. A missing or invalid
 * value yields `undefined`, so only the per-IP counter applies — the request
 * still reaches the handler and gets its usual 400.
 */
export function emailTrackerFromBody(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const raw = (body as { email?: unknown }).email;
  if (typeof raw !== 'string') return undefined;
  const parsed = normalizedEmailSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Tracker of the per-IP-and-email counter: the normalized IP and the
 * normalized email joined with NUL (neither value can contain it), hashed by
 * `rateLimitKey`. The same email from another IP gets a separate counter, so
 * one client cannot exhaust the quota of the email owner.
 */
export function ipEmailTracker(ip: string, email: string): string {
  return `${ip}\u0000${email}`;
}

/**
 * Redis key of one counter: `ratelimit:<namespace>:<policy>:<ip|email>:<hash>`.
 * The tracker (normalized IP or normalized IP and email) is hashed, so a Redis
 * dump or MONITOR does not show addresses.
 */
export function rateLimitKey(
  namespace: string,
  policy: RateLimitPolicyName,
  kind: RateLimitCounterKind,
  tracker: string,
): string {
  return `ratelimit:${namespace}:${policy}:${kind}:${sha256Hex(tracker)}`;
}
