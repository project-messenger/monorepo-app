# AGENTS.md

> Backend rules. They **add to** the root [`AGENTS.md`](../../AGENTS.md) (commands, "done", "don't", git, decisions,
> learning) — read it first. Don't repeat root rules here.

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

## Done (backend)

In addition to the root criteria:

1. `pnpm --filter api lint && pnpm --filter api test && pnpm --filter api build` are green — attach the output.
   Changed HTTP behaviour — `pnpm --filter api test:e2e` too.
2. New service logic — unit test next to it (`*.spec.ts`); new endpoint — e2e test in `test/`.
   Changed a `*.table.ts` — the generated migration folder is in the change and `pnpm --filter api db:check` is green.
3. Endpoint or its schema added or changed — run `pnpm --filter api openapi && pnpm --filter web generate-api` and
   commit `openapi.json` and the Orval client (`apps/web/src/shared/api/generated/`), otherwise CI fails; the PR says
   what the frontend has to update (see `docs/architecture.md`).

## Don't (backend)

- Connect production telemetry or deploy tooling (NestJS Observe, Mau, etc.) — not part of the project scope; it
  sends data to external services.
- Return secrets or integration tokens to the client in a response body, or write them (or private message content) to logs.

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
[Authentication](#authentication).

Read the relevant backend behavior before changing one of these areas:

- [Workspaces and invitations](./docs/domain-behavior.md#workspaces-and-invitations)
- [Projects](./docs/domain-behavior.md#projects) and [tasks and board](./docs/domain-behavior.md#tasks-and-board)
- [Conversations and channels](./docs/domain-behavior.md#conversations-and-channels),
  [groups](./docs/domain-behavior.md#groups), [self chats](./docs/domain-behavior.md#self-chats) and
  [threads](./docs/domain-behavior.md#threads)
- [Rate limiting](./docs/domain-behavior.md#rate-limiting)
- [GitHub integration](./docs/github.md)

## Monitoring

HTTP and incoming RealtimeGateway events are measured automatically (ADR-0032). Keep route templates,
registered event names and bounded outcomes as labels. Never use raw URLs, payloads or IDs as labels.
Use Nest Logger with a class context. Keep diagnostics static and safe even with a test logger.
See [API diagnostics](./README.md#диагностика-api) for events without acknowledgements.

## Database

Drizzle v1 RC (`1.0.0-rc.6`, pinned), `pg` driver, `@nestjs/drizzle`; conventions — [ADR-0012](../../docs/adr/0012-orm-drizzle.md).
The RC is newer than most training data: check the v1 docs (orm.drizzle.team) and package types, not 0.x examples.

- Inject: `@InjectDrizzle() private readonly db: Database` (`src/database/database.ts`).
- Tables: `src/<domain>/<domain>.table.ts`, explicit snake_case names; re-export each file from
  `src/database/schema.ts`, otherwise drizzle-kit doesn't see it.
- Migrations: `db:generate` → read `migration.sql` → `db:migrate`; commit the whole folder, never edit it, never
  `drizzle-kit push`. Exception: a hand-written data backfill or trigger that `drizzle-kit` cannot generate, with a
  comment in `migration.sql` explaining why; `db:check` still passes. After merging main — `db:check`.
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

## Authentication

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

## Rate limiting

Read the [rate-limiting reference](./docs/domain-behavior.md#rate-limiting) before changing an auth route, a policy
or Redis storage. Public auth limits use `@RateLimit('policy')` and describe 429 with
`@ApiTooManyRequestsResponse({ standardSchema: ErrorResponseSchema, description: RATE_LIMITED })`.
Keep the existing service cooldowns. On Redis failure the guard fails open without rate-limit headers.
Keep tracked IPs, email addresses and counter keys out of logs. Tests use a unique Redis namespace and never
`FLUSHDB`.

## WebSocket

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
