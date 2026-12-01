import { NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';
import { workspaceMembers, workspaces } from './workspaces.table.js';

/**
 * The workspace row, then the user's membership row, both locked until the
 * transaction ends. 404 when there is no such workspace or `userId` is not a
 * member. Every transaction that changes a workspace or its members starts
 * here (WorkspacesService, MembersService).
 *
 * Without the lock, "check the role, then act" is two steps, and the role
 * may change in between: e.g. the Owner transfers ownership while their delete
 * request is between the check and the DELETE, and a former Owner deletes the
 * workspace. `FOR UPDATE` makes such a change wait for this transaction. Two
 * requests at once (a double click on "delete") also wait for each other: the
 * second one finds no row and answers 404.
 *
 * The workspace row is locked first, then the membership: every transaction
 * that changes a workspace must take the locks in this order. Otherwise two
 * requests can deadlock: an Admin's rename holds their membership and waits
 * for the workspace row, while the Owner's delete holds the workspace row
 * and its cascade waits for the Admin's membership. Because all of them queue
 * on the workspace row first, a transaction that then locks two memberships
 * (lockMember) can take them in any order.
 */
export async function lockMembership(
  tx: Transaction,
  userId: string,
  workspaceId: string,
) {
  const [workspace] = await tx
    .select({ id: workspaces.id, name: workspaces.name })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .for('update');
  if (!workspace) throw workspaceNotFound();
  const membership = await lockMember(tx, workspaceId, userId);
  if (!membership) throw workspaceNotFound();
  return { workspace, role: membership.role };
}

/**
 * Another member's row, locked. Call it only after lockMembership() in the
 * same transaction (see the lock order there). `undefined` when `userId` is
 * not a member: the caller picks the error.
 */
export async function lockMember(
  tx: Transaction,
  workspaceId: string,
  userId: string,
) {
  const [membership] = await tx
    .select({ role: workspaceMembers.role })
    .from(workspaceMembers)
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .for('update');
  return membership;
}

// One answer for "no such workspace" and "not a member", so a stranger can't
// find out which workspaces exist (docs/permissions.md).
export function workspaceNotFound() {
  return new NotFoundException('Workspace not found');
}
