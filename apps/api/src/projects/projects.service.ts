import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { ChannelsService } from '../conversations/channels.service.js';
import type { Database } from '../database/database.js';
import { isUniqueViolation } from '../database/constraint-violation.js';
import { withDeadlockRetry } from '../database/deadlock-retry.js';
import { DEFAULT_TASK_STATUSES } from '../tasks/task-statuses.js';
import { taskStatuses, tasks } from '../tasks/tasks.table.js';
import { ProjectRoomsService } from '../realtime/project-rooms.js';
import {
  lockMembership,
  workspaceNotFound,
} from '../workspaces/workspace-locks.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { findProjectAccess } from './project-access.js';
import {
  canCreateProject,
  canDeleteProject,
  canEditProject,
} from './project-permissions.js';
import type {
  CreateProjectRequest,
  Project,
  UpdateProjectRequest,
} from './projects.schema.js';
import { projectMembers, projects } from './projects.table.js';

// What the API returns: the project plus the current user's role in it.
const projectColumns = {
  id: projects.id,
  key: projects.key,
  name: projects.name,
  description: projects.description,
  role: projectMembers.role,
};

/**
 * Projects of a workspace: list, create, open, edit, delete. Who may do what —
 * project-permissions.ts. Every change runs in one transaction that starts with
 * lockMembership() (workspace-locks.ts), then reads the project with
 * findProjectAccess() (project-access.ts, why that is enough is explained
 * there).
 */
