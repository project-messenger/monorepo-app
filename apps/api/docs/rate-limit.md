# Rate limiting (`src/rate-limit/`)

[← Backend rules](../AGENTS.md)

Public auth routes are rate-limited (KAN-124) in [`src/rate-limit/`](../src/rate-limit) on `@nestjs/throttler` with our
Redis `ThrottlerStorage` (`RedisThrottlerStorage`, an atomic fixed window in one Lua script: `INCR`, `PEXPIRE` only
on the first hit or when the TTL is missing, returns count and PTTL; a later request never extends the window). Keys
are `ratelimit:<namespace>:<policy>:<ip|email>:<sha256(tracker)>`; the IP counter hashes the normalized IP and the
IP-and-email counter hashes the normalized IP + normalized email (trim → NFC → lower case, the same rule as
registration, `src/common/email.schema.ts`) joined with NUL — no address or email in Redis, keys or logs. One Redis
holds the counters for every API instance.

- Policies live in `rate-limit.policies.ts`: `login` IP 30/15 min + email 10/15 min; `register` IP 20/h + email 3/h;
  `verify-email` IP 20/10 min + email 10/10 min; `verify-email-resend` IP 10/h + email 3/h; `forgot-password`
  IP 10/h + email 3/h; `reset-password` IP 10/15 min; `invitation-register`
  (`POST /api/invitations/by-token/{token}/register`) IP 10/h. Mark a handler with `@RateLimit('policy')` and
  describe the 429 with `@ApiTooManyRequestsResponse({ standardSchema: ErrorResponseSchema, description: RATE_LIMITED })`.
- `RateLimitGuard` is a global `APP_GUARD` that acts only on `@RateLimit` routes. Every request increments the IP
  counter and, if the body has a valid email, the IP-and-email counter too (both even when one is blocked; a missing
  or invalid email counts only IP). The email counter is keyed by the IP + email pair, so the same email from another
  IP has its own quota; IPv6 addresses are normalized by `/64` subnet (IPv4-mapped IPv6 becomes IPv4), so different
  addresses in one `/64` share that counter. Over either limit it answers 429 `ErrorResponse` with `errorCode: rate_limited`
  before validation, the handler, hashing or mail; `Retry-After` (whole seconds, at least 1) and `X-RateLimit-Limit`,
  `X-RateLimit-Remaining`, `X-RateLimit-Reset` describe the blocking counter (the longest wait when both block).
  Successful responses carry the headers of the counter closest to its limit. A 429 sets no cookie. Existing
  60 s cooldowns stay in their services: `verify-email/resend` and `forgot-password` answer 204 without sending a new
  email within 60 s (no business 429 there); resending an invitation
  (`POST /api/workspaces/{id}/invitations/{invitationId}/resend`, not rate-limited by KAN-124) still answers a
  business 429 without `errorCode`.
- Redis failures and timeouts fail open (allow the request, no headers) and warn at most once per minute with the
  error name only — no key, IP or email. If either counter of a request fails (fail-open record, `totalHits` 0), the
  whole request passes without headers. The node-redis client has an `error` listener, `reconnectStrategy: false`,
  `disableOfflineQueue: true`, bounded connect/command timeouts; failed or timed-out clients are force-destroyed with
  `destroy()` (not `close()`, which waits for a hung command), `onApplicationShutdown` closes with a bounded wait and
  destroys on timeout; it is created lazily on the first increment, so building `AppModule`, `setupApp()` and the
  OpenAPI generator never connect to Redis.
- `RATE_LIMIT_ENABLED=false` turns the guard off completely (no Redis call, no headers). `TRUST_PROXY` is passed to
  Express `trust proxy` in `app.setup.ts`: `0` (default) ignores `X-Forwarded-For`, `1` trusts the nearest proxy
  (the dev Nginx, `deploy/dev/compose.yml`); never trust more hops than there are proxies. `enableCors` exposes the
  rate-limit headers (`RATE_LIMIT_EXPOSED_HEADERS`). The general e2e config sets `RATE_LIMIT_ENABLED=false`;
  `test/rate-limit.e2e-spec.ts` turns limiting on by overriding `RATE_LIMIT_SETTINGS` with a unique Redis namespace
  per run/test (never `FLUSHDB`).
