/**
 * Injection token for the rate-limit settings of the app. A test can override
 * it (e.g. to enable limiting or use a unique Redis namespace) without
 * touching process.env or the root .env.
 */
export const RATE_LIMIT_SETTINGS = Symbol('RATE_LIMIT_SETTINGS');

export interface RateLimitSettings {
  enabled: boolean;
  /**
   * Second part of every Redis key (`ratelimit:<namespace>:<policy>:…`).
   * E2e tests set a fresh one per run, so they never see each other's counts
   * and never call FLUSHDB.
   */
  namespace: string;
}

export const DEFAULT_RATE_LIMIT_NAMESPACE = 'api';
