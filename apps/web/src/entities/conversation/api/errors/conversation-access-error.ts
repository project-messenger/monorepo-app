import type { Query, QueryClient } from "@tanstack/react-query";

import {
  ApiError,
  getConversationsControllerFindDirectMessagesQueryKey,
  sessionQueryKey,
} from "@/shared/api";

import { getMessageHistoryQueryKey } from "../history/message-history-query-key";

/** Проверяет недоступность запрошенных данных переписки. */
function isConversationAccessError(error: unknown): boolean {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

/** Перепроверяет доступ после ошибки загрузки данных переписки. */
function recheckConversationAccess(
  queryClient: QueryClient,
  query: Query,
): void {
  const error = query.state.error;

  if (!isConversationAccessError(error)) {
    return;
  }

  const rootId = query.meta?.messageHistoryConversationId;
  const threadId = query.meta?.threadHistoryConversationId;
  const workspaceId = query.meta?.historyWorkspaceId;
  const listWorkspaceId = query.meta?.directMessagesWorkspaceId;

  if (
    typeof rootId !== "string" &&
    typeof threadId !== "string" &&
    typeof listWorkspaceId !== "string"
  ) {
    return;
  }

  if (error instanceof ApiError && error.status === 401) {
    void queryClient.invalidateQueries(
      { queryKey: sessionQueryKey, exact: true },
      { cancelRefetch: false },
    );

    return;
  }

  if (typeof threadId === "string") {
    void queryClient.invalidateQueries(
      {
        queryKey: getMessageHistoryQueryKey(threadId),
        exact: true,
        refetchType: "all",
      },
      { cancelRefetch: false },
    );
  }

  if (typeof workspaceId === "string") {
    void queryClient.invalidateQueries(
      {
        queryKey:
          getConversationsControllerFindDirectMessagesQueryKey(workspaceId),
        exact: true,
        refetchType: "all",
      },
      { cancelRefetch: false },
    );
  }
}

export { isConversationAccessError, recheckConversationAccess };
