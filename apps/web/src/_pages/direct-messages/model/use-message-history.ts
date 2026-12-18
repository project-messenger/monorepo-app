"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import {
  conversationsControllerFindMessages,
  getConversationsControllerFindMessagesQueryKey,
} from "@/shared/api";

/** Ключ кэша истории конкретной переписки. */
function getMessageHistoryQueryKey(conversationId: string) {
  return [
    ...getConversationsControllerFindMessagesQueryKey(conversationId),
    "infinite",
  ] as const;
}

/** Получение истории сообщений с возможностью загрузки старых сообщений. */
function useMessageHistory(conversationId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: getMessageHistoryQueryKey(conversationId),
    enabled,
    initialPageParam: null as string | null,

    queryFn: ({ pageParam, signal }) =>
      conversationsControllerFindMessages(
        conversationId,
        pageParam === null ? undefined : { beforeSeq: pageParam },
        { signal },
      ),

    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.messages[0]?.seq : undefined,
  });
}

export { useMessageHistory, getMessageHistoryQueryKey };
