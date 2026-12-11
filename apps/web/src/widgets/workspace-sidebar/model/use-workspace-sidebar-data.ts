import { useSession, useWorkspacesControllerFindMine } from "@/shared/api";
import type { Workspace } from "@/shared/api";

/** Данные сайдбара пространства: пользователь, пространства и текущее. */
type UseWorkspaceSidebarDataResult = {
  userName?: string;
  workspaces: Workspace[];
  isLoading: boolean;
  isError: boolean;
  currentWorkspace?: Workspace;
  otherWorkspaceName?: string;
};

/**
 * Хук данных сайдбара: сессия пользователя и список пространств;
 * текущее пространство выбирается по `workspaceId`.
 */
function useWorkspaceSidebarData(
  workspaceId: string,
): UseWorkspaceSidebarDataResult {
  const session = useSession();
  const workspacesQuery = useWorkspacesControllerFindMine();

  const workspaces = workspacesQuery.data ?? [];
  const currentWorkspace = workspaces.find(
    (workspace) => workspace.id === workspaceId,
  );
  const otherWorkspace = workspaces.find(
    (workspace) => workspace.id !== workspaceId,
  );

  return {
    userName: session.data?.name,
    workspaces,
    isLoading: workspacesQuery.isPending,
    isError: workspacesQuery.isError,
    currentWorkspace,
    otherWorkspaceName: otherWorkspace?.name,
  };
}

export { useWorkspaceSidebarData };
export type { UseWorkspaceSidebarDataResult };
