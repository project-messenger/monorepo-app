import { sql } from 'drizzle-orm';
import {
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from '../users/users.table.js';
import { WorkspaceRoleSchema } from './workspaces.schema.js';

/**
 * A role in a workspace, docs/permissions.md. The values come from the API
 * contract, so the database and the API can't drift apart: a new role in the
 * schema shows up in the next `db:generate` as a migration.
 */
export const workspaceRole = pgEnum('workspace_role', WorkspaceRoleSchema.enum);

export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey().defaultRandom(),
  // Not unique: two teams may both call their workspace "Dev".
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * Who is in a workspace and with which role, one row per member. KAN-79 adds
 * the rest of the member logic (invites, role changes, ownership transfer).
 */
export const workspaceMembers = pgTable(
  'workspace_members',
  {
    workspaceId: uuid('workspace_id').notNull(),
    userId: uuid('user_id').notNull(),
    role: workspaceRole('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // A user is in a workspace at most once; the pair is the row's identity.
    primaryKey({
      name: 'workspace_members_pk',
      columns: [t.workspaceId, t.userId],
    }),
    // Deleting a workspace deletes its members (KAN-73: "with its members").
    foreignKey({
      name: 'workspace_members_workspace_id_fk',
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    // Only membership rows go with a deleted user, like their sessions: their
    // messages and tasks will have foreign keys with their own rules. Users
    // can't be deleted yet; how an account is deleted, and what happens to an
    // Owner's workspaces, is still to be decided.
    foreignKey({
      name: 'workspace_members_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    // The primary key starts with workspace_id, so it serves "members of a
    // workspace". "Workspaces of a user" (GET /workspaces) needs its own index.
    index('workspace_members_user_id_idx').on(t.userId),
    // Exactly one Owner per workspace is a rule of docs/permissions.md. The
    // database enforces "at most one" itself, so no bug or race in the code
    // (e.g. two ownership transfers at once in KAN-79) can create a second.
    uniqueIndex('workspace_members_one_owner')
      .on(t.workspaceId)
      .where(sql`${t.role} = 'owner'`),
  ],
);
