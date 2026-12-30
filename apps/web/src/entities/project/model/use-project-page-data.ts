"use client";
import {
  ApiError,
  useProjectsControllerFindOne,
  useWorkspacesControllerFindMine,
} from "@/shared/api";
import { ROUTES } from "@/shared/config";

export function projectLoadErrorMessage(error: unknown): string {
  if (
    error instanceof ApiError &&
    (error.status === 403 || error.status === 404)
  ) {
    return "Проект не найден или вы не состоите в нём.";
  }
  return "Не удалось загрузить проект. Попробуйте ещё раз.";
}

export function useProjectPageData(workspaceId: string, projectId: string) {
  const project = useProjectsControllerFindOne(workspaceId, projectId);
  const workspaces = useWorkspacesControllerFindMine();
  const workspace = workspaces.data?.find((item) => item.id === workspaceId);
  return {
    workspaceLabel: workspace?.name ?? "Пространство",
    projectName: project.data?.name || "—",
    projectHref: ROUTES.workspaceProject(workspaceId, projectId),
    isProjectMember: project.data != null && project.data.role !== null,
    isProjectPending: project.isPending,
    isProjectError: project.isError && project.data === undefined,
    projectErrorMessage: projectLoadErrorMessage(project.error),
    onRetryProject: () => {
      void project.refetch();
    },
  };
}
