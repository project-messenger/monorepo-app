import { and, eq, inArray } from 'drizzle-orm';
import type { Transaction } from '../database/database.js';
import { projects } from '../projects/projects.table.js';
import { users } from '../users/users.table.js';
import { taskHistory, tasks } from './tasks.table.js';

/**
 * Clears the excluded user from every task they were assigned to in a project
 * (or in all projects of a workspace) and writes one automatic history entry
 * per affected task: `user_id = null`, old `{ id, label }` with the user's
 * name, new `null` (KAN-122). The caller's transaction already holds the
 * workspace lock and passes its `tx`. Workspace member removal/leaving
 * cascades `project_members` without calling ProjectMembersService, so those
 * hooks clear assignees before deleting `workspace_members`; project member
 * removal clears after it has verified the target membership. The hook itself
 * reads only the user, projects and tasks.
 */
export async function clearAssigneeForExcludedMember(
  tx: Transaction,
  scope: { workspaceId: string; projectId?: string },
  userId: string,
): Promise<void> {
  const [user] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) return;

  let projectIds: string[];
  if (scope.projectId !== undefined) {
    projectIds = [scope.projectId];
  } else {
    const rows = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.workspaceId, scope.workspaceId));
    projectIds = rows.map((row) => row.id);
    if (projectIds.length === 0) return;
  }

  const affected = await tx
    .update(tasks)
    .set({ assigneeId: null, updatedAt: new Date() })
    .where(
      and(eq(tasks.assigneeId, userId), inArray(tasks.projectId, projectIds)),
    )
    .returning({ id: tasks.id });
  if (affected.length === 0) return;

  await tx.insert(taskHistory).values(
    affected.map((task) => ({
      taskId: task.id,
      userId: null,
      field: 'assignee' as const,
      oldValue: { id: userId, label: user.name },
      newValue: null,
    })),
  );
}
