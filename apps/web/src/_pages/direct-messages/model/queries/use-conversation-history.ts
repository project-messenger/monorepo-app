"use client";

import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";

import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
  useDirectMessageDraftStore,
} from "@/entities/conversation";
import {
  conversationsControllerFindMessages,
  conversationsControllerFindReplies,
  sessionQueryKey,
  type User,
} from "@/shared/api";

type ConversationHistoryOptions = {
  conversationId: string;
  parentId: string | null;
  enabled: boolean;
  workspaceId: string;
};

/** Общий механизм постраничной загрузки истории переписки или ветки. */
function useConversationHistory(options: ConversationHistoryOptions) {
  const { conversationId, parentId, enabled, workspaceId } = options;

  const queryClient = useQueryClient();

  return useInfiniteQuery({
    queryKey:
      parentId === null
        ? getMessageHistoryQueryKey(conversationId)
        : getThreadHistoryQueryKey(conversationId, parentId),

    meta: {
      historyWorkspaceId: workspaceId,
      ...(parentId === null
        ? { messageHistoryConversationId: conversationId }
        : {
            threadHistoryConversationId: conversationId,
            threadHistoryParentId: parentId,
          }),
    },

    enabled,

    initialPageParam: null as string | null,

    queryFn: async ({ pageParam, signal }) => {
      const params = pageParam === null ? undefined : { beforeSeq: pageParam };

      const userId = queryClient.getQueryData<User | null>(sessionQueryKey)?.id;

      const page =
        parentId === null
          ? await conversationsControllerFindMessages(conversationId, params, {
              signal,
            })
          : await conversationsControllerFindReplies(
              conversationId,
              parentId,
              params,
              { signal },
            );

      if (
        !signal.aborted &&
        userId &&
        queryClient.getQueryData<User | null>(sessionQueryKey)?.id === userId
      ) {
        useDirectMessageDraftStore
          .getState()
          .confirmPendingMessages(userId, page.messages);
      }

      return page;
    },

    getNextPageParam: (lastPage) =>
      lastPage.hasMore ? lastPage.messages[0]?.seq : undefined,
  });
}

export { useConversationHistory };
