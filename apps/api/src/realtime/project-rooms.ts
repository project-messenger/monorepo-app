import type {
  BoardColumn,
  TaskCard,
  TaskDeletedPayload,
  TaskMoveResult,
} from '@app/shared';
import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray } from 'drizzle-orm';
import { describeDatabaseError } from '../database/database-error.js';
import type { Database, Transaction } from '../database/database.js';
import { projectMembers, projects } from '../projects/projects.table.js';
import { RealtimeRooms } from './realtime-rooms.js';
import { projectRoom } from './rooms.js';

/** Pause before retrying project room reconciliation after a failed re-check. */
export const PROJECT_ROOM_RECONCILE_RETRY_MS = 5_000;

/**
 * Project rooms `project:<projectId>` (KAN-121): membership checks and socket
 * reconciliation follow the channel-room rules of ADR-0020, and board/task
 * events broadcast here after committed HTTP mutations.
 */
@Injectable()
export class ProjectRoomsService implements OnModuleDestroy {
  private readonly logger = new Logger(ProjectRoomsService.name);
  private readonly pendingReconciles = new Map<string, Set<string>>();
  private reconcileTimer?: NodeJS.Timeout;
  private destroyed = false;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly rooms: RealtimeRooms,
  ) {}

  onModuleDestroy(): void {
    this.destroyed = true;
    if (this.reconcileTimer) clearTimeout(this.reconcileTimer);
    this.reconcileTimer = undefined;
    this.pendingReconciles.clear();
  }

  /** Project ids the user is a member of. */
  async accessibleIds(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ projectId: projectMembers.projectId })
      .from(projectMembers)
      .where(eq(projectMembers.userId, userId));
    return rows.map((row) => row.projectId);
  }

  /**
   * Puts the sockets of these users into the project room only after a fresh
   * membership check, then checks again and takes out anyone removed in the
   * meantime (ADR-0020). The compensating leave uses `leaveProjectRooms()`,
   * which re-checks access before restoring a room. Never rejects: the commit
   * has happened.
   */
  async joinProjectRooms(
    projectId: string,
    userIds: readonly string[],
  ): Promise<void> {
    const ids = [...new Set(userIds)];
    if (ids.length === 0) return;
    const room = projectRoom(projectId);
    let joined: string[] = [];
    try {
      const before = new Set(await this.memberIds(projectId, ids));
      const allowed = ids.filter((userId) => before.has(userId));
      if (allowed.length === 0) return;
      this.rooms.join(allowed, [room]);
      joined = allowed;
      const after = new Set(await this.memberIds(projectId, allowed));
      const removed = allowed.filter((userId) => !after.has(userId));
      for (const userId of removed) this.rooms.leave(userId, [room]);
      for (const userId of removed) {
        await this.leaveProjectRooms(userId, [projectId]);
      }
    } catch (err) {
      for (const userId of joined) this.rooms.leave(userId, [room]);
      this.logger.error(
        `Could not re-check the project room of a member: ${describeDatabaseError(err)}`,
      );
      for (const userId of ids) {
        this.queueRoomReconciliation(userId, [projectId]);
      }
    }
  }

  /**
   * Takes the user's sockets out of these project rooms, then restores the
   * rooms of projects the user is still in (e.g. membership added again
   * meanwhile). Never rejects: the membership change has committed.
   */
  async leaveProjectRooms(
    userId: string,
    projectIds: readonly string[],
  ): Promise<void> {
    const ids = [...new Set(projectIds)];
    if (ids.length === 0) return;
    this.rooms.leave(
      userId,
      ids.map((projectId) => projectRoom(projectId)),
    );
    try {
      const rows = await this.db
        .select({ projectId: projectMembers.projectId })
        .from(projectMembers)
        .where(
          and(
            eq(projectMembers.userId, userId),
            inArray(projectMembers.projectId, ids),
          ),
        );
      for (const row of rows) {
        await this.joinProjectRooms(row.projectId, [userId]);
      }
    } catch (err) {
      this.logger.error(
        `Could not re-check the project rooms of a removed member: ${describeDatabaseError(err)}`,
      );
      this.queueRoomReconciliation(userId, ids);
    }
  }

  /**
   * Remembers sockets whose project rooms need another check after a failed
   * database read, and retries with a pause: a re-check that failed during a
   * membership change must not leave a user without a project room until
   * they reconnect.
   */
  private queueRoomReconciliation(
    userId: string,
    projectIds: readonly string[],
  ): void {
    if (this.destroyed || projectIds.length === 0) return;
    const pending = this.pendingReconciles.get(userId) ?? new Set<string>();
    for (const projectId of projectIds) pending.add(projectId);
    this.pendingReconciles.set(userId, pending);
    if (this.reconcileTimer) return;
    this.reconcileTimer = setTimeout(() => {
      this.reconcileTimer = undefined;
      void this.reconcileRooms();
    }, PROJECT_ROOM_RECONCILE_RETRY_MS);
    this.reconcileTimer.unref();
  }

  private async reconcileRooms(): Promise<void> {
    const pending = [...this.pendingReconciles.entries()];
    this.pendingReconciles.clear();
    for (const [userId, projectIds] of pending) {
      try {
        const accessible = new Set(await this.accessibleIds(userId));
        const lost = [...projectIds].filter((id) => !accessible.has(id));
        const restored = [...projectIds].filter((id) => accessible.has(id));
        // Both paths re-check access themselves: the read above may be stale
        // by the time a leave or join is applied.
        if (lost.length > 0) {
          await this.leaveProjectRooms(userId, lost);
        }
        for (const projectId of restored) {
          await this.joinProjectRooms(projectId, [userId]);
        }
      } catch (err) {
        this.logger.error(
          `Could not re-check the project rooms of a member: ${describeDatabaseError(err)}`,
        );
        this.queueRoomReconciliation(userId, [...projectIds]);
      }
    }
  }

  /** Project ids the user belongs to in a workspace, read in a transaction. */
  async workspaceMemberProjectIds(
    tx: Database | Transaction,
    workspaceId: string,
    userId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ projectId: projectMembers.projectId })
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.workspaceId, workspaceId),
          eq(projectMembers.userId, userId),
        ),
      );
    return rows.map((row) => row.projectId);
  }

  /** All project ids of a workspace, read before deleting the workspace. */
  async workspaceProjectIds(
    tx: Database | Transaction,
    workspaceId: string,
  ): Promise<string[]> {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId));
    return rows.map((row) => row.id);
  }

  /** Clears a deleted project's room on every instance. */
  clearProjectRoom(projectId: string): void {
    this.rooms.clearRoom(projectRoom(projectId));
  }

  clearProjectRooms(projectIds: readonly string[]): void {
    for (const projectId of new Set(projectIds)) {
      this.clearProjectRoom(projectId);
    }
  }

  emitTaskCreated(projectId: string, task: TaskCard): void {
    this.rooms.emitTaskCreated(projectId, task);
  }

  emitTaskUpdated(projectId: string, task: TaskCard): void {
    this.rooms.emitTaskUpdated(projectId, task);
  }

  emitTaskArchived(projectId: string, task: TaskCard): void {
    this.rooms.emitTaskArchived(projectId, task);
  }

  emitTaskRestored(projectId: string, task: TaskCard): void {
    this.rooms.emitTaskRestored(projectId, task);
  }

  emitTaskDeleted(projectId: string, payload: TaskDeletedPayload): void {
    this.rooms.emitTaskDeleted(projectId, payload);
  }

  emitTaskMoved(projectId: string, payload: TaskMoveResult): void {
    this.rooms.emitTaskMoved(projectId, payload);
  }

  emitBoardColumnsUpdated(
    projectId: string,
    columns: readonly BoardColumn[],
  ): void {
    this.rooms.emitBoardColumnsUpdated(projectId, columns);
  }

  emitGithubPullRequestsUpdated(
    projectId: string,
    taskIds: readonly string[],
  ): void {
    this.rooms.emitGithubPullRequestsUpdated(projectId, taskIds);
  }

  private async memberIds(
    projectId: string,
    userIds: readonly string[],
  ): Promise<string[]> {
    const rows = await this.db
      .select({ userId: projectMembers.userId })
      .from(projectMembers)
      .where(
        and(
          eq(projectMembers.projectId, projectId),
          inArray(projectMembers.userId, [...userIds]),
        ),
      );
    return rows.map((row) => row.userId);
  }
}
