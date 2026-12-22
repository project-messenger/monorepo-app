# Database (`src/database/`)

[← Backend rules](../AGENTS.md)

Drizzle v1 RC (`1.0.0-rc.6`, pinned), `pg` driver, `@nestjs/drizzle`; conventions — [ADR-0012](../../../docs/adr/0012-orm-drizzle.md).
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
- Races ([ADR-0020](../../../docs/adr/0020-check-then-act-races.md)): a few-ms window between a permission check and
  the read or write after it is accepted — don't add locks or merge queries for it. Data invariants (no duplicates,
  `seq` order, an Owner per workspace, counters, limits) are always kept by the database: unique index, `CHECK`,
  `FOR UPDATE`, a single `UPDATE`. A race that leaves a wrong state for good (a socket stays in a room) is always
  closed, e.g. by checking again after the action.
- The connection check stays in `main.ts`: `openapi` (CI) builds `AppModule` without a DB. e2e tests need one
  (`pnpm infra:up`, `db:migrate`); CI applies the migrations before them.

Workflow for people — [README.md](../README.md#база-данных).
