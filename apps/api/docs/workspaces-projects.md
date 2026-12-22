# Workspaces and projects (`src/workspaces/`, `src/projects/`)

[← Backend rules](../AGENTS.md)

Workspaces (`src/workspaces/`): the workspace itself (KAN-75) and its members — list,
role change, removal, leave, ownership transfer (KAN-79) — are implemented. Who may do what is in
`workspace-permissions.ts` (the matrix of [docs/permissions.md](../../../docs/permissions.md)); a stranger gets the same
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
