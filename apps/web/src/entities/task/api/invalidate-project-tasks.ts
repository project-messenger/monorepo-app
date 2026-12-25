import type { QueryClient } from "@tanstack/react-query";

import {
  getBoardControllerFindBoardQueryKey,
  getTasksControllerFindAllQueryKey,
} from "@/shared/api";

export async function invalidateProjectTasks(
  queryClient: QueryClient,
  workspaceId: string,
  projectId: string,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: getTasksControllerFindAllQueryKey(workspaceId, projectId),
    }),
    queryClient.invalidateQueries({
      queryKey: getBoardControllerFindBoardQueryKey(workspaceId, projectId),
    }),
  ]);
}
