# AGENTS.md

> Backend rules. They **add to** the root [`AGENTS.md`](../../AGENTS.md) (commands, "done", "don't", git, decisions,
> learning) — read it first. Don't repeat root rules here.

## Current state

The app is a NestJS 12 app with `GET /api/health`, dependency readiness at `GET /api/ready`, and sign-in (`src/auth/`, `src/users/`). `src/health/` stays the
reference for a new module. Configuration is set up: `@nestjs/config` reads only the root `.env` and validates it with the Zod schema in
`src/config/env.schema.ts` — read values via `ConfigService<Env, true>`, never `process.env`; a new variable goes into
the schema and root `.env.example`. Loading, precedence and dev startup details are documented in
[README.md](./README.md#переменные-окружения).
App-wide settings (global prefix `/api`, CORS and CSRF protection from `CORS_ORIGIN`,
Swagger, shutdown hooks) live in `src/app.setup.ts`, which both `main.ts` and e2e tests call — put new global settings there, not in
`main.ts`. Swagger UI is at `/api/docs`, the OpenAPI JSON at `/api/docs-json`; `pnpm --filter api openapi` writes the
same document to the committed `apps/api/openapi.json` without starting the server (`src/generate-openapi.ts`).
PostgreSQL is connected through Drizzle — see [Database](#database). Outgoing email: `MailService`
(`src/mail/`, nodemailer over SMTP, Mailpit locally and in CI) — import `MailModule` into the module that sends mail,
keep each email's text in its own builder next to it (`invitation-email.ts`) and escape user values in HTML; what a
request does when sending fails — [ADR-0015](../../docs/adr/0015-email-smtp-nodemailer.md). Never log links with
tokens; log a failed send with `describeMailError()` (`src/mail/mail-error.ts`), never the error's message or stack:
nodemailer puts the server's answer there, often with the recipient's address. WebSocket: see
[WebSocket](#websocket). HTTP contract: DTOs are Zod schemas in
`apps/api`, never Drizzle tables; `@nestjs/swagger` builds the OpenAPI document from them for the Orval client — see
[ADR-0009](../../docs/adr/0009-api-contract-openapi-orval.md). Authentication: server sessions in an httpOnly
cookie via `@nestjs/authentication`, no JWT — [ADR-0013](../../docs/adr/0013-auth-server-session.md); see
[Authentication](#authentication). GitHub integration (`src/github/`, KAN-139, ADR-0027): one repository per project
(`github_connections`, `project_id` and `repository_id` both unique). Only a Project Admin manages settings,
installation repositories and connect/update/disconnect; a Developer gets 403, a workspace Owner or Admin outside the
project 404 (`findProjectMemberAccess`). Mutations lock `lockMembership()` → `findProjectMemberAccess()` → project row,
and validate that the notification channel is a channel of the project and statuses are its statuses (composite FKs
repeat the status/project and channel/project pairs). Repository data comes from GitHub after the user's own token
verifies the installation (`GET /user/installations` for the list and
`GET /user/installations/{id}/repositories` for repositories), never from the request body alone. Linked GitHub tokens
live in `user_github_accounts` encrypted with AES-256-GCM (`GITHUB_TOKEN_ENCRYPTION_KEY`); GitHub App integration
requires `GITHUB_CLIENT_ID/SECRET`, `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY` (base64 PEM),
`GITHUB_TOKEN_ENCRYPTION_KEY` and `GITHUB_WEBHOOK_SECRET`, otherwise integration actions answer
`503 github_not_configured` while GitHub sign-in still works. `GithubUserTokensService.withValidToken()` refreshes
expired tokens or retries once after 401 under a row lock, clears tokens on `bad_refresh_token`, and returns `null`
for no usable authorization (callers answer `403 github_authorization_required`); never log/return tokens or
ciphertext. `GET /api/auth/github/link` and `/link/callback` connect GitHub to an already signed-in user with
`scope=offline_access`, a user-bound one-time Redis state and a separate state cookie; the session stays the same.
`GithubAppClient` signs the app JWT and obtains short-lived installation tokens only server-side.
`GithubRepositoryAccessService` checks a private repository with the user's token and verifies the immutable
repository id (public is readable by project members); GitHub rate limits and failures other than plain 403/404 are
rethrown so endpoints answer `503 github_unavailable`. Auto-transition settings are stored per connection:
`opened_status_id`, `reopened_status_id`, `merged_status_id`, `closed_status_id` (defaults from columns «На проверке»
and «Готово», else «Не менять»); deleting a board column clears matching connection settings to «Не менять» in the
same transaction. Webhooks (`src/github/github-webhook*.ts`, KAN-140):
`POST /api/github/webhooks` is `@Public`, hidden from OpenAPI, needs `rawBody: true` (set in `main.ts` and webhook
e2e), verifies `X-Hub-Signature-256` over raw bytes in constant time and records `X-GitHub-Delivery` in
`github_webhook_deliveries` inside the same transaction as its effects (a duplicate is a no-op; a failure rolls the
delivery back). It handles `pull_request`, `check_suite`, `status`, `repository` and `github_app_authorization`: upserts
`github_pull_requests` and `github_checks`, updates connection metadata on `repository` events (privatized/publicized/
renamed/transferred), clears tokens by GitHub user id on authorization revocation, recomputes checks when a new head
arrives (including checks that came before `synchronize`), ignores stale snapshots/checks by payload timestamps, auto-links non-archived tasks by `<project.key>-<number>` in title/body and removes non-matching auto links on edits
(`task_pull_requests`; manual and dismissed links stay untouched), moves linked active tasks by the connection's status ids recording status history with
`userId = null` after `lockProject()`, recomputes the PR check summary for the head commit (a changed head resets it),
posts integration messages (`GithubNotificationsService`, KAN-140) and emits
`task:updated` / `github:pull_requests_updated { taskIds }` / `message:new` after commit. Never log payloads or
tokens; the webhook controller answers `200` even for ignored events and never exposes whether the connection exists.
Users can manually link/unlink PRs of the connected repository; the manual API re-checks task activity, uses an
installation token scoped to the connected repository and verifies the GitHub response repository id. Installation
tokens are scoped to the connected repository (`repository_ids`); PR responses must match the connected `repositoryId`.
`GithubPullRequestsUpdatedPayload` carries only task ids; clients refetch PR data over HTTP where access is checked
for the current user.
Workspaces (`src/workspaces/`): the workspace itself (KAN-75) and its members — list,
role change, removal, leave, ownership transfer (KAN-79) — are implemented. Who may do what is in
`workspace-permissions.ts` (the matrix of [docs/permissions.md](../../docs/permissions.md)); a stranger gets the same
404 as for a missing workspace; a transaction that changes a workspace or its members starts with `lockMembership()`
(`workspace-locks.ts`, the lock order is explained there), or with `lockWorkspace()` when the user is not a member yet
(accepting an invitation). Invitations (KAN-79, `InvitationsService`): the table keeps only pending ones (accept,
decline and cancel delete the row) and only the SHA-256 of the link token; the email goes after the commit (ADR-0015).
Projects (`src/projects/`): projects and their members (contract KAN-71, implementation KAN-93; project key and
default task statuses KAN-122). Who may do what is in `project-permissions.ts`; `findProjectAccess()`
(`project-access.ts`) reads the project with the caller's roles and answers 404 to whoever may not see it;
`findProjectMemberAccess()` additionally refuses workspace Owners/Admins who are not project members (404). Changes
start with `lockMembership()` like the workspace ones. A project's `key` is 2–10 characters A–Z/0–9 starting with a
letter, normalized to upper case by `ProjectKeySchema` and unique per workspace (`projects_workspace_id_key_unique`
plus a format `CHECK`); it is required on create (`POST`), editable through `PATCH` only while the project has no
tasks at all, active or archived (`409 project_key_locked` otherwise; the same normalized key is a true no-op
without a task lookup or `updatedAt` bump), and a conflict answers `409 project_key_taken`. `PATCH` takes the project
row `FOR UPDATE` before checking for tasks; a key change resets `projects.next_task_number` to 1 so the first task
under the new key gets number 1. `POST` inserts the four `DEFAULT_TASK_STATUSES` (`src/tasks/task-statuses.ts`) in the
same transaction. `project_members` points at `workspace_members` with `ON DELETE CASCADE`, so removal from or
leaving a workspace takes the user out of its projects without code in `MembersService`.
Tasks (`src/tasks/`, KAN-122; board, columns, move and blocking KAN-121; contract in
`tasks.schema.ts`/`tasks.controller.ts`/`board.controller.ts`): `/api/workspaces/:id/projects/:projectId/tasks`
supports list (short `TaskCard`s with filters, no description/checklist), create, full read, edit, archive, restore,
permanent delete, history and checklist CRUD; the project board is `BoardService`/`BoardController`
(`GET .../board`, column management under `.../board/columns`, and `PATCH .../tasks/{taskId}/move` on
`TasksController`). Only project members see or change tasks or the board (`findProjectMemberAccess()`); workspace
Owner/Admin outside the project gets 404. Every task/checklist/board mutation locks in the order `lockMembership()` →
`findProjectMemberAccess()` → project row `FOR UPDATE` → statuses/tasks/checklist, wrapped in
`withDeadlockRetry()`. Task numbers are allocated atomically by incrementing `projects.next_task_number` inside that
transaction (a rollback returns the number); deleting a task never reuses its number while the key stays the same
(a key change is allowed only with no tasks and resets the counter). Task/checklist `position` values
are bigint decimal strings with step 1024, appended at the maximum of the target status/task. A task key is
`<project.key>-<number>`. `statusId` must be a status of the same project and `assigneeId` a member of the same
project, both checked in the transaction and answered 400; otherwise 404. A `source` is `{ conversationId, messageId }`
of a channel in the same project that the caller may currently read (`requireAccessibleChannelMessage()` follows
closed-channel membership), otherwise the same 404; messages deleted later clear both source columns
(`ON DELETE SET NULL`) leaving the task, and project members see the source only as ids even without access to the
closed channel. `PATCH` records one `task_history` row per field whose value really changes (no row on no-op;
checklist changes are not in history; author is null for automatic changes), storing status/user `{ id, label }`
labels at the time of change; an actual status change moves the task to the end of the target status. Archiving,
restoring and deleting are Project Admin only (`canArchiveTask()`, `canDeleteTask()`; Developer gets 403 on an
existing task, non-members and a missing task get 404). `tasks.archived_at` is null while active; `POST .../archive`
sets it and records an `archived` history entry (false → true), `POST .../restore` clears it (true → false) and puts
the task at the end of its current column (`COALESCE(MAX(position), 0) + 1024` through `nextTaskPosition()` under the
project row lock; the status, checklist, history and source stay, and only the `archived` history entry is written).
Both are idempotent no-ops without history when repeated. The board (`GET .../board`) returns every column of the
project in `(position, id)` order, including empty ones, with only active cards (`archived_at IS NULL`) ordered by
`(position, id)`; filters `assigneeId` (UUID or `none` for unassigned), `priority`, `dueFrom` and `dueTo` are
combined with AND and never hide columns. Columns are `task_statuses` (KAN-121): `BoardColumnSchema` is
`{ id, name, position }`; only a Project Admin creates (appended), renames, reorders (body `columnIds` must list
every column of the project exactly once, else 400) or deletes them (`canManageBoardColumns()`; Developer 403,
other-project/missing column 404). Names are trimmed 1–100 characters and unique per project without regard to case
(`task_statuses_project_name_unique`, `409 column_name_taken`). Deleting checks `last_column` before
`column_not_empty`; a column with active or archived tasks cannot be deleted and a project always keeps at least one
column. The first column in board order is the default for new tasks. Renaming to the same trimmed name is a no-op.
`PATCH .../tasks/{taskId}/move` takes `{ statusId, beforeTaskId }`: the moved task must be active (missing 404,
archived `409 task_archived`); `statusId` must belong to the project and `beforeTaskId` (or `null` to append) must be
another active task of the target column in the same project, else 400. The move inserts before `beforeTaskId`,
serializes under the project row lock, writes a `status` history entry only when the column changes, and is a no-op
without history or event when the task would stay in its current position. Positions are active-task bigint step
1024; when the resulting neighbors leave no gap (`right - left <= 1`) the target column's active cards are rebalanced
to 1024, 2048, … in the same transaction (the source column is never rebalanced) and the response `{ task, positions }`
lists their new positions, otherwise `positions` is `[]`. A status change through task `PATCH` also moves the task to
the end of the target column. `tasks.blocked_reason` is nullable (CHECK null or length 1–200); the API exposes
`blockedReason` on `Task`/`TaskCard` and changes it through task `PATCH` (trimmed 1–200 or `null` to clear, allowed
to Project Admin and Developer), recording a `blocked` history entry (old/new string or `null`) only on a real change.
It is not in `CreateTaskRequest`, has no board filter yet, and notifications are deferred. Post-commit events go to
`project:<projectId>`: `task:created` (`TaskCard`), `task:updated` (`TaskCard`, including auto-unassign on member
removal/leave), `task:archived` (`TaskCard`), `task:restored` (`TaskCard` with the new end position), `task:deleted`
(`{ taskId }`), `task:moved` (`{ task, positions }`) and `board:columns_updated` (ordered `BoardColumn[]` after
column create/rename/reorder/delete).
`GET /tasks` returns active tasks only by default and archived tasks with `?archived=true`; `GET` by id and history
work for archived tasks, while `PATCH` and checklist mutations answer `409 task_archived` until restored. `DELETE`
hard-deletes the task; checklist and history go by `ON DELETE CASCADE`, and the task number is not reused while the
key stays the same. Removing a member from a project or workspace, or leaving a workspace, calls
`clearAssigneeForExcludedMember()` (`assignee-removal.ts`) in the same transaction, which clears `assignee_id` on
their tasks and inserts an automatic history row. Migration `20261219213844_steady_anthem` adds the tables, backfills
deterministic keys for existing projects and inserts the four default statuses for each; migration
`20261221081806_task_archive` adds `tasks.archived_at` and the `archived` task history field; migration
`20261221140531_familiar_mikhail_rasputin` adds `tasks.blocked_reason` (with its length CHECK), the `blocked`
task history field and the board column position index.
Conversations (KAN-96, KAN-106, KAN-107, KAN-108, `src/conversations/`, [ADR-0019](../../docs/adr/0019-direct-messages.md),
[ADR-0025](../../docs/adr/0025-project-channels-and-conversation-kinds.md)): one `conversations` table with `kind`
(`dm`, `channel`, `group`, `self`), `conversation_members`, `messages` (`kind` user/system, nullable author for system
messages; nullable `saved_from_conversation_id` and `saved_from_message_id` for a saved copy). Read or write a
conversation only after `findAccessibleConversation()` (`conversation-access.ts`): the
user is still in its workspace and either in `conversation_members` for a dm or group, in the project of an open
channel, both in the project and in `conversation_members` for a closed channel, or its owner (and in
`conversation_members`) for a self chat; otherwise answer
`conversationNotFound()` (404 / `not_found`). Direct-message membership rows stay
after a user leaves; group membership is removed when a user leaves or is removed from their workspace; channel
membership follows project and workspace membership (`ChannelsService`/`GroupsService` hooks called in the same
transaction). Project channels (`ChannelsService`/`ChannelsController`): the default public channel
«Обсуждения» is created with a project; `ChannelsService.backfillDefaultChannels()` runs at API startup (after
`app.init()` attaches the WebSocket server, before listening) for projects and members the previous API created after
the migration, so `GET` stays read-only, and subscribes open sockets of a restored channel's project members. The
startup attempt is bounded by a common budget (statement, lock and transaction timeouts plus a client-side deadline
that drops an unresponsive connection) covering discovery, workspace transactions and the room access checks, so a
held workspace lock or a silent server does not keep the HTTP port closed; workspaces deferred by the budget are tried
first on retry, and failed or deferred workspaces and failed room re-checks are retried in the background with a
pause. The default channel name is reserved: `create()` rejects it with `409 channel_name_taken` until the backfill
has created the open default channel. Channel rooms are joined only after a fresh access check and checked again
after joining (ADR-0020): a delayed join started after a removal does not enter the room, and a removal between the
two checks is caught by the second check (the sockets may be in the room briefly until it runs). Only `project_admin`
creates channels and manages closed-channel members; a Project Admin sees every
channel card but reads/writes a closed channel only after joining. System messages go through
`MessagesService.addSystemMessage(tx, ...)` in the event's transaction and are broadcast after commit with
`RealtimeRooms.emitNewMessage()`.
Groups (`GroupsService`/`GroupsController`, `/api/workspaces/:id/groups`): any workspace member creates one; the
creator becomes `owner_id` and a participant, and `participantIds` (0–99 other members of the same workspace) are
added in the same transaction, so a group has 1–100 participants total. The name is optional (0–100 after trim,
stored NULL when empty), not unique. Only participants read a group; only its owner renames it or adds/removes
participants. Leaving or being removed deletes the `conversation_members` row, so access is revoked in the database
and the sockets leave the group room after commit like channels (the Redis outage caveat of ADR-0011 applies to
groups too), while message rows stay; adding the user back restores the whole history. The owner's departure passes
ownership to the earliest remaining participant (ordered by `conversation_members.created_at` then `user_id`;
participants created together share a timestamp, so the tie is broken by the lower id); the last participant leaving
deletes the conversation. Adding, leaving and removal write system messages
(«X присоединился», «X покинул группу», «X исключён из группы»); creation writes none. Workspace removal/leaving
uses `GroupsService.removeFromWorkspaceGroups()` in the same transaction as the membership deletion: it removes the
user from all groups without system messages, passes ownership on, deletes groups left without participants, and
returns all group ids whose sockets must leave the rooms after commit (`ChannelsService.leaveChannelRooms()`). Group
room joins/leaves use the same post-commit re-checks as channels (`ChannelsService.joinChannelRooms()` /
`leaveChannelRooms()`).
Self chats (`ConversationsService.openSelfChat`, `GET /api/workspaces/:id/self-chat`, KAN-108,
[ADR-0026](../../docs/adr/0026-self-chat.md)): one personal conversation with oneself per user in a workspace,
created lazily on the first `GET` and idempotently (the partial unique index `conversations_self_unique` keeps one
row per workspace and owner when requests race). The owner is
`owner_id` and the only `conversation_members` row. Only the owner reads and writes it; Workspace and Project roles
give no access to somebody else's self chat. Messages use the same history endpoint and WebSocket events/rooms as
other conversations; `message:send` accepts optional `savedFrom { conversationId, messageId }` only when the target
conversation is the sender's self chat. The server checks source access and reads the source message with one
`findAccessibleMessage()` query against one snapshot (so a message that became visible only after access was lost
cannot be copied), takes the source message's text from the database (not from the client `text` payload) and stores
the two nullable columns (generic, so forwarding can allow other
target kinds later without a migration). A composite FK `(saved_from_conversation_id, saved_from_message_id) →
messages(conversation_id, id)` with `ON DELETE SET NULL` keeps the saved copy's text when the original message or
conversation is deleted; losing access to the source never affects the copy. Clearing the link goes through the
trigger `messages_saved_from_clear`: it takes a new `changeSeq` from the copy conversation's `lastSeq` (same
transaction), so `message:sync` returns the copy with `savedFrom: null`; the partial index
`messages_saved_from_idx` serves the FK's lookup of copies. A copy send locks the source message `FOR KEY SHARE`
before locking the self chat row, so a concurrent source deletion and send do not deadlock. This order does not
cover every deletion path: workspace deletion, project deletion with a channel message saved into another
workspace, and two workspaces with saved copies of each other can still lock saved-from rows, copy conversations and
their counters in another order, so PostgreSQL may abort one transaction
with `40P01`. Those operations (`MessagesService.send`, workspace/project removal, workspace member removal/leaving
and group leaving) wrap the whole transaction in `withDeadlockRetry()` (`src/database/deadlock-retry.ts`), which
retries a deadlock victim up to three times; a rolled-back transaction leaves no changes, so repeated attempts are
safe. Leaving or being removed from the workspace keeps the self chat and its membership row, as for DMs, but
access requires workspace membership, so the self chat disappears while the user is out and returns with the
history when they are invited back. Workspace room hooks (`joinWorkspaceRooms` / `leaveWorkspaceRooms`) cover `dm`
and `self`, so the owner's sockets enter and leave the self chat room with the workspace. `MembersService` reads the
personal room names in the same transaction as the membership deletion (`workspaceRoomNames()`) and passes them to
`leaveWorkspaceRooms()`, which takes local sockets out immediately before the membership re-check, so a failed read
after the commit cannot delay the removal; the re-check restores rooms if the user was invited back meanwhile.
Channel and group room revocation starts alongside that hook and does not wait for personal room reconciliation.
`RealtimeRooms.leave()` removes local sockets synchronously; other instances process the Redis `socketsLeave`
without confirmation and may still receive an in-flight `message:new` until they handle it. The hooks reconcile rooms
against the current membership repeatedly; a failed re-check after joining or exhausted attempts to stabilize the
membership leave the joined rooms at once (fail closed). There is no background retry or delayed pass: a delayed task
could read membership after a return and join after the next removal's leave, leaving an excluded socket in the room
if the process stops before its re-check. A member who is still in the workspace may miss events until reconnecting or
opening the chat (`message:sync` catches up). Two remote orderings are possible:
- A late `socketsLeave` after a join from another instance can leave a DM socket out of `chat:<id>` until the socket
  reconnects or the chat is opened again (`openDirectMessage`/`openSelfChat` reconcile for an active member);
  `message:sync` catches up. In a self chat `message:send` additionally broadcasts `message:new` only for
  `kind = 'self'` to the sender's `user:<id>` room using the conversation kind read with the save (no query after
  commit).
- A late `socketsJoin` after a removal's `socketsLeave` can happen while all processes stay alive, not only in
  the short window between a synchronous join and its re-check if the process stops (ADR-0020): the Redis adapter
  publishes `socketsJoin` without confirmation and does not guarantee cross-instance delivery order, so a join
  emitted before the removal can reach the socket's instance after the removal's leave and re-subscribe the
  socket. No background task can repeat a join after a completed removal; this ordering existed for
  `joinWorkspaceRooms()` and `openDirectMessage()` before KAN-108. Once the user is removed,
  `openDirectMessage()`/`openSelfChat()` return 404 before any room reconciliation, so opening the chat does
  not remove that subscription; reconnecting the socket does (the old connection closes and the new one gets
  only current rooms). History, send and `message:sync` still check access in the DB, not in the room.
An already-authorized self-chat send can still reach the owner's other tabs through that user room after a local leave
from `chat:<id>` (the ADR-0020 check-then-act window); it reveals nothing to other users and new requests are refused.
The sender is the only recipient in a self chat, so the owner's open tabs get new messages even if the `chat:<id>`
subscription is lost or delayed, and `message:sync` recovers anything missed; other conversation kinds broadcast
only to `chat:<id>`. Account deletion is not implemented yet
(ADR-0016/KAN-90); when it is, it must delete the self conversation and its messages in the same transaction (the
`owner_id` FK already cascades on a hard user delete, and workspace deletion cascades conversations and messages).

Threads (`MessagesService`, KAN-123, KAN-140): one-level replies. `messages.parent_id` points at a root user or
`integration` message (`parent_id IS NULL`, `kind IN ('user', 'integration')`) of the same conversation. A composite FK
`(conversation_id, parent_id) → messages(conversation_id, id)` and the check `parent_id <> id` keep it in the
same conversation and not to itself, with no `ON DELETE` action; partial indexes `messages_thread_replies_idx`
and `messages_root_history_idx` serve thread pages and root-only history. A reply is an ordinary message with
`parentId`: same `seq`/`changeSeq` counter, same `chat:<id>` room (a self chat still also goes to the owner's
`user:<id>` room), same access and `clientId` idempotency; there is no separate thread room and no
`message:updated` for the root. `message:send` accepts optional `parentId`; it is validated inside the
conversation transaction after the retry lookup by `clientId` and before taking the next `seq`, and a
missing/non-root/system/foreign message returns `invalid_payload` (a retry returns the saved message with its own
`parentId` and current summary). The root summary (`replyCount`, `lastReplyAt`, `replyParticipantIds` ordered by
each author's latest reply, latest first) is computed in the same snapshot for a page, `message:sync` or retry,
never stored, and does not change the root's `changeSeq`; replies always carry the empty summary, and
`replyParticipantIds` includes only `user` authors while `replyCount` counts all replies. `MessagesService.addIntegrationMessage()`
writes an `integration` message (no author) inside the caller's transaction and validates an optional root parent;
`GithubNotificationsService` posts PR opened/merged as roots and review requests, final CI once per head commit,
closed without merge and other PR events as replies in the PR thread. Private repository messages contain only a
safe fact and linked task keys, while public ones include author, title, link and checks. Users may reply in a PR
thread; system roots still accept no replies.
`GET /api/conversations/:id/messages` returns only roots; `GET /api/conversations/:id/messages/:messageId/replies`
pages one root's replies (404 without access or for a message that is not a root user or integration message of the
conversation); `message:sync` returns changed roots and replies. A `MessagePage.lastChangeSeq` cursor only catches
changes after its snapshot — it is not confirmation that existing replies were loaded, so read a root's thread via
`/replies`. System messages are never replies.

### Database

Drizzle v1 RC (`1.0.0-rc.6`, pinned), `pg` driver, `@nestjs/drizzle`; conventions — [ADR-0012](../../docs/adr/0012-orm-drizzle.md).
The RC is newer than most training data: check the v1 docs (orm.drizzle.team) and package types, not 0.x examples.

- Inject: `@InjectDrizzle() private readonly db: Database` (`src/database/database.ts`).
- Tables: `src/<domain>/<domain>.table.ts`, explicit snake_case names; re-export each file from
  `src/database/schema.ts`, otherwise drizzle-kit doesn't see it.
- Migrations: `db:generate` → read `migration.sql` → `db:migrate`; commit the whole folder, never edit it, never
  `drizzle-kit push`. After merging main — `db:check`.
- Constraint violations — only `isUniqueViolation(err, constraint)` and `isForeignKeyViolation(err, constraint)` (`src/database/constraint-violation.ts`).
- Deadlocks (`40P01`) — retry a transaction that can lock rows across workspaces or messages with
  `withDeadlockRetry()` (`src/database/deadlock-retry.ts`): a deadlock rolls the whole transaction back, so the
  callback must have no effects outside the database (or reset its local state inside the callback). The saved-from
  FK and its trigger update copy conversations and counters in another workspace, so workspace, project, member and
  group deletion plus saved-copy sends use it (ADR-0026). Do not try to keep a single global lock order across
  workspaces for this. After an API-only rollback to a version before KAN-108 the old API does not retry these
  deletions, so concurrent workspace deletions with mutual saved copies, deleting a project whose channel messages
  are saved in another workspace while that workspace is deleted, or leaving the last member of a group (or a
  workspace member removal/leave that deletes an emptied group) while the workspace holding a copy of its message is
  deleted, can fail with `40P01`; run workspace, project and group deletions (including leaving the last group member
  and membership changes that delete groups) that may touch saved copies sequentially or return a compatible API with
  retries (see `deploy/OPERATIONS.md`).
- Log a failed query with `describeDatabaseError(err)` (`src/database/database-error.ts`), never the error itself:
  its message and parameters may hold private message text.
- Races ([ADR-0020](../../docs/adr/0020-check-then-act-races.md)): a few-ms window between a permission check and
  the read or write after it is accepted — don't add locks or merge queries for it. Data invariants (no duplicates,
  `seq` order, an Owner per workspace, counters, limits) are always kept by the database: unique index, `CHECK`,
  `FOR UPDATE`, a single `UPDATE`. A race that leaves a wrong state for good (a socket stays in a room) is always
  closed, e.g. by checking again after the action.
- The connection check stays in `main.ts`: `openapi` (CI) builds `AppModule` without a DB. e2e tests need one
  (`pnpm infra:up`, `db:migrate`); CI applies the migrations before them.

Workflow for people — [README.md](./README.md#база-данных).

### Authentication

- **Every route needs a session by default**: `AuthenticationModule` registers a global guard (`src/auth/auth.module.ts`).
  Mark a route `@Public()` only when the contract says it works without one; the signed-in user is
  `@CurrentUser()` (type `PublicUser`, no password hash).
- Sessions: `DrizzleSessionStore`; sign-in and sign-out go through the package's `SignInService` (it sets the cookie,
  replaces the old session, refuses other origins) — don't set cookies or write `sessions` rows by hand.
- No session until the email is verified ([ADR-0017](../../docs/adr/0017-email-verification-code.md)): `AuthService`
  signs in only a user whose `users.email_verified_at` is set. Codes go through `VerificationCodeService` (its limits
  are checked in SQL, with the database's `now()`); store only their hash and never log a code.
  `test/email-verification.e2e-spec.ts` reads codes from Mailpit (`test/mailpit.ts`).
- Password reset (KAN-89): the package's `PasswordResetService` runs it (`POST /auth/forgot-password`,
  `POST /auth/reset-password`); our side is `PasswordResetAccountHandler` (lookup, the email with its 60 s limit,
  the password update, which also verifies the email) and `DrizzleEmailTokenStore` (`email_tokens`, only the token's
  hash). The package registers both by their constructors, like the session store.
- Passwords: the package's `PasswordHasher` only. Never return the hash or put a password, code, token or cookie in a
  log; `test/auth-flow.e2e-spec.ts` checks the logs.
- The cookie name comes from `sessionCookieName()` (`src/auth/session-cookie.ts`); e2e tests run with the dev origin,
  so they expect `sid`.
- Tests that hash passwords override it with `new PasswordHasher({ logN: 10 })` (see `test/auth-flow.e2e-spec.ts`).

### Rate limiting

Public auth routes are rate-limited (KAN-124) in [`src/rate-limit/`](./src/rate-limit/) on `@nestjs/throttler` with our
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

### WebSocket

socket.io in `src/realtime/` ([ADR-0018](../../docs/adr/0018-websocket-gateway.md), rules of realtime —
[ADR-0011](../../docs/adr/0011-realtime-messaging.md)).

- One gateway, `RealtimeGateway`: its handshake middleware lets in only a signed-in user, so `socket.data`
  (`SocketData`) always has `userId` and `sessionId`. Join rooms in `connection`, never in middleware. Room names come
  from `src/realtime/rooms.ts`.
- Event names and payload schemas live in `@app/shared` (`ClientToServerEvents`, `ServerToClientEvents`); check every
  payload the client sends with its schema, as an HTTP body.
- The Redis adapter is connected in `main.ts` (`connectWebSockets()`); e2e tests that need several instances call it
  too (`test/realtime.e2e-spec.ts`, client — `test/socket-client.ts`).
- Delete sessions only through `DrizzleSessionStore`: it tells the gateway (`SessionEndings`), which closes the
  sockets of the session.
- A handler of a client event checks the payload with its `@app/shared` schema, checks access in the database (never
  by the socket's rooms) and returns the ack. Events of one kind (e.g. `message:send`) from one socket are handled
  one at a time (`IO_ADAPTER_OPTIONS` in `redis-io.adapter.ts`); events of different kinds may run in parallel.
- To move sockets in or out of a room after a commit, use `RealtimeRooms` (`src/realtime/realtime-rooms.ts`): it
  moves this instance's sockets directly and the other instances' through the Redis adapter. The adapter publishes
  `socketsJoin`/`socketsLeave` without confirmation and delivery order across publishers is not guaranteed, so a
  clean reconciliation schedules no delayed pass: a late remote leave can leave a DM socket out until reconnect or
  reopening, a late remote join from before a removal can leave an excluded socket in the room until reconnect, and
  a failed re-check after joining fails closed. Never rely on a single room command for a self chat's
  `message:new` (the sender's `user:<id>` room is added to `message:send` broadcasts only for `kind = 'self'` for
  that reason; other kinds use only their conversation room).
- Project rooms `project:<projectId>` (`ProjectRoomsService`, `src/realtime/project-rooms.ts`, KAN-121) carry board
  and task events. A socket joins all its user's project rooms on connection with the same read-join-recheck
  reconciliation as conversations. This join runs independently of chat readiness and the session check, so a slow
  project read does not delay message handlers or session expiry. A failed project read keeps the chat socket
  connected: it leaves the project rooms already joined and retries the join-recheck after a pause (fail closed
  meanwhile; a failed conversation read still closes the socket). `ProjectsService.create()` joins the initial
  members, `ProjectMembersService.add()` joins an added member, and removal/leaving from a project or workspace
  leaves those rooms using the same check-before-and-after join and compensating leave as channel rooms
  (ADR-0020); deleting a project or workspace clears the affected project rooms on every instance. Task and column
  mutations emit after commit through `RealtimeRooms` (Redis adapter, all instances): `task:created`,
  `task:updated`, `task:archived`, `task:restored`, `task:deleted`, `task:moved`, `board:columns_updated`. Payloads
  and registry are in `@app/shared`.

## Commands

Container image: `docker build -f apps/api/Dockerfile -t messenger-api:kan47 .` from the monorepo root.
Shared dev stack, runtime environment and container smoke test — [`deploy/README.md`](../../deploy/README.md).
Keep secrets outside the image and repository. The Dockerfile compiles `@app/shared` only inside the build;
the workspace package remains TypeScript sources.

Run from monorepo root, not from `apps/api`:

| Task                     | Command                                    |
| ------------------------ | ------------------------------------------ |
| Dev server (watch)       | `pnpm dev:api` (port 3001)                 |
| Lint (oxlint)            | `pnpm --filter api lint`                   |
| Unit tests               | `pnpm --filter api test`                   |
| Single test file         | `pnpm --filter api exec vitest run <path>` |
| e2e tests (need DB)      | `pnpm --filter api test:e2e`               |
| Build (also type-checks) | `pnpm --filter api build`                  |
| Format                   | `pnpm --filter api format`                 |
| Write `openapi.json`     | `pnpm --filter api openapi`                |
| New migration            | `pnpm --filter api db:generate`            |
| Apply migrations         | `pnpm --filter api db:migrate`             |
| Check migrations         | `pnpm --filter api db:check`               |

## Done (backend)

In addition to the root criteria:

1. `pnpm --filter api lint && pnpm --filter api test && pnpm --filter api build` are green — attach the output.
   Changed HTTP behaviour — `pnpm --filter api test:e2e` too.
2. New service logic — unit test next to it (`*.spec.ts`); new endpoint — e2e test in `test/`.
   Changed a `*.table.ts` — the generated migration folder is in the change and `pnpm --filter api db:check` is green.
3. Endpoint or its schema added or changed — run `pnpm --filter api openapi && pnpm --filter web generate-api` and
   commit `openapi.json` and the Orval client (`apps/web/src/shared/api/generated/`), otherwise CI fails; the PR says
   what the frontend has to update (see `docs/architecture.md`).

## Code conventions

- **ESM only.** Nest packages and this project are ESM: relative imports end in `.js`, `__dirname` doesn't exist
  (use `import.meta.dirname`).
- **Tests run on Vitest:** mocks are `vi.fn()`, not `jest.fn()`. Unit tests — `src/**/*.spec.ts`, e2e — `test/`.
  A unit spec of a service that queries the database answers its queries with `fakeDatabase()` (`test/fake-database.ts`)
  and checks what the service does with the rows; what the SQL finds and locks is for e2e.
- **One domain — one Nest module** in `src/<domain>/` (module, controller, service, their specs next to them). Keep
  controllers thin: HTTP in the controller, logic in the service.
- **Validation** works with Zod (Standard Schema) without classes: `StandardSchemaValidationPipe` with
  `@Body({ schema })` or `@Param('id', { schema })` (https://docs.nestjs.com/application/validation.md). The pipe is
  bound globally in `src/app.setup.ts` (`src/common/validation.ts`): a 400 answers `ValidationErrorResponse` with
  `errors: [{ path, code, message }]`. A body that is not valid JSON fails before the pipe and gets Nest's plain
  `ErrorResponse`, so describe a 400 with `BadRequestResponseSchema` (both shapes) and other errors with
  `ErrorResponseSchema`, all from `src/common/error.schema.ts`.
- **Text a user types that is stored in the database** (names, titles, texts) — `userTextSchema({ min, max })` from
  `src/common/user-text.schema.ts`, not a bare `z.string()`: it trims and rejects U+0000, which PostgreSQL can't store.
  In general, when the next layer limits a string in its own way (the database, `PasswordHasher` bytes after NFKC in
  `src/auth/auth.schema.ts`), check that limit in the Zod schema and add an e2e test that expects 400, not 500.
- **Ids the client sends** (path parameters, body fields) — `idSchema` from `src/common/id.schema.ts`, not a bare
  `z.uuid()`: it lower-cases the UUID, as PostgreSQL returns it, so `===` with an id from the database works.
- **Error codes.** When the client must tell one error from another, give it an `errorCode`: add the code to
  `ErrorCodeSchema` (`src/common/error.schema.ts`) and throw `new ConflictException('English text', { errorCode: 'x' })`.
  `message` stays English and is for developers; user-facing texts live on the frontend (ADR-0013). HTTP request/response schemas (DTOs)
  live here, in `apps/api`: the frontend gets them via OpenAPI + Orval, so never move them to `@app/shared`. Only
  WebSocket event payload schemas live in `@app/shared` — import them, don't duplicate.
- **Responses** are described for Swagger with the same Zod schemas: `@ApiOkResponse({ standardSchema: XSchema })`, the
  return type is `z.infer<typeof XSchema>` (see `src/health/`). Give every DTO schema `.meta({ id: 'X' })`: without an
  id the schema is inlined into the endpoint and has no name in `components.schemas`, so the frontend gets no named type
  for it.
- Formatting — Prettier with single quotes (`.prettierrc`), lint — oxlint (`.oxlintrc.json`).

## NestJS

This app's version of NestJS is likely newer than what you know. https://docs.nestjs.com/llms.txt indexes its
documentation, with a markdown page per chapter. Read the relevant chapter before using an API you are not sure about.

Nest has first-party packages for these, so check them before adding another library or writing your own
(adding any of them still needs user confirmation — root rules):

- Databases: [`@nestjs/typeorm`](https://docs.nestjs.com/data/typeorm.md), [`@nestjs/drizzle`](https://docs.nestjs.com/data/drizzle.md), [`@nestjs/mongoose`](https://docs.nestjs.com/data/mongodb.md), [`@nestjs/sequelize`](https://docs.nestjs.com/data/sequelize.md).
- OpenAPI: [`@nestjs/swagger`](https://docs.nestjs.com/openapi/introduction.md). WebSockets: [`@nestjs/websockets`](https://docs.nestjs.com/websockets/gateways.md).
- Sign-in: [`@nestjs/authentication`](https://docs.nestjs.com/security/authentication.md). Permissions: [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization.md). Rate limiting: [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting.md).
- Configuration: [`@nestjs/config`](https://docs.nestjs.com/application/configuration.md). Caching: [`@nestjs/cache-manager`](https://docs.nestjs.com/data/caching.md). Health checks: [`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus.md). Events inside the app: [`@nestjs/event-emitter`](https://docs.nestjs.com/application/events.md).
- Files, S3 included: [`@nestjs/storage`](https://docs.nestjs.com/application/file-storage.md). Queues: [`@nestjs/bullmq`](https://docs.nestjs.com/application/queues.md). Scheduled jobs: [`@nestjs/schedule`](https://docs.nestjs.com/application/task-scheduling.md).
- Webhooks (GitHub integration): [`@nestjs/webhooks`](https://docs.nestjs.com/http/webhooks.md). Language models, tools and agents (AI assistant): [`@nestjs/ai`](https://docs.nestjs.com/ai/overview.md).

## Don't (backend)

- Connect production telemetry or deploy tooling (NestJS Observe, Mau, etc.) — not part of the project scope; it
  sends data to external services.
- Return secrets or integration tokens to the client in a response body, or write them (or private message content) to logs.
