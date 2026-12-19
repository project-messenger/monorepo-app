import { getConversationsControllerFindMessagesQueryKey } from "@/shared/api";

/** Ключ кэша истории конкретной переписки. */
function getMessageHistoryQueryKey(conversationId: string) {
  return [
    ...getConversationsControllerFindMessagesQueryKey(conversationId),
    "infinite",
  ] as const;
}

export { getMessageHistoryQueryKey };
