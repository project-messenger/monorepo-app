import { NotFoundException } from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import type { Database, Transaction } from '../database/database.js';
import type { WorkspaceRole } from '../workspaces/workspaces.schema.js';
import { workspaceMembers } from '../workspaces/workspaces.table.js';
import { canSeeProject } from './project-permissions.js';
import type { ProjectRole } from './projects.schema.js';
import { projectMembers, projects } from './projects.table.js';

export interface ProjectAccess {
  project: { id: string; key: string; name: string; description: string };
  /** The caller's role in the project's workspace. */
  workspaceRole: WorkspaceRole;
  /** The caller's role in the project, `null` when they are not in it. */
  projectRole: ProjectRole | null;
}

/**
 * The project and the caller's roles in one query. 404 when there is no such
 * project in the workspace, the caller is not in the workspace, or they are a
 * workspace Member who is not in the project: one answer for all three, so
 * nobody finds out about projects they may not see (docs/permissions.md).
 *
 * Locks nothing. A transaction that changes a project or its members calls
 * lockMembership() (workspace-locks.ts) first and then this with its `tx`:
 * the workspace row lock makes every such change, and every change of the
 * workspace's members (which removes project members by CASCADE), wait for
 * the others, so what this reads can't change before the transaction writes.
 */
export async function findProjectAccess(
  db: Database | Transaction,
  userId: string,
  workspaceId: string,
  projectId: string,
): Promise<ProjectAccess> {
  const [row] = await db
    .select({
      id: projects.id,
      key: projects.key,
      name: projects.name,
      description: projects.description,
      workspaceRole: workspaceMembers.role,
      projectRole: projectMembers.role,
    })
    .from(projects)
    .innerJoin(
      workspaceMembers,
      and(
        eq(workspaceMembers.workspaceId, projects.workspaceId),
        eq(workspaceMembers.userId, userId),
      ),
    )
    .leftJoin(
      projectMembers,
      and(
        eq(projectMembers.projectId, projects.id),
        eq(projectMembers.userId, userId),
      ),
    )
    .where(
      and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)),
    );
  if (!row || !canSeeProject(row.workspaceRole, row.projectRole)) {
    throw projectNotFound();
  }
  const { workspaceRole, projectRole, ...project } = row;
  return { project, workspaceRole, projectRole };
}

export interface ProjectMemberAccess extends ProjectAccess {
  projectRole: ProjectRole;
}

/**
 * Like findProjectAccess(), but only a member of the project: a workspace
 * Owner or Admin who has not joined gets the same 404 as a stranger. Tasks
 * are visible and editable only to project members (KAN-122).
 */
export async function findProjectMemberAccess(
  db: Database | Transaction,
  userId: string,
  workspaceId: string,
  projectId: string,
): Promise<ProjectMemberAccess> {
  const access = await findProjectAccess(db, userId, workspaceId, projectId);
  if (access.projectRole === null) throw projectNotFound();
  return { ...access, projectRole: access.projectRole };
}

export function projectNotFound() {
  return new NotFoundException('Project not found');
}
