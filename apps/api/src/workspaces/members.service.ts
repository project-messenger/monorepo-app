import type { TaskCard } from '@app/shared';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq } from 'drizzle-orm';
import type { ValidationErrorResponse } from '../common/error.schema.js';
import { ChannelsService } from '../conversations/channels.service.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { GroupsService } from '../conversations/groups.service.js';
import type { Database, Transaction } from '../database/database.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import { clearAssigneeForExcludedMember } from '../tasks/assignee-removal.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import { users } from '../users/users.table.js';
import type {
  AssignableWorkspaceRole,
  WorkspaceMember,
} from './members.schema.js';
import {
  lockMember,
  lockMembership,
  workspaceNotFound,
} from './workspace-locks.js';
import {
  canChangeMemberRole,
  canLeaveWorkspace,
  canRemoveMember,
  canTransferOwnership,
} from './workspace-permissions.js';
import type { Workspace } from './workspaces.schema.js';
import { workspaceMembers } from './workspaces.table.js';

// A member as the API returns it: the membership joined with the user.
const memberColumns = {
  userId: workspaceMembers.userId,
  name: users.name,
  email: users.email,
  role: workspaceMembers.role,
  joinedAt: workspaceMembers.createdAt,
};

/**
 * Members of a workspace: list, change a role, remove, leave, transfer
 * ownership. Who may do what — workspace-permissions.ts. Every change runs in
 * one transaction that starts with lockMembership() (workspace-locks.ts), so
 * the roles it checks can't change before it writes.
 */
