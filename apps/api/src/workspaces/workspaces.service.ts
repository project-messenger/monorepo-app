import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import {
  canDeleteWorkspace,
  canRenameWorkspace,
} from './workspace-permissions.js';
import type { Workspace } from './workspaces.schema.js';
import { workspaceMembers, workspaces } from './workspaces.table.js';

// What the API returns: the workspace plus the current user's role in it.
const workspaceColumns = {
  id: workspaces.id,
  name: workspaces.name,
  role: workspaceMembers.role,
};

@Injectable()
export class WorkspacesService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Creates a workspace with `userId` as its Owner. */
  async create(userId: string, name: string): Promise<Workspace> {
    // One transaction: a workspace without an Owner must never exist, even
    // for a moment or when the second insert fails.
    return this.db.transaction(async (tx) => {
      const [workspace] = await tx
        .insert(workspaces)
        .values({ name })
        .returning({ id: workspaces.id, name: workspaces.name });
      await tx
        .insert(workspaceMembers)
        .values({ workspaceId: workspace.id, userId, role: 'owner' });
      return { ...workspace, role: 'owner' };
    });
  }

  /** The workspaces `userId` is a member of, oldest first. */
  findMine(userId: string): Promise<Workspace[]> {
    return this.db
      .select(workspaceColumns)
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId))
      .orderBy(asc(workspaces.createdAt), asc(workspaces.id));
  }

  /** 404 when there is no such workspace or `userId` is not a member. */
  async findOne(userId: string, id: string): Promise<Workspace> {
    const [workspace] = await this.db
      .select(workspaceColumns)
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(
        and(
          eq(workspaceMembers.workspaceId, id),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .limit(1);
    if (!workspace) throw workspaceNotFound();
    return workspace;
  }

  /** Owner and Admin only (403 for a Member, 404 for a non-member). */
  async rename(userId: string, id: string, name: string): Promise<Workspace> {
    return this.db.transaction(async (tx) => {
      const { role } = await this.lockMembership(tx, userId, id);
      if (!canRenameWorkspace(role)) {
        throw new ForbiddenException(
          'Only the Owner or an Admin may rename the workspace',
        );
      }
      const [renamed] = await tx
        .update(workspaces)
        .set({ name, updatedAt: new Date() })
        .where(eq(workspaces.id, id))
        .returning({ id: workspaces.id, name: workspaces.name });
      return { ...renamed, role };
    });
  }

  /**
   * Owner only (403 for Admin and Member, 404 for a non-member). Members go
   * with the workspace (ON DELETE CASCADE).
   */
  async remove(userId: string, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const { role } = await this.lockMembership(tx, userId, id);
      if (!canDeleteWorkspace(role)) {
        throw new ForbiddenException('Only the Owner may delete the workspace');
      }
      await tx.delete(workspaces).where(eq(workspaces.id, id));
    });
  }

  /**
   * The user's membership row, locked until the transaction ends.
   *
   * Without the lock, "check the role, then act" is two steps, and the role
   * may change in between: e.g. the Owner transfers ownership (KAN-79) while
   * their delete request is between the check and the DELETE, and a former
   * Owner deletes the workspace. `FOR UPDATE` makes such a change wait for this
   * transaction. Two requests at once (a double click on "delete") also wait
   * for each other: the second one finds no row and answers 404.
   *
   * The workspace row is locked first, then the membership: every transaction
   * that changes a workspace must take the locks in this order. Otherwise two
   * requests can deadlock: an Admin's rename holds their membership and waits
   * for the workspace row, while the Owner's delete holds the workspace row
   * and its cascade waits for the Admin's membership.
   */
  private async lockMembership(tx: Transaction, userId: string, id: string) {
    const [workspace] = await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, id))
      .for('update');
    if (!workspace) throw workspaceNotFound();
    const [membership] = await tx
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, id),
          eq(workspaceMembers.userId, userId),
        ),
      )
      .for('update');
    if (!membership) throw workspaceNotFound();
    return membership;
  }
}

// One answer for "no such workspace" and "not a member", so a stranger can't
// find out which workspaces exist (docs/permissions.md).
function workspaceNotFound() {
  return new NotFoundException('Workspace not found');
}
