"use client";

import { useConversationsControllerFindDirectMessages } from "@/shared/api";

/** Получение выбранной личной переписки. */
function useDirectMessage(workspaceId: string, conversationId: string) {
  return useConversationsControllerFindDirectMessages(workspaceId, {
    query: {
      meta: {
        directMessagesWorkspaceId: workspaceId,
      },
      select: (conversations) =>
        conversations.find(
          (conversation) => conversation.id === conversationId,
        ) ?? null,
    },
  });
}

export { useDirectMessage };
