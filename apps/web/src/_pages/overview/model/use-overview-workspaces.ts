import { useWorkspacesControllerFindMine } from "@/shared/api";

function useOverviewWorkspaces(enabled: boolean) {
  return useWorkspacesControllerFindMine({ query: { enabled, retry: false } });
}

export { useOverviewWorkspaces };
