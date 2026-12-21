import { and, eq, inArray, sql } from 'drizzle-orm';
import type { TaskCard } from '@app/shared';
import type { Transaction } from '../database/database.js';
import { projects } from '../projects/projects.table.js';
import { users } from '../users/users.table.js';
import { taskCardQuery, toTaskCard } from './task-rows.js';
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
 *
 * A workspace scope filters projects in SQL (`EXISTS`), not an `IN` list of
 * ids read into the application: the parameter count then does not depend on
 * the number of projects in the workspace. Project member removal passes its
 * single project id directly.
 */
export async function clearAssigneeForExcludedMember(
  tx: Transaction,
  scope: { workspaceId: string; projectId?: string },
  userId: string,
): Promise<TaskCard[]> {
  const [user] = await tx
    .select({ name: users.name })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) return [];

  const taskScope =
    scope.projectId !== undefined
      ? eq(tasks.projectId, scope.projectId)
      : sql`exists (select 1 from ${projects} where ${projects.id} = ${tasks.projectId} and ${projects.workspaceId} = ${scope.workspaceId})`;
  const affected = await tx
    .update(tasks)
    .set({ assigneeId: null, updatedAt: new Date() })
    .where(and(eq(tasks.assigneeId, userId), taskScope))
    .returning({ id: tasks.id });
  if (affected.length === 0) return [];

  // PostgreSQL allows at most 65 535 parameters per statement: each history
  // row uses five, and the card ids fetched afterward use one each. Insert
  // and read in batches inside the same transaction (atomicity is unchanged).
  // createdAt comes from the table default clock_timestamp(), the time after
  // the lock is held.
  const BATCH_SIZE = 1000;
  const historyRows = affected.map((task) => ({
    taskId: task.id,
    userId: null,
    field: 'assignee' as const,
    oldValue: { id: userId, label: user.name },
    newValue: null,
  }));
  for (let i = 0; i < historyRows.length; i += BATCH_SIZE) {
    await tx.insert(taskHistory).values(historyRows.slice(i, i + BATCH_SIZE));
  }

  // Cards for the post-commit `task:updated` events (KAN-121).
  const affectedIds = affected.map((task) => task.id);
  const cards: TaskCard[] = [];
  for (let i = 0; i < affectedIds.length; i += BATCH_SIZE) {
    const rows = await taskCardQuery(tx).where(
      inArray(tasks.id, affectedIds.slice(i, i + BATCH_SIZE)),
    );
    cards.push(...rows.map(toTaskCard));
  }
  return cards;
}
