# AGENTS.md

> Rules for `@app/shared`. They **add to** the root [`AGENTS.md`](../../AGENTS.md) — read it first.

## What lives here

What both apps need but OpenAPI doesn't describe: WebSocket event names and their payload Zod schemas, plus shared
constants. Everything is exported from `src/index.ts`; both apps import `@app/shared` as TypeScript sources
(`workspace:^`, no build step — `apps/web` transpiles it via `transpilePackages`).

**No HTTP request/response schemas here.** The HTTP contract is owned by the backend (Zod DTOs in `apps/api` →
`openapi.json` → Orval client in `apps/web`) — see
[`docs/architecture.md`](../../docs/architecture.md#контракт-фронтенд--бэкенд).

## Rules

- **Any change is a change for both apps.** Update `apps/web` and `apps/api` in the same PR, and say in the PR
  whether the change is backward incompatible.
- **Only framework-free code:** `zod` and plain TypeScript. No React, Next, Nest, Node-only or browser-only APIs —
  the package runs in the browser and on the server.
- Naming: schema `XxxSchema`, type `type Xxx = z.infer<typeof XxxSchema>`.
- Socket events are keys of `ClientToServerEvents` and `ServerToClientEvents` in `src/socket-events.ts`, format
  `<entity>:<action>` (`message:send`). Both apps pass these interfaces to socket.io as generics, so an unknown event
  or a wrong payload type is a type error on both sides ([ADR-0018](../../docs/adr/0018-websocket-gateway.md)).
- New schemas go in `src/schemas/<entity>.ts` and are re-exported from `src/index.ts`.
- Socket events have a generated reference for the frontend — `docs/websocket.md`. Event descriptions, field notes and
  error notes live in `src/socket-docs.ts`, tied to `ClientToServerEvents` / `ServerToClientEvents` with `satisfies`.
  When you add or change an event or its schema, update the registry and run `pnpm --filter @app/shared docs:generate`;
  don't edit `docs/websocket.md` by hand. `pnpm --filter @app/shared docs:check` (also part of `test`) fails when the
  file is stale.
- Relative imports end in `.ts` (`./schemas/user.ts`): the built backend loads these sources with Node.js type
  stripping, which doesn't map `.js` to `.ts`. So only erasable TypeScript (`erasableSyntaxOnly`): no `enum`,
  no `namespace`, no constructor parameter properties — see [`docs/architecture.md`](../../docs/architecture.md).
- Zod 4 API (`z.email()`, `z.uuid()`), not Zod 3 (`z.string().email()`).

## Done (shared)

`pnpm typecheck && pnpm build`, then the checks of both consumers: `pnpm --filter web verify` and
`pnpm --filter api test`. Attach the output.
