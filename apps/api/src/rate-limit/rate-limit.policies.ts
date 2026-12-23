/**
 * Fixed-window policies of the public auth routes (KAN-124). Every request to
 * a protected route counts against the per-IP counter and, when the body has
 * a valid email, against the per-IP-and-email counter as well. A route is
 * refused (429) once either counter exceeds its limit.
 */
export interface RateLimitCounterPolicy {
  /** How many requests pass in one window; the next one is refused. */
  limit: number;
  /** Fixed window, milliseconds, starting at the first request. */
  windowMs: number;
}

export interface RateLimitPolicy {
  readonly ip: RateLimitCounterPolicy;
  readonly email?: RateLimitCounterPolicy;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

export const RATE_LIMIT_POLICIES = {
  login: {
    ip: { limit: 30, windowMs: 15 * MINUTE_MS },
    email: { limit: 10, windowMs: 15 * MINUTE_MS },
  },
  register: {
    ip: { limit: 20, windowMs: HOUR_MS },
    email: { limit: 3, windowMs: HOUR_MS },
  },
  'verify-email': {
    ip: { limit: 20, windowMs: 10 * MINUTE_MS },
    email: { limit: 10, windowMs: 10 * MINUTE_MS },
  },
  'verify-email-resend': {
    ip: { limit: 10, windowMs: HOUR_MS },
    email: { limit: 3, windowMs: HOUR_MS },
  },
  'forgot-password': {
    ip: { limit: 10, windowMs: HOUR_MS },
    email: { limit: 3, windowMs: HOUR_MS },
  },
  'reset-password': {
    ip: { limit: 10, windowMs: 15 * MINUTE_MS },
  },
  'invitation-register': {
    ip: { limit: 10, windowMs: HOUR_MS },
  },
  // Sign in with GitHub (KAN-56): both browser redirects count only the IP.
  'github-start': {
    ip: { limit: 20, windowMs: 15 * MINUTE_MS },
  },
  'github-callback': {
    ip: { limit: 30, windowMs: 15 * MINUTE_MS },
  },
} as const satisfies Record<string, RateLimitPolicy>;

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;
