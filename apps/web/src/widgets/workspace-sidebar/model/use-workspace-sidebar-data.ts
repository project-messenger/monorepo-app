import { useSession, useWorkspacesControllerFindMine } from "@/shared/api";
import type { Workspace } from "@/shared/api";

/** Данные сайдбара пространства: пользователь, пространства и текущее. */
type UseWorkspaceSidebarDataResult = {
  hasSession: boolean;
  userName?: string;
  workspaces: Workspace[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  currentWorkspace?: Workspace;
  otherWorkspaceName?: string;
  refetch: () => Promise<void>;
};

/**
 * Хук данных сайдбара: сессия пользователя и список пространств;
 * текущее пространство выбирается по `workspaceId`.
 */
function useWorkspaceSidebarData(
  workspaceId: string | undefined,
  overview = false,
): UseWorkspaceSidebarDataResult {
  const session = useSession();
  const workspacesQuery = useWorkspacesControllerFindMine({
    query: {
      enabled: !!session.data,
      ...(overview && { retry: false, refetchOnMount: false }),
    },
  });

  const workspaces = workspacesQuery.data ?? [];
  const currentWorkspace = workspaces.find(
    (workspace) => workspace.id === workspaceId,
  );
  const otherWorkspace = workspaces.find(
    (workspace) => workspace.id !== workspaceId,
  );

  return {
    hasSession: !!session.data,
    userName: session.data?.name,
    workspaces,
    isLoading:
      session.isPending || (!!session.data && workspacesQuery.isPending),
    isError: session.isError || workspacesQuery.isError,
    errorMessage: session.isError ? "Не удалось проверить сессию." : undefined,
    currentWorkspace,
    otherWorkspaceName: otherWorkspace?.name,
    refetch: async () => {
      if (session.isError) {
        await session.refetch();
      } else if (session.data) {
        await workspacesQuery.refetch();
      }
    },
  };
}

export { useWorkspaceSidebarData };
export type { UseWorkspaceSidebarDataResult };
