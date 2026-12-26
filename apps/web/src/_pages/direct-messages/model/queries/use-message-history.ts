"use client";

import { useConversationHistory } from "./use-conversation-history";

/** Получение истории корневых сообщений переписки. */
function useMessageHistory(conversationId: string, enabled = true) {
  return useConversationHistory({
    conversationId,
    parentId: null,
    enabled,
  });
}

export { useMessageHistory };
