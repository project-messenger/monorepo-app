# AGENTS.md

> Backend rules. They **add to** the root [`AGENTS.md`](../../AGENTS.md) (commands, "done", "don't", git, decisions,
> learning) — read it first. Don't repeat root rules here.

## Current state

The app is a NestJS 12 app with `GET /api/health`, dependency readiness at `GET /api/ready`, and sign-in
(`src/auth/`, `src/users/`). `src/health/` stays the reference for a new module. Configuration is set up:
`@nestjs/config` reads only the root `.env` and validates it with the Zod schema in `src/config/env.schema.ts` — read
values via `ConfigService<Env, true>`, never `process.env`; a new variable goes into the schema and root `.env.example`.
Loading, precedence and dev startup details are in [README.md](./README.md#переменные-окружения).

App-wide settings (global prefix `/api`, CORS and CSRF protection from `CORS_ORIGIN`, Swagger, shutdown hooks) live in
`src/app.setup.ts`, which both `main.ts` and e2e tests call — put new global settings there, not in `main.ts`. Swagger UI
is at `/api/docs`, the OpenAPI JSON at `/api/docs-json`; `pnpm --filter api openapi` writes the same document to the
committed `apps/api/openapi.json` without starting the server (`src/generate-openapi.ts`). HTTP contract: DTOs are Zod
schemas in `apps/api`, never Drizzle tables; `@nestjs/swagger` builds the OpenAPI document from them for the Orval
client — see [ADR-0009](../../docs/adr/0009-api-contract-openapi-orval.md).

Outgoing email: `MailService` (`src/mail/`, nodemailer over SMTP, Mailpit locally and in CI) — import `MailModule` into
the module that sends mail, keep each email's text in its own builder next to it (`invitation-email.ts`) and escape user
values in HTML; what a request does when sending fails — [ADR-0015](../../docs/adr/0015-email-smtp-nodemailer.md). Never
log links with tokens; log a failed send with `describeMailError()` (`src/mail/mail-error.ts`), never the error's message
or stack: nodemailer puts the server's answer there, often with the recipient's address.

## Module guides

Read the guide before changing a module; full rules and invariants stay there.

| Area | Guide |
| --- | --- |
| Workspaces and projects (`src/workspaces/`, `src/projects/`) | [`docs/workspaces-projects.md`](./docs/workspaces-projects.md) |
| Tasks, board and archive (`src/tasks/`) | [`docs/tasks.md`](./docs/tasks.md) |
| Conversations, channels, groups, self chats and threads (`src/conversations/`) | [`docs/conversations.md`](./docs/conversations.md) |
| GitHub integration (`src/github/`, `src/auth/github-*`) | [`docs/github.md`](./docs/github.md) |
| Database and Drizzle (`src/database/`) | [`docs/database.md`](./docs/database.md) |
| Authentication and sessions (`src/auth/`, `src/users/`) | [`docs/auth.md`](./docs/auth.md) |
| Rate limiting (`src/rate-limit/`) | [`docs/rate-limit.md`](./docs/rate-limit.md) |
| WebSocket and project rooms (`src/realtime/`) | [`docs/websocket.md`](./docs/websocket.md) |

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
