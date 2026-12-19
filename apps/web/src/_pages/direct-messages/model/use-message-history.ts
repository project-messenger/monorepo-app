"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import { getMessageHistoryQueryKey } from "@/entities/conversation";
import { conversationsControllerFindMessages } from "@/shared/api";

/** Получение истории сообщений с возможностью загрузки старых сообщений. */
function useMessageHistory(conversationId: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: getMessageHistoryQueryKey(conversationId),
    meta: {
      messageHistoryConversationId: conversationId,
    },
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

export { useMessageHistory };
