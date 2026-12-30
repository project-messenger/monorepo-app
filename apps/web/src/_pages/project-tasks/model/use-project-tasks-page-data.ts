"use client";

import { useProjectPageData } from "@/entities/project";
import { useTasksControllerFindAll } from "@/shared/api";
import { ROUTES } from "@/shared/config";

export function useProjectTasksPageData(
  workspaceId: string,
  projectId: string,
) {
  const project = useProjectPageData(workspaceId, projectId);
  const { isProjectMember } = project;
  const tasksQuery = useTasksControllerFindAll(
    workspaceId,
    projectId,
    undefined,
    {
      query: { enabled: isProjectMember },
    },
  );

  const tasks = tasksQuery.data ?? [];
  const createTaskHref = ROUTES.workspaceProjectNewTask(workspaceId, projectId);
  const isTasksPending = isProjectMember && tasksQuery.isPending;
  const isTasksError =
    isProjectMember && tasksQuery.isError && tasksQuery.data === undefined;
  const isTasksEmpty =
    isProjectMember && tasksQuery.isSuccess && tasks.length === 0;
  const onRetryTasks = () => {
    void tasksQuery.refetch();
  };

  return {
    ...project,
    createTaskHref,
    isTasksPending,
    isTasksError,
    tasks,
    isTasksEmpty,

    onRetryTasks,
  };
}