@Injectable()
export class MembersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly conversations: ConversationsService,
    private readonly channels: ChannelsService,
    private readonly groups: GroupsService,
    private readonly projectRooms: ProjectRoomsService,
  ) {}

  /** Every member may see the list (404 for a non-member). Oldest first. */
  async findAll(
    userId: string,
    workspaceId: string,
  ): Promise<WorkspaceMember[]> {
    // Read only, no locks: a list that is a moment old is fine.
    const rows = await this.db
      .select(memberColumns)
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspaceId))
      .orderBy(asc(workspaceMembers.createdAt), asc(workspaceMembers.userId));
    // One query for both: the caller sees the list only if they are in it.
    if (!rows.some((row) => row.userId === userId)) throw workspaceNotFound();
    return rows.map(toMember);
  }

  /** Owner only, not of the Owner (403); 404 when the target is not a member. */
  async updateRole(
    userId: string,
    workspaceId: string,
    targetId: string,
    role: AssignableWorkspaceRole,
  ): Promise<WorkspaceMember> {
    return this.db.transaction(async (tx) => {
      const actor = await lockMembership(tx, userId, workspaceId);
      const target = await lockMember(tx, workspaceId, targetId);
      if (!target) throw memberNotFound();
      if (!canChangeMemberRole(actor.role, target.role)) {
        throw new ForbiddenException(
          'Only the Owner changes roles, and not the Owner’s own',
        );
      }
      await tx
        .update(workspaceMembers)
        .set({ role })
        .where(membership(workspaceId, targetId));
      return this.findMember(tx, workspaceId, targetId);
    });
  }

  /** Owner removes Admins and Members, Admin only Members (else 403). */
  async remove(
    userId: string,
    workspaceId: string,
    targetId: string,
  ): Promise<void> {
    let channelIds: string[] = [];
    let groupIds: string[] = [];
    let personalRooms: string[] = [];
    let projectIds: string[] = [];
    let updatedTasks: TaskCard[] = [];
    await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        channelIds = [];
        groupIds = [];
        personalRooms = [];
        projectIds = [];
        updatedTasks = [];
        const actor = await lockMembership(tx, userId, workspaceId);
        const target = await lockMember(tx, workspaceId, targetId);
        if (!target) throw memberNotFound();
        if (!canRemoveMember(actor.role, target.role)) {
          throw new ForbiddenException('Not allowed to remove this member');
        }
        // Project membership cascades with workspace_members below, without
        // calling ProjectMembersService: tasks lose the assignee here, before
        // the membership row, with an automatic history entry (KAN-122).
        updatedTasks = await clearAssigneeForExcludedMember(
          tx,
          { workspaceId },
          targetId,
        );
        projectIds = await this.projectRooms.workspaceMemberProjectIds(
          tx,
          workspaceId,
          targetId,
        );
        // Before the membership row: project_members still has the user's
        // projects, which the hook needs to find open channels without a
        // conversation_members row (KAN-106). Project membership cascades, but a
        // closed channel is not a project membership: leave every channel of
        // the workspace explicitly too.
        channelIds = await this.channels.removeFromWorkspaceChannels(
          tx,
          workspaceId,
          targetId,
        );
        // Groups need the same cleanup: a removed workspace member cannot stay
        // in its groups; ownership passes on and empty groups are deleted.
        groupIds = await this.groups.removeFromWorkspaceGroups(
          tx,
          workspaceId,
          targetId,
        );
        // Before the membership row: the rooms are passed to the hook after
        // the commit, so its immediate leave does not depend on a later read
        // of the user's conversations (KAN-108).
        personalRooms = await this.conversations.workspaceRoomNames(
          tx,
          workspaceId,
          targetId,
        );
        // Only the membership: the user, their messages and tasks stay
        // (docs/permissions.md, "Исключение пользователя и сохранение
        // истории"). Messages keep their author (ADR-0019); tasks already
        // lost the assignee in the hook above (KAN-122).
        await tx
          .delete(workspaceMembers)
          .where(membership(workspaceId, targetId));
      }),
    );
    // After the commit: their open sockets stop getting the messages of the
    // workspace's conversations (ADR-0019). Channel and group revocation starts
    // alongside the personal rooms and does not wait for their reconciliation.
    const roomIds = [...channelIds, ...groupIds];
    const channelLeave =
      roomIds.length > 0
        ? this.channels.leaveChannelRooms(targetId, roomIds)
        : Promise.resolve();
    const personalLeave = this.conversations.leaveWorkspaceRooms(
      targetId,
      workspaceId,
      personalRooms,
    );
    await Promise.all([
      channelLeave,
      personalLeave,
      this.projectRooms.leaveProjectRooms(targetId, projectIds),
    ]);
    for (const task of updatedTasks) {
      this.projectRooms.emitTaskUpdated(task.projectId, task);
    }
  }

  /** Any member except the Owner (409 `owner_cannot_leave`). */
  async leave(userId: string, workspaceId: string): Promise<void> {
    let channelIds: string[] = [];
    let groupIds: string[] = [];
    let personalRooms: string[] = [];
    let projectIds: string[] = [];
    let updatedTasks: TaskCard[] = [];
    await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        channelIds = [];
        groupIds = [];
        personalRooms = [];
        projectIds = [];
        updatedTasks = [];
        const { role } = await lockMembership(tx, userId, workspaceId);
        if (!canLeaveWorkspace(role)) {
          throw new ConflictException(
            'The Owner must transfer ownership or delete the workspace first',
            { errorCode: 'owner_cannot_leave' },
          );
        }
        // Project membership cascades with the workspace membership below:
        // clear the user from every task of the workspace first (KAN-122).
        updatedTasks = await clearAssigneeForExcludedMember(
          tx,
          { workspaceId },
          userId,
        );
        projectIds = await this.projectRooms.workspaceMemberProjectIds(
          tx,
          workspaceId,
          userId,
        );
        // Before the membership row: see remove(). Project membership cascades;
        // channel membership rows need this hook.
        channelIds = await this.channels.removeFromWorkspaceChannels(
          tx,
          workspaceId,
          userId,
        );
        groupIds = await this.groups.removeFromWorkspaceGroups(
          tx,
          workspaceId,
          userId,
        );
        personalRooms = await this.conversations.workspaceRoomNames(
          tx,
          workspaceId,
          userId,
        );
        await tx
          .delete(workspaceMembers)
          .where(membership(workspaceId, userId));
      }),
    );
    const roomIds = [...channelIds, ...groupIds];
    const channelLeave =
      roomIds.length > 0
        ? this.channels.leaveChannelRooms(userId, roomIds)
        : Promise.resolve();
    const personalLeave = this.conversations.leaveWorkspaceRooms(
      userId,
      workspaceId,
      personalRooms,
    );
    await Promise.all([
      channelLeave,
      personalLeave,
      this.projectRooms.leaveProjectRooms(userId, projectIds),
    ]);
    for (const task of updatedTasks) {
      this.projectRooms.emitTaskUpdated(task.projectId, task);
    }
  }

  /**
   * The Owner makes `newOwnerId` the Owner and becomes a Member. 400 for
   * themselves, 403 for a non-Owner, 404 when `newOwnerId` is not a member.
   * Returns the workspace with the caller's new role.
   */
  async transferOwnership(
    userId: string,
    workspaceId: string,
    newOwnerId: string,
  ): Promise<Workspace> {
    // `===` is safe: idSchema lower-cases `newOwnerId`, as PostgreSQL returns
    // `userId` (src/common/id.schema.ts).
    if (newOwnerId === userId) throw transferToSelf();
    return this.db.transaction(async (tx) => {
      const { workspace, role } = await lockMembership(tx, userId, workspaceId);
      if (!canTransferOwnership(role)) {
        throw new ForbiddenException('Only the Owner transfers ownership');
      }
      const target = await lockMember(tx, workspaceId, newOwnerId);
      if (!target) throw memberNotFound();
      // The old Owner first: the unique index `workspace_members_one_owner`
      // allows one Owner at any moment, also inside a transaction, so the
      // other order fails with a unique violation.
      await tx
        .update(workspaceMembers)
        .set({ role: 'member' })
        .where(membership(workspaceId, userId));
      await tx
        .update(workspaceMembers)
        .set({ role: 'owner' })
        .where(membership(workspaceId, newOwnerId));
      return { ...workspace, role: 'member' };
    });
  }

  private async findMember(
    tx: Transaction,
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMember> {
    const [row] = await tx
      .select(memberColumns)
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(membership(workspaceId, userId));
    return toMember(row);
  }
}

function membership(workspaceId: string, userId: string) {
  return and(
    eq(workspaceMembers.workspaceId, workspaceId),
    eq(workspaceMembers.userId, userId),
  );
}

// The database gives a Date; the contract has an ISO string (`z.iso.datetime()`).
function toMember(row: Omit<WorkspaceMember, 'joinedAt'> & { joinedAt: Date }) {
  return { ...row, joinedAt: row.joinedAt.toISOString() };
}

function memberNotFound() {
  return new NotFoundException('Member not found');
}

// Same shape as a 400 of the validation pipe (src/common/validation.ts), so the
// client shows it next to the field like any other invalid value.
function transferToSelf() {
  const body: ValidationErrorResponse = {
    statusCode: 400,
    message: 'Validation failed',
    error: 'Bad Request',
    errorCode: 'validation_failed',
    errors: [
      {
        path: 'userId',
        code: 'custom',
        message: 'Must be another member, not the current user',
      },
    ],
  };
  return new BadRequestException(body);
}
