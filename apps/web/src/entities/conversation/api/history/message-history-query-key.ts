import {
  getConversationsControllerFindMessagesQueryKey,
  getConversationsControllerFindRepliesQueryKey,
} from "@/shared/api";

/** Ключ кэша истории конкретной переписки. */
function getMessageHistoryQueryKey(conversationId: string) {
  return [
    ...getConversationsControllerFindMessagesQueryKey(conversationId),
    "infinite",
  ] as const;
}

/** Ключ кэша истории конкретной ветки обсуждения. */
function getThreadHistoryQueryKey(conversationId: string, parentId: string) {
  return [
    ...getConversationsControllerFindRepliesQueryKey(conversationId, parentId),
    "infinite",
  ] as const;
}

export { getMessageHistoryQueryKey, getThreadHistoryQueryKey };
