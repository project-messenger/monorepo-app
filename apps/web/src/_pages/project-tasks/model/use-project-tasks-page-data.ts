"use client";

import {
  ApiError,
  useProjectsControllerFindOne,
  useTasksControllerFindAll,
  useWorkspacesControllerFindMine,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

import {
  PROJECT_FALLBACK_LABEL,
  PROJECT_FORBIDDEN_MESSAGE,
  PROJECT_LOAD_ERROR_FALLBACK,
  WORKSPACE_FALLBACK_LABEL,
} from "../config/project-tasks";

export function useProjectTasksPageData(
  workspaceId: string,
  projectId: string,
) {
  const projectQuery = useProjectsControllerFindOne(workspaceId, projectId);
  const workspacesQuery = useWorkspacesControllerFindMine();
  const isProjectMember =
    projectQuery.data !== undefined && projectQuery.data.role !== null;
  const tasksQuery = useTasksControllerFindAll(
    workspaceId,
    projectId,
    undefined,
    {
      query: { enabled: isProjectMember },
    },
  );

  const tasks = tasksQuery.data ?? [];
  const projectError = projectQuery.error;
  let projectErrorMessage = PROJECT_LOAD_ERROR_FALLBACK;
  if (
    projectError instanceof ApiError &&
    (projectError.status === 403 || projectError.status === 404)
  ) {
    projectErrorMessage = PROJECT_FORBIDDEN_MESSAGE;
  }
  const workspace = workspacesQuery.data?.find(
    (item) => item.id === workspaceId,
  );
  const workspaceLabel = workspace?.name ?? WORKSPACE_FALLBACK_LABEL;
  const projectName = projectQuery.data?.name ?? PROJECT_FALLBACK_LABEL;
  const projectHref = ROUTES.workspaceProject(workspaceId, projectId);
  const createTaskHref = ROUTES.workspaceProjectNewTask(workspaceId, projectId);
  const isNonMember =
    projectQuery.data !== undefined && projectQuery.data.role === null;
  const isTasksPending = isProjectMember && tasksQuery.isPending;
  const isTasksError =
    isProjectMember && tasksQuery.isError && tasksQuery.data === undefined;
  const isTasksEmpty =
    isProjectMember && tasksQuery.isSuccess && tasks.length === 0;
  const isTasksReady =
    isProjectMember && tasksQuery.isSuccess && tasks.length > 0;

  const onRetryProject = () => {
    void projectQuery.refetch();
  };
  const onRetryTasks = () => {
    void tasksQuery.refetch();
  };

  return {
    workspaceLabel,
    projectName,
    projectHref,
    createTaskHref,
    isProjectMember,
    isProjectPending: projectQuery.isPending,
    isProjectError: projectQuery.isError && projectQuery.data === undefined,
    projectErrorMessage,
    isNonMember,
    isTasksPending,
    isTasksError,
    tasks,
    isTasksEmpty,
    isTasksReady,
    onRetryProject,
    onRetryTasks,
  };
}
