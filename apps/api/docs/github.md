# GitHub integration (`src/github/`)

Implementation rules for KAN-139/140 (including `src/auth/github-*`). Decisions and contract —
[ADR-0027](../../../docs/adr/0027-github-integration.md), setup and routes —
[API README](../README.md#github-интеграция-kan-139), browser flow —
[auth flows](../../../docs/auth-flows.md#подключение-github-к-уже-вошедшему-пользователю-kan-139).

## Access and invariants

- One repository per project (`github_connections.project_id` unique) and globally (`repository_id` unique).
  Only `project_admin` reads settings/installations/repositories and connects, updates or removes a connection;
  Developer gets 403, missing project access is 404.
- Every connection mutation is one transaction: `lockMembership()` → `findProjectMemberAccess()` → project row
  `FOR UPDATE` → channel/status checks → write. `channelId` must be a `channel` of the same project; transition ids
  must be statuses of the same project; composite FKs back this up. `null` clears a transition, omitted PATCH fields
  stay unchanged; unique violations map to `github_already_connected` / `github_repository_taken`.
- Repository metadata (`id`, `full_name`, `is_private`, `default_branch`, `html_url`) comes from GitHub after
  verifying the installation with the current user's token (`GET /user/installations`,
  `GET /user/installations/{id}/repositories`), never from the request body alone. `installation_id` from the Setup
  URL is untrusted.
- On create, defaults are «На проверке» for opened/reopened, «Готово» for merged, `closedStatusId = null`; names
  match case-insensitively after trim. Missing defaults stay `null` («Не менять»). Deleting a board column clears
  matching transition ids in the same transaction (KAN-121).
- Private repository access is checked with the user's own token and the immutable GitHub repository id
  (`GithubRepositoryAccessService`); public metadata stays readable by project members. Missing authorization is
  `403 github_authorization_required`; a plain GitHub 403/404 is an access result, while other GitHub failures and
  rate limits (including a secondary rate limit answered with 403) map to `503 github_unavailable`. The same split
  applies to `GET /user/installations/{id}/repositories`: a plain GitHub 403 is
  `403 github_installation_access_denied`, while 404 stays `github_installation_not_found`.

## Tokens and GitHub clients

- User OAuth access/refresh tokens live only in `user_github_accounts`, encrypted with AES-256-GCM
  (`GithubTokenCipher`, key `GITHUB_TOKEN_ENCRYPTION_KEY`). Never log or return tokens, ciphertext, keys, or private
  PR data.
- `GithubUserTokensService.withValidToken()` decrypts tokens, refreshes an expired pair under a row lock (refresh
  token rotation; reuse a token already saved by another request), retries once after 401, clears stored tokens on
  `bad_refresh_token`, and returns `null` when authorization is unusable. If GitHub rotates the pair but the response
  is lost or the PostgreSQL transaction fails, the old pair stays stored; the next refresh clears it and the user
  must connect GitHub again (the local session stays).
- Sign-in (`/api/auth/github/callback`, KAN-56) works when `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set
  (otherwise `/api/auth/github*` redirects with `oauth_failed`) and stores tokens when encryption is configured.
  Account linking (`/api/auth/github/link*`) requires a session, uses `scope=offline_access`, a user-bound one-time
  Redis state and a separate `httpOnly` state cookie, keeps the same session, and rejects a GitHub account or user
  already linked differently (`oauth_failed`).
- `GithubAppClient` signs the app RS256 JWT and obtains one-hour installation tokens only server-side, scoped to
  `repository_ids: [repositoryId]`; installation tokens are never stored.
- `GithubIntegrationConfig` gates integration on all required env vars (see [API README](../README.md#переменные-окружения)):
  with an incomplete set, settings report `configured: false`, listing installations, listing installation
  repositories and creating a connection answer `503 github_not_configured`, and `/api/auth/github/link*` redirects
  with `github=oauth_failed`. Updating and deleting an existing connection do not check configuration.

## Tests

Unit tests live next to the code (`src/github/*.spec.ts`, `src/auth/github-*.spec.ts`).
`test/github-connections.e2e-spec.ts` covers all six connection routes on PostgreSQL with GitHub mocked via `fetch`.
