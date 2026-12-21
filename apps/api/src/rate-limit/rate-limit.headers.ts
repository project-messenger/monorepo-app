/** Header names of a rate-limited response; also exposed through CORS. */
export const RATE_LIMIT_HEADERS = {
  retryAfter: 'Retry-After',
  limit: 'X-RateLimit-Limit',
  remaining: 'X-RateLimit-Remaining',
  reset: 'X-RateLimit-Reset',
} as const;

export const RATE_LIMIT_EXPOSED_HEADERS = [
  RATE_LIMIT_HEADERS.retryAfter,
  RATE_LIMIT_HEADERS.limit,
  RATE_LIMIT_HEADERS.remaining,
  RATE_LIMIT_HEADERS.reset,
];
