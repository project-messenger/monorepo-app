"use client";

import { useInfiniteQuery } from "@tanstack/react-query";

import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
} from "@/entities/conversation";
import {
  conversationsControllerFindMessages,
  conversationsControllerFindReplies,
} from "@/shared/api";

type ConversationHistoryOptions = {
  conversationId: string;
  parentId: string | null;
  enabled: boolean;
};

/** Общий механизм постраничной загрузки истории переписки или ветки. */
function useConversationHistory(options: ConversationHistoryOptions) {
  const { conversationId, parentId, enabled } = options;

  return useInfiniteQuery({
    queryKey:
      parentId === null
        ? getMessageHistoryQueryKey(conversationId)
        : getThreadHistoryQueryKey(conversationId, parentId),

    meta:
      parentId === null
        ? { messageHistoryConversationId: conversationId }
        : undefined,

    enabled,

    initialPageParam: null as string | null,

    queryFn: ({ pageParam, signal }) => {
      const params = pageParam === null ? undefined : { beforeSeq: pageParam };

      return parentId === null
        ? conversationsControllerFindMessages(conversationId, params, {
            signal,
          })
        : conversationsControllerFindReplies(conversationId, parentId, params, {
            signal,
          });
    },

    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.messages[0]?.seq : undefined,
  });
}

export { useConversationHistory };
