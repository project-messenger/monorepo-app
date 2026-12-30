import type { Message } from "@app/shared";
import type { Query, QueryClient } from "@tanstack/react-query";

import { type DirectMessage } from "@/shared/api";
import { isConversationAccessError } from "../errors/conversation-access-error";

const pendingRefreshes = new WeakMap<Query, () => boolean>();

/** Находит запросы списков личных переписок. */
function getDirectMessagesQueries(queryClient: QueryClient) {
  return queryClient.getQueryCache().findAll({
    predicate: (query) =>
      typeof query.meta?.directMessagesWorkspaceId === "string",
  });
}

/** Проверяет наличие ошибки доступа к списку. */
function hasAccessError(query: Query): boolean {
  return isConversationAccessError(query.state.error);
}

/** Сортирует переписки согласно порядку бэкенда. */
function compareDirectMessages(
  first: DirectMessage,
  second: DirectMessage,
): number {
  const firstDate = Date.parse(first.lastMessageAt ?? first.createdAt);
  const secondDate = Date.parse(second.lastMessageAt ?? second.createdAt);

  return secondDate - firstDate || first.id.localeCompare(second.id);
}

/** Обновляет список через HTTP, не прерывая текущий запрос. */
function refreshDirectMessagesQuery(
  queryClient: QueryClient,
  query: Query,
  isCurrent: () => boolean,
): void {
  if (!isCurrent()) {
    return;
  }

  const queryCache = queryClient.getQueryCache();

  function refresh(checkCurrent: () => boolean) {
    if (
      !checkCurrent() ||
      queryCache.find({ queryKey: query.queryKey, exact: true }) !== query
    ) {
      return;
    }

    void queryClient.invalidateQueries(
      {
        queryKey: query.queryKey,
        exact: true,
      },
      { cancelRefetch: false },
    );
  }

  if (query.state.fetchStatus === "idle") {
    refresh(isCurrent);
    return;
  }

  const hasPendingRefresh = pendingRefreshes.has(query);

  pendingRefreshes.set(query, isCurrent);

  if (hasPendingRefresh) {
    return;
  }

  const unsubscribe = queryCache.subscribe((event) => {
    if (event.query !== query) {
      return;
    }

    if (
      event.type !== "removed" &&
      !(event.type === "updated" && query.state.fetchStatus === "idle")
    ) {
      return;
    }

    const checkCurrent = pendingRefreshes.get(query);

    pendingRefreshes.delete(query);
    unsubscribe();

    if (event.type === "updated" && checkCurrent) {
      refresh(checkCurrent);
    }
  });
}

/** Актуализирует списки личных переписок после подключения. */
function refreshDirectMessagesLists(
  queryClient: QueryClient,
  isCurrent: () => boolean,
): void {
  for (const query of getDirectMessagesQueries(queryClient)) {
    refreshDirectMessagesQuery(queryClient, query, isCurrent);
  }
}

type UpdateDirectMessagesOptions = {
  /**
   * Правка и удаление не меняют время последнего сообщения в переписке:
   * `lastMessageAt` остаётся прежним, обновляется только `lastChangeSeq`.
   */
  preserveLastMessageAt?: boolean;
};

/** Обновляет список переписок при получении сообщения. */
function updateDirectMessagesCache(
  queryClient: QueryClient,
  message: Message,
  isCurrent: () => boolean,
  { preserveLastMessageAt = false }: UpdateDirectMessagesOptions = {},
): void {
  if (!isCurrent()) {
    return;
  }

  const queries = getDirectMessagesQueries(queryClient);

  let found = false;

  for (const query of queries) {
    const conversations = queryClient.getQueryData<DirectMessage[]>(
      query.queryKey,
    );

    if (!conversations) {
      continue;
    }

    const conversation = conversations.find(
      (item) => item.id === message.conversationId,
    );

    if (!conversation) {
      continue;
    }

    found = true;

    const changeSeq = BigInt(message.changeSeq);
    const lastChangeSeq = BigInt(conversation.lastChangeSeq);
    const isGap = changeSeq > lastChangeSeq + BigInt(1);
    // Повтор старого сообщения приходит как message:new с актуальным
    // changeSeq (после правки или удаления); это не новое сообщение, поэтому
    // время последнего сообщения переписки не перезаписывается.
    const keepsLastMessageAt =
      preserveLastMessageAt || message.seq !== message.changeSeq;

    if (hasAccessError(query) || changeSeq <= lastChangeSeq) {
      continue;
    }

    // Правка или удаление с пропущенным номером: между изменениями могло
    // прийти новое сообщение, изменившее lastMessageAt. Перечитываем список,
    // а не продвигаем кэш со старым временем.
    if (keepsLastMessageAt && isGap) {
      refreshDirectMessagesQuery(queryClient, query, isCurrent);
      continue;
    }

    if (query.state.fetchStatus !== "idle" || query.state.status === "error") {
      refreshDirectMessagesQuery(queryClient, query, isCurrent);
      continue;
    }

    const updatedConversations = conversations
      .map((item) =>
        item.id === message.conversationId
          ? {
              ...item,
              lastChangeSeq: message.changeSeq,
              lastMessageAt: keepsLastMessageAt
                ? item.lastMessageAt
                : message.createdAt,
            }
          : item,
      )
      .sort(compareDirectMessages);

    queryClient.setQueryData(query.queryKey, updatedConversations);
  }

  if (!found) {
    for (const query of queries) {
      if (!hasAccessError(query)) {
        refreshDirectMessagesQuery(queryClient, query, isCurrent);
      }
    }
  }
}

/** Удаляет истории переписок, к которым больше нет доступа. */
function reconcileDirectMessagesAccess(
  queryClient: QueryClient,
  query: Query,
): void {
  const workspaceId = query.meta?.directMessagesWorkspaceId;

  if (typeof workspaceId !== "string") {
    return;
  }

  const accessDenied = isConversationAccessError(query.state.error);

  const conversations = queryClient.getQueryData<DirectMessage[]>(
    query.queryKey,
  );

  if (!accessDenied && (query.state.status !== "success" || !conversations)) {
    return;
  }

  const accessibleIds = new Set(
    accessDenied ? [] : (conversations ?? []).map((item) => item.id),
  );

  queryClient.removeQueries({
    predicate: (historyQuery) => {
      if (historyQuery.meta?.historyWorkspaceId !== workspaceId) {
        return false;
      }

      const conversationId =
        historyQuery.meta?.messageHistoryConversationId ??
        historyQuery.meta?.threadHistoryConversationId;

      return (
        typeof conversationId === "string" && !accessibleIds.has(conversationId)
      );
    },
  });
}

export {
  updateDirectMessagesCache,
  refreshDirectMessagesLists,
  reconcileDirectMessagesAccess,
};
