"use client";

import { useConversationHistory } from "./use-conversation-history";

/** Получение истории ответов конкретной ветки обсуждения. */
function useThreadHistory(
  conversationId: string,
  parentId: string,
  enabled = true,
) {
  return useConversationHistory({
    conversationId,
    parentId,
    enabled,
  });
}

export { useThreadHistory };