@Injectable()
export class ProjectsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly channels: ChannelsService,
    private readonly projectRooms: ProjectRoomsService,
  ) {}

  /**
   * Owner and Admin see every project of the workspace (`role: null` where
   * they are not in it), a Member only their own. Oldest first. 404 for a
   * non-member of the workspace.
   */
  async findAll(userId: string, workspaceId: string): Promise<Project[]> {
    const [membership] = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );
    if (!membership) throw workspaceNotFound();
    const mine = and(
      eq(projectMembers.projectId, projects.id),
      eq(projectMembers.userId, userId),
    );
    // A Member: only the rows with their membership, so an inner join.
    const query = this.db.select(projectColumns).from(projects);
    const joined =
      membership.role === 'member'
        ? query.innerJoin(projectMembers, mine)
        : query.leftJoin(projectMembers, mine);
    return joined
      .where(eq(projects.workspaceId, workspaceId))
      .orderBy(asc(projects.createdAt), asc(projects.id));
  }

  /**
   * Owner and Admin only (403 for a Member, 404 for a non-member). The creator
   * becomes Project Admin, `members` join with their roles: all in one
   * transaction, so a failed request creates nothing.
   */
  async create(
    userId: string,
    workspaceId: string,
    body: CreateProjectRequest,
  ): Promise<Project> {
    const members = body.members ?? [];
    const memberIds = [userId, ...members.map((member) => member.userId)];
    let created: {
      project: {
        id: string;
        key: string;
        name: string;
        description: string;
      };
      channelId: string;
    };
    try {
      created = await this.db.transaction(async (tx) => {
        // First: a stranger to the workspace gets 404 whatever the body is.
        const { role } = await lockMembership(tx, userId, workspaceId);
        if (!canCreateProject(role)) {
          throw new ForbiddenException(
            'Only the Owner or an Admin may create projects',
          );
        }
        // `===` is safe: idSchema lower-cases the ids (src/common/id.schema.ts).
        if (members.some((member) => member.userId === userId)) {
          // A frontend error, not a user's one: the form never offers the
          // creator.
          throw new BadRequestException(
            'The creator is the Project Admin already: do not list them in members',
          );
        }
        if (members.length > 0) {
          // The workspace row is locked: nobody can leave in the meantime. The
          // foreign key to workspace_members would refuse a stranger too, but
          // with a 500; this gives the contract's 404.
          const found = await tx
            .select({ userId: workspaceMembers.userId })
            .from(workspaceMembers)
            .where(
              and(
                eq(workspaceMembers.workspaceId, workspaceId),
                inArray(
                  workspaceMembers.userId,
                  members.map((member) => member.userId),
                ),
              ),
            );
          if (found.length !== members.length) {
            throw new NotFoundException(
              'A user from members is not a member of this workspace',
            );
          }
        }
        const [project] = await tx
          .insert(projects)
          .values({
            workspaceId,
            key: body.key,
            name: body.name,
            description: body.description ?? '',
          })
          .returning({
            id: projects.id,
            key: projects.key,
            name: projects.name,
            description: projects.description,
          });
        // Every project starts with the four base task statuses (KAN-122).
        await tx.insert(taskStatuses).values(
          DEFAULT_TASK_STATUSES.map((status) => ({
            projectId: project.id,
            name: status.name,
            position: status.position,
          })),
        );
        await tx.insert(projectMembers).values([
          { projectId: project.id, workspaceId, userId, role: 'project_admin' },
          ...members.map((member) => ({
            projectId: project.id,
            workspaceId,
            userId: member.userId,
            role: member.role,
          })),
        ]);
        // Every project starts with the open channel "Обсуждения", all its
        // members in it (KAN-106), in the same transaction.
        const channelId = await this.channels.createDefaultChannel(
          tx,
          project.id,
          workspaceId,
          memberIds,
        );
        return { project, channelId };
      });
    } catch (err) {
      if (isUniqueViolation(err, 'projects_workspace_id_key_unique')) {
        throw new ConflictException('Project key is taken', {
          errorCode: 'project_key_taken',
        });
      }
      throw err;
    }
    const { project, channelId } = created;
    // Their open sockets must see messages in the new default channel without
    // reconnecting (KAN-106).
    await this.channels.joinProjectChannelRooms(
      project.id,
      channelId,
      memberIds,
    );
    // Their open sockets see board and task events at once (KAN-121).
    await this.projectRooms.joinProjectRooms(project.id, memberIds);
    return { ...project, role: 'project_admin' };
  }

  /** A project member, or a workspace Owner or Admin before joining; else 404. */
  async findOne(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<Project> {
    const { project, projectRole } = await findProjectAccess(
      this.db,
      userId,
      workspaceId,
      projectId,
    );
    return { ...project, role: projectRole };
  }

  /** Project Admin only (403 for anyone else who sees the project). */
  async update(
    userId: string,
    workspaceId: string,
    projectId: string,
    body: UpdateProjectRequest,
  ): Promise<Project> {
    try {
      return await withDeadlockRetry(() =>
        this.db.transaction(async (tx) => {
          await lockMembership(tx, userId, workspaceId);
          const { projectRole } = await findProjectAccess(
            tx,
            userId,
            workspaceId,
            projectId,
          );
          if (!canEditProject(projectRole)) {
            throw new ForbiddenException(
              'Only a Project Admin may change the project',
            );
          }
          // Lock the project row after the workspace/membership rows, the same
          // order task creation uses: the key check and the first task cannot
          // race (KAN-122).
          const [project] = await tx
            .select({
              id: projects.id,
              key: projects.key,
              name: projects.name,
              description: projects.description,
            })
            .from(projects)
            .where(eq(projects.id, projectId))
            .for('update');
          if (!project) throw new NotFoundException('Project not found');
          const keyChanges = body.key !== undefined && body.key !== project.key;
          // The same key after normalization is a true no-op: no task lookup,
          // no key change and no updatedAt bump, even while the project has tasks.
          if (
            body.key !== undefined &&
            body.name === undefined &&
            body.description === undefined &&
            !keyChanges
          ) {
            return { ...project, role: projectRole };
          }
          const changes: Partial<typeof projects.$inferInsert> = {
            updatedAt: new Date(),
          };
          if (body.name !== undefined) changes.name = body.name;
          if (body.description !== undefined) {
            changes.description = body.description;
          }
          if (keyChanges) {
            // Active and archived tasks both keep the key: it may change only
            // when the project has no tasks at all. A new key starts numbering
            // from 1 again (the next create increments the counter to 1).
            const [existingTask] = await tx
              .select({ id: tasks.id })
              .from(tasks)
              .where(eq(tasks.projectId, projectId))
              .limit(1);
            if (existingTask) {
              throw new ConflictException(
                'The project has tasks: its key cannot change',
                { errorCode: 'project_key_locked' },
              );
            }
            changes.key = body.key;
            changes.nextTaskNumber = 1;
          }
          const [updated] = await tx
            .update(projects)
            .set(changes)
            .where(eq(projects.id, projectId))
            .returning({
              id: projects.id,
              key: projects.key,
              name: projects.name,
              description: projects.description,
            });
          return { ...updated, role: projectRole };
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err, 'projects_workspace_id_key_unique')) {
        throw new ConflictException('Project key is taken', {
          errorCode: 'project_key_taken',
        });
      }
      throw err;
    }
  }

  /**
   * Workspace Owner and Admin only, also when they are not in the project.
   * A workspace Member who is in the project gets 403, any other 404. Its
   * members go with it (ON DELETE CASCADE).
   */
  async remove(
    userId: string,
    workspaceId: string,
    projectId: string,
  ): Promise<void> {
    await withDeadlockRetry(() =>
      this.db.transaction(async (tx) => {
        const { role } = await lockMembership(tx, userId, workspaceId);
        // Before the role check: a Member who is not in the project must get
        // the same 404 as for a missing one.
        await findProjectAccess(tx, userId, workspaceId, projectId);
        if (!canDeleteProject(role)) {
          throw new ForbiddenException(
            'Only the workspace Owner or an Admin may delete a project',
          );
        }
        await tx.delete(projects).where(eq(projects.id, projectId));
      }),
    );
    // No member stays in a deleted project's room (KAN-121).
    this.projectRooms.clearProjectRoom(projectId);
  }
}
