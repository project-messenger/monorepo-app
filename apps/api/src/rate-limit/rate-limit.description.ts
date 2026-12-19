/** OpenAPI description shared by the rate-limited public auth routes. */
export const RATE_LIMITED =
  'Too many requests: `ErrorResponse` with `errorCode: rate_limited`. The fixed window counts requests per IP and, when the body has an email, also per IP and email. `Retry-After` (seconds), `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset` describe the counter that ran out. No cookie is set and the handler does not run.';
