import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import { lockMembership, workspaceNotFound } from './workspace-locks.js';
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
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly projectRooms: ProjectRoomsService,
  ) {}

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
      const { role } = await lockMembership(tx, userId, id);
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
    let projectIds: string[] = [];
    await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const { role } = await lockMembership(tx, userId, id);
        if (!canDeleteWorkspace(role)) {
          throw new ForbiddenException(
            'Only the Owner may delete the workspace',
          );
        }
        // Read before the cascade: the rooms of every deleted project
        // (KAN-121).
        projectIds = await this.projectRooms.workspaceProjectIds(tx, id);
        await tx.delete(workspaces).where(eq(workspaces.id, id));
      }),
    );
    this.projectRooms.clearProjectRooms(projectIds);
  }
}
