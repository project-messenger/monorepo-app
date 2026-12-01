import { sql } from 'drizzle-orm';
import {
  check,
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
import { InvitationEmailStatusSchema } from './invitations.schema.js';
import type { AssignableWorkspaceRole } from './members.schema.js';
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
 * Who is in a workspace and with which role, one row per member. Changed by
 * WorkspacesService (the Owner on create) and MembersService (KAN-79).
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
    // Like sessions. A user row is never deleted: deleting an account is a soft
    // delete that removes the memberships itself (ADR-0016, KAN-90), so this
    // cascade does not fire in practice.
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

/** What happened to the email with the link, ADR-0015. Values from the contract. */
export const invitationEmailStatus = pgEnum(
  'invitation_email_status',
  InvitationEmailStatusSchema.enum,
);

/**
 * Pending invitations only (KAN-79, InvitationsService). Accepting, declining
 * or cancelling deletes the row: the contract shows no history, and the email
 * can be invited again at once (docs/permissions.md).
 */
export const workspaceInvitations = pgTable(
  'workspace_invitations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id').notNull(),
    // Normalized like users.email (the request schema does it), so it is
    // compared with an account's email as is.
    email: text('email').notNull(),
    // `$type` only narrows the TypeScript type; the CHECK below is the rule.
    role: workspaceRole('role').$type<AssignableWorkspaceRole>().notNull(),
    // SHA-256 of the token from the link, never the token: someone who reads
    // the database can't use the links. Re-sending replaces it.
    tokenHash: text('token_hash').notNull(),
    emailStatus: invitationEmailStatus('email_status')
      .notNull()
      .default('sending'),
    // The last attempt to send the email: re-sending waits 60 s after it.
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Deleting a workspace deletes its invitations (docs/permissions.md).
    foreignKey({
      name: 'workspace_invitations_workspace_id_fk',
      columns: [t.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete('cascade'),
    // One pending invitation per email in a workspace: a second one is 409
    // `invitation_pending`, decided by the database even for two requests at
    // once. It also serves "invitations of a workspace".
    uniqueIndex('workspace_invitations_workspace_email_unique').on(
      t.workspaceId,
      t.email,
    ),
    // "My invitations" (GET /invitations) looks them up by email.
    index('workspace_invitations_email_idx').on(t.email),
    // The link finds its invitation by the hash.
    uniqueIndex('workspace_invitations_token_hash_unique').on(t.tokenHash),
    // The Owner changes only by transfer, never by an invitation.
    check('workspace_invitations_role_not_owner', sql`${t.role} <> 'owner'`),
  ],
);
