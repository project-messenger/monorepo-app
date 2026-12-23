import type { TaskCard } from '@app/shared';
import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq } from 'drizzle-orm';
import { ChannelsService } from '../conversations/channels.service.js';
import type { Database, Transaction } from '../database/database.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import { clearAssigneeForExcludedMember } from '../tasks/assignee-removal.js';
import { users } from '../users/users.table.js';
import { lockMember, lockMembership } from '../workspaces/workspace-locks.js';
import { findProjectAccess } from './project-access.js';
import {
  canAddProjectMember,
  canChangeProjectRole,
  canRemoveProjectMember,
  canSeeProjectMembers,
} from './project-permissions.js';
import type { ProjectMember, ProjectRole } from './projects.schema.js';
import { projectMembers } from './projects.table.js';

// A member as the API returns it: the project membership joined with the user.
const memberColumns = {
  userId: projectMembers.userId,
  name: users.name,
  email: users.email,
  role: projectMembers.role,
  joinedAt: projectMembers.createdAt,
};

/**
 * Members of a project: list, add, change a role, remove. Who may do what —
 * project-permissions.ts. Every change runs in one transaction that starts
 * with lockMembership() (workspace-locks.ts), like ProjectsService.
 */
@Injectable()
export class ProjectMembersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly channels: ChannelsService,
    private readonly projectRooms: ProjectRoomsService,
  ) {}

  /**
   * Every project member may see the list. 403 for a workspace Owner or
   * Admin who has not joined, 404 for anyone else outside. Oldest first.
   */
  async findAll(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<ProjectMember[]> {
    const { projectRole } = await findProjectAccess(
      this.db,
      userId,
      workspaceId,
      projectId,
    );
    if (!canSeeProjectMembers(projectRole)) {
      throw new ForbiddenException('Join the project to see its members');
    }
    const rows = await this.db
      .select(memberColumns)
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(eq(projectMembers.projectId, projectId))
      .orderBy(asc(projectMembers.createdAt), asc(projectMembers.userId));
    return rows.map(toMember);
  }

  /**
   * A Project Admin adds any workspace member; a workspace Owner or Admin
   * adds themselves (else 403). 404 when the user is not in the workspace,
   * 409 `already_project_member` when they are in the project.
   */
  async add(
    userId: string,
    workspaceId: string,
    projectId: string,
    targetId: string,
    role: ProjectRole,
  ): Promise<ProjectMember> {
    let channelIds: string[] = [];
    const member = await this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      const access = await findProjectAccess(
        tx,
        userId,
        workspaceId,
        projectId,
      );
      // `===` is safe: idSchema lower-cases `targetId`.
      const self = targetId === userId;
      if (
        !canAddProjectMember(access.workspaceRole, access.projectRole, self)
      ) {
        throw new ForbiddenException(
          'Only a Project Admin adds members; a workspace Owner or Admin adds only themselves',
        );
      }
      if (!(await lockMember(tx, workspaceId, targetId))) {
        throw new NotFoundException(
          'The user is not a member of this workspace',
        );
      }
      // The workspace row is locked, so nobody adds them in the meantime.
      const [existing] = await tx
        .select({ role: projectMembers.role })
        .from(projectMembers)
        .where(membership(projectId, targetId));
      if (existing) {
        throw new ConflictException('The user is in the project already', {
          errorCode: 'already_project_member',
        });
      }
      await tx
        .insert(projectMembers)
        .values({ projectId, workspaceId, userId: targetId, role });
      // A new project member enters every open channel at once (KAN-106).
      channelIds = await this.channels.addToPublicChannels(
        tx,
        projectId,
        targetId,
      );
      return this.findMember(tx, projectId, targetId);
    });
    if (channelIds.length > 0) {
      await this.channels.joinChannelRooms(targetId, channelIds);
    }
    await this.projectRooms.joinProjectRooms(projectId, [targetId]);
    return member;
  }

  /**
   * A Project Admin changes anyone's role, their own included; a workspace
   * Owner or Admin in the project changes their own (else 403). 404 when the
   * user is not in the project. The project may be left without a Project
   * Admin: a workspace Owner or Admin restores one (docs/permissions.md).
   */
  async updateRole(
    userId: string,
    workspaceId: string,
    projectId: string,
    targetId: string,
    role: ProjectRole,
  ): Promise<ProjectMember> {
    return this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      const access = await findProjectAccess(
        tx,
        userId,
        workspaceId,
        projectId,
      );
      const self = targetId === userId;
      // Before looking for the target: who may not act learns nothing about
      // the project's members.
      if (
        !canChangeProjectRole(access.workspaceRole, access.projectRole, self)
      ) {
        throw new ForbiddenException(
          'Only a Project Admin changes roles; a workspace Owner or Admin changes only their own',
        );
      }
      const updated = await tx
        .update(projectMembers)
        .set({ role })
        .where(membership(projectId, targetId))
        .returning({ userId: projectMembers.userId });
      if (updated.length === 0) throw projectMemberNotFound();
      return this.findMember(tx, projectId, targetId);
    });
  }

  /**
   * Project Admin only (else 403), any member, themselves included. 404 when
   * the user is not in the project. They stay in the workspace.
   */
  async remove(
    userId: string,
    workspaceId: string,
    projectId: string,
    targetId: string,
  ): Promise<void> {
    let channelIds: string[] = [];
    let updatedTasks: TaskCard[] = [];
    await this.db.transaction(async (tx) => {
      await lockMembership(tx, userId, workspaceId);
      const { projectRole } = await findProjectAccess(
        tx,
        userId,
        workspaceId,
        projectId,
      );
      if (!canRemoveProjectMember(projectRole)) {
        throw new ForbiddenException('Only a Project Admin removes members');
      }
      // Only the membership: the user, their messages and tasks stay
      // (docs/permissions.md, "Исключение пользователя и сохранение
      // истории"). First check the target is in the project, then clear
      // their tasks' assignee with an automatic history entry in the same
      // transaction (KAN-122); the hook does not read project_members.
      const removed = await tx
        .delete(projectMembers)
        .where(membership(projectId, targetId))
        .returning({ userId: projectMembers.userId });
      if (removed.length === 0) throw projectMemberNotFound();
      updatedTasks = await clearAssigneeForExcludedMember(
        tx,
        { workspaceId, projectId },
        targetId,
      );
      // Leaving the project leaves every channel of the project, open and
      // closed (KAN-106).
      channelIds = await this.channels.removeFromProjectChannels(
        tx,
        projectId,
        targetId,
      );
    });
    // Leave the project room before announcing the auto-unassignment, so the
    // removed user no longer receives the project's events (KAN-121).
    const channelLeave =
      channelIds.length > 0
        ? this.channels.leaveChannelRooms(targetId, channelIds)
        : Promise.resolve();
    const projectLeave = this.projectRooms.leaveProjectRooms(targetId, [
      projectId,
    ]);
    await Promise.all([channelLeave, projectLeave]);
    for (const task of updatedTasks) {
      this.projectRooms.emitTaskUpdated(task.projectId, task);
    }
  }

  private async findMember(
    tx: Transaction,
    projectId: string,
    userId: string,
  ): Promise<ProjectMember> {
    const [row] = await tx
      .select(memberColumns)
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(membership(projectId, userId));
    return toMember(row);
  }
}

function membership(projectId: string, userId: string) {
  return and(
    eq(projectMembers.projectId, projectId),
    eq(projectMembers.userId, userId),
  );
}

// The database gives a Date; the contract has an ISO string.
function toMember(row: Omit<ProjectMember, 'joinedAt'> & { joinedAt: Date }) {
  return { ...row, joinedAt: row.joinedAt.toISOString() };
}

function projectMemberNotFound() {
  return new NotFoundException('Project member not found');
}
