"use client";

import { useConversationHistory } from "./use-conversation-history";

/** Получение истории корневых сообщений переписки. */
function useMessageHistory(
  workspaceId: string,
  conversationId: string,
  enabled = true,
) {
  return useConversationHistory({
    workspaceId,
    conversationId,
    parentId: null,
    enabled,
  });
}

export { useMessageHistory };
