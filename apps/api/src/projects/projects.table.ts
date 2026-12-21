import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import {
  workspaceMembers,
  workspaces,
} from '../workspaces/workspaces.table.js';
import { ProjectRoleSchema } from './projects.schema.js';

/**
 * A role inside one project, docs/permissions.md, section 2. The values come
 * from the API contract, like `workspace_role`.
 */
export const projectRole = pgEnum('project_role', ProjectRoleSchema.enum);

/** Projects of a workspace (KAN-93, ProjectsService). */
export const projects = pgTable(
  'projects',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull(),
    // 2–10 characters, A–Z and 0–9, begins with a letter, upper case; unique
    // in the workspace (KAN-122). The schema normalizes the input before it
    // reaches the database.
    key: text('key').notNull(),
    // Not unique, like a workspace name.
    name: text('name').notNull(),
    // `''` when there is none: the contract has no `null` here.
    description: text('description').notNull().default(''),
    // The number of the next task (KAN-122). Not in the API: tasks take a
    // number atomically through an UPDATE of this row.
    nextTaskNumber: integer('next_task_number').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Deleting a workspace deletes its projects.
    foreignKey({
      name: 'projects_workspace_id_fk',
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    // "Projects of a workspace", the list.
    index('projects_workspace_id_idx').on(t.workspaceId),
    // `id` alone is unique already; PostgreSQL needs this pair to be unique
    // for the foreign key of project_members to point at it.
    unique('projects_id_workspace_id_unique').on(t.id, t.workspaceId),
    // A project key is unique in its workspace, case-insensitively: the API
    // stores it upper case, so the plain unique constraint is enough.
    unique('projects_workspace_id_key_unique').on(t.workspaceId, t.key),
    check('projects_key_format', sql`${t.key} ~ '^[A-Z][A-Z0-9]{1,9}$'`),
  ],
);

/**
 * Who is in a project and with which role, one row per member. Changed by
 * ProjectsService (the creator and `members` on create) and
 * ProjectMembersService.
 *
 * `workspace_id` repeats the project's workspace so that the database itself
 * keeps the rule "a project member is a member of its workspace"
 * (docs/permissions.md): the row points at the user's workspace membership.
 * When that membership goes (removal from the workspace, leaving it), the
 * user leaves every project of the workspace in the same statement (CASCADE),
 * so MembersService needs no code for it and no bug can leave such a row.
 */
export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id').notNull(),
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: projectRole('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // A user is in a project at most once.
    primaryKey({
      name: 'project_members_pk',
      columns: [t.projectId, t.userId],
    }),
    // Deleting a project deletes its members. With the pair, `workspace_id`
    // can't differ from the project's own workspace.
    foreignKey({
      name: 'project_members_project_fk',
      columns: [t.projectId, t.workspaceId],
      foreignColumns: [projects.id, projects.workspaceId],
    }).onDelete('cascade'),
    // See the comment above the table. It also reaches the user: no own
    // foreign key to `users` is needed.
    foreignKey({
      name: 'project_members_workspace_member_fk',
      columns: [t.workspaceId, t.userId],
      foreignColumns: [workspaceMembers.workspaceId, workspaceMembers.userId],
    }).onDelete('cascade'),
    // The cascade from workspace_members and "my projects in a workspace"
    // look rows up by the pair.
    index('project_members_workspace_user_idx').on(t.workspaceId, t.userId),
  ],
);
