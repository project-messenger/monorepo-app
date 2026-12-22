# Tasks and board (`src/tasks/`)

[← Backend rules](../AGENTS.md)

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
