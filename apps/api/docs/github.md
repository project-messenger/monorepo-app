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
  `FOR UPDATE` → connection row `FOR UPDATE` → channel/status checks → write. `channelId` must be a `channel` of
  the same project; transition ids must be statuses of the same project; composite FKs back this up. `null` clears
  a transition, omitted PATCH fields stay unchanged; unique violations map to
  `github_already_connected` / `github_repository_taken`. PATCH (body) and DELETE (query) require
  `expectedConnectionId` and `expectedVersion`; a mismatch under the locked row is `409 github_connection_conflict`
  with no writes or deletes. PATCH increments `version`; clearing transition rules when a column is deleted
  increments it in the same transaction; webhook metadata/visibility updates do not (KAN-145).
- Repository metadata (`id`, `full_name`, `is_private`, `default_branch`, `html_url`) comes from GitHub after
  verifying the installation with the current user's token (`GET /user/installations`,
  `GET /user/installations/{id}/repositories`), never from the request body alone. `installation_id` from the Setup
  URL is untrusted.
- On create, defaults are «На проверке» for opened/reopened, «Готово» for merged, `closedStatusId = null`; names
  match case-insensitively after trim. Missing defaults stay `null` («Не менять»). Deleting a board column clears
  matching transition ids and increments `version` in the same transaction (KAN-121, KAN-145).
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
  already linked differently with `github=account_linked_elsewhere` / `github=another_account_linked` (other link
  failures stay `github=oauth_failed`; the sign-in flow keeps `error=oauth_failed`).
  `DELETE /api/auth/github/link` (KAN-156) removes only the current user's `user_github_accounts` row and its tokens,
  is idempotent (`204`), keeps the session and does not touch `github_connections` or webhooks. Tokens are deleted
  locally and not revoked in GitHub; passwordless users may unlink too. In project settings `viewer.githubLinked`
  reports whether a link row exists even after its tokens expired or were cleared, while `viewer.githubLogin` stays
  `null` without usable tokens; the UI offers unlinking in both cases.
- `GithubAppClient` signs the app RS256 JWT and obtains one-hour installation tokens only server-side, scoped to
  `repository_ids: [repositoryId]`; installation tokens are never stored.
- `GithubIntegrationConfig` gates integration on all required env vars (see [API README](../README.md#переменные-окружения)):
  with an incomplete set, settings report `configured: false`, listing installations, listing installation
  repositories and creating a connection answer `503 github_not_configured`, and `/api/auth/github/link*` redirects
  with `github=oauth_failed`. Updating and deleting an existing connection do not check configuration.

## Webhooks and PR links

- `POST /api/github/webhooks` is `@Public`, hidden from OpenAPI, and captures the request body as raw bytes only on
  this route (`app.setup.ts`, up to 2 MB for long PR payloads); other JSON routes keep Nest's 100 KB default and do
  not retain raw bytes. It verifies `X-Hub-Signature-256` over the raw bytes in constant time and records
  `X-GitHub-Delivery` in `github_webhook_deliveries` in the same transaction as its effects: a duplicate delivery is a
  no-op and a failure rolls back both the delivery and its changes, so a later redelivery is processed again. GitHub
  does not automatically redeliver failed deliveries, so recovery requires a manual redelivery (or another retry
  mechanism). It answers `200` even for ignored events and never exposes whether the connection exists; never log
  payloads or tokens.
- It handles `pull_request`, `check_suite`, `status`, `repository` and `github_app_authorization`: upserts
  `github_pull_requests` and `github_checks`, updates connection metadata/visibility and installation on
  `repository` events (privatized/publicized/renamed/transferred) with separate watermarks for metadata and
  visibility, clears tokens by GitHub user id on authorization revocation, recomputes checks when a new head arrives
  (including checks that came before `synchronize`), and ignores stale snapshots/checks by payload timestamps. PR and
  check events may tighten a public repository to private but never make it public again or overwrite authoritative
  metadata. A stale snapshot does not overwrite PR fields or links, but an unprocessed transition still applies when it
  matches the stored PR state: a merge (`merge_processed_at IS NULL`, state `merged`), `opened`
  (`opened_processed_at IS NULL`; status only if the PR is open and no close, reopen or merge transition was
  processed), and `reopened` or closed-without-merge
  (`reopened_processed_at`/`closed_processed_at` and the delivery id store the snapshot `updated_at` and
  `X-GitHub-Delivery` and reset on the next transition of the other kind; equal `updated_at` with another delivery
  id is a distinct transition) while the snapshot is newer than the marker or equal with another delivery id, and
  the PR is open or closed-without-merge respectively. When a snapshot has the same `updated_at` as the stored PR
  but a different state (open vs closed/merged), GitHub's current PR state is checked with a repository-scoped
  installation token before locking the project; under the lock the server rechecks that the connection and the
  stored PR still match, and repeats the transaction if they changed, so waiting for GitHub does not hold the
  project lock. A snapshot that differs from GitHub's state is stale and does not overwrite the PR or move tasks. If
  GitHub is unavailable or the recheck retries are exhausted, the webhook answers `503` and the transaction rolls
  back the delivery and its changes; GitHub does not retry failed deliveries automatically, so the delivery must be
  redelivered manually (or by another retry mechanism), and the rollback makes that redelivery safe.
- Non-archived tasks are auto-linked by `<project.key>-<number>` in the PR title/body; edits remove non-matching auto
  links (`task_pull_requests`), while manual and dismissed links stay untouched. Linked active tasks move by the
  connection's status ids after `lockProject()`, recording `task_history` with `author = null` and emitting
  `task:updated` after commit. A head change resets the check summary.
- Manual linking (`GET/POST/DELETE .../tasks/{taskId}/pull-requests`) re-checks task activity, pages the task's PRs
  with private-repository access checked for the current user (`access: github_not_linked` /
  `repository_access_denied` with an empty list), uses an installation token scoped to the connected repository and
  verifies the GitHub response repository id. Unlinking marks the link dismissed so auto-link does not restore it.
  After PR data/link changes or disconnecting a repository, `project:<projectId>` receives
  `github:pull_requests_updated { taskIds }` without PR details; clients refetch HTTP where access is checked. If a
  PR or check event tightens the repository to private, the event includes every active task linked to the
  connection's PRs, not only the processed PR or head commit.

## Notifications

- `GithubNotificationsService` writes `integration` messages (no author) to the connection's channel: PR opened and
  merged are root messages; review requests, final CI per head commit and its result
  (`success`/`neutral`/`failure`; sent states are stored per PR commit in `github_pull_request_check_notifications`,
  so repeated failure after success is published too, while success after failure is not), closed without merge and
  other PR events are replies in the PR thread. Users may reply in a PR thread with normal messages; system roots
  still accept no replies. Changing the channel keeps old messages as history and the next message starts a new
  thread.
- Private repositories include only a safe fact and linked task keys; public repositories include author, title, link
  and check state. A public PR link in the channel opens in a new tab; private messages have no link, and private
  failure says «не пройдены», otherwise «завершены». Integration messages broadcast through `message:new` after commit
  like other messages.

## Tests

Unit tests live next to the code (`src/github/*.spec.ts`, `src/auth/github-*.spec.ts`).
`test/github-connections.e2e-spec.ts` covers all six connection routes on PostgreSQL with GitHub mocked via
`fetch`, including stale PATCH/DELETE after newer edits or a replacement connection;
`test/github.e2e-spec.ts` covers webhook deliveries, PR links, auto-transitions, checks and integration messages.
