"use client";

import { useConversationHistory } from "./use-conversation-history";

/** Получение истории ответов конкретной ветки обсуждения. */
function useThreadHistory(
  workspaceId: string,
  conversationId: string,
  parentId: string,
  enabled = true,
) {
  return useConversationHistory({
    workspaceId,
    conversationId,
    parentId,
    enabled,
  });
}

export { useThreadHistory };
