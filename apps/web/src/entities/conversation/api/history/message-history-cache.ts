import type { Message } from "@app/shared";
import type { InfiniteData, Query, QueryClient } from "@tanstack/react-query";

import { ApiError, type MessagePage } from "@/shared/api";

import { getMessageHistoryQueryKey } from "./message-history-query-key";

type MessageHistoryData = InfiniteData<MessagePage, string | null>;

type PendingHistoryBatch = {
  messages: Message[];
  isCurrent: () => boolean;
  resolve: (applied: boolean) => void;
};

const pendingUpdatesByQuery = new WeakMap<Query, PendingHistoryBatch[]>();

/** Сравнивает сообщения по порядковому номеру. */
function compareBySeq(first: Message, second: Message): number {
  const firstSeq = BigInt(first.seq);
  const secondSeq = BigInt(second.seq);

  if (firstSeq < secondSeq) {
    return -1;
  }

  if (firstSeq > secondSeq) {
    return 1;
  }

  return 0;
}

/** Объединяет полученные сообщения с загруженной историей переписки. */
function mergeHistoryMessages(
  history: MessageHistoryData,
  incomingMessages: readonly Message[],
): MessageHistoryData {
  const oldestPage = history.pages[history.pages.length - 1];

  if (!oldestPage || incomingMessages.length === 0) {
    return history;
  }

  const oldestMessage = oldestPage.messages[0];
  const pages = [...history.pages];

  let hasChanges = false;

  for (const message of incomingMessages) {
    const existingPageIndex = pages.findIndex((page) =>
      page.messages.some((item) => item.id === message.id),
    );

    if (existingPageIndex !== -1) {
      const page = pages[existingPageIndex];
      const existingMessage = page.messages.find(
        (item) => item.id === message.id,
      );

      if (
        existingMessage &&
        BigInt(message.changeSeq) > BigInt(existingMessage.changeSeq)
      ) {
        pages[existingPageIndex] = {
          ...page,
          messages: page.messages.map((item) =>
            item.id === message.id ? message : item,
          ),
        };

        hasChanges = true;
      }

      continue;
    }

    // Не добавляем старое сообщение из незагруженной части истории.
    if (
      oldestPage.hasMore &&
      oldestMessage &&
      BigInt(message.seq) < BigInt(oldestMessage.seq)
    ) {
      continue;
    }

    const pageIndex = pages.findIndex((page) => {
      const firstMessage = page.messages[0];

      return !firstMessage || BigInt(message.seq) >= BigInt(firstMessage.seq);
    });

    const targetIndex = pageIndex === -1 ? pages.length - 1 : pageIndex;
    const targetPage = pages[targetIndex];

    pages[targetIndex] = {
      ...targetPage,
      messages: [...targetPage.messages, message].sort(compareBySeq),
    };

    hasChanges = true;
  }

  return hasChanges ? { ...history, pages } : history;
}

/** Обновляет кэш истории переписки с учётом выполняющихся HTTP-запросов. */
function updateMessageHistory(
  queryClient: QueryClient,
  conversationId: string,
  incomingMessages: readonly Message[],
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  if (!isCurrent()) {
    return Promise.resolve(false);
  }
  const messages = incomingMessages.filter(
    (message) => message.conversationId === conversationId,
  );

  if (incomingMessages.length > 0 && messages.length === 0) {
    return Promise.resolve(false);
  }

  const queryKey = getMessageHistoryQueryKey(conversationId);
  const queryCache = queryClient.getQueryCache();
  const query = queryCache.find({ queryKey, exact: true });

  if (!query) {
    return Promise.resolve(false);
  }

  function applyMessages(messagesToApply: readonly Message[]): boolean {
    if (queryCache.find({ queryKey, exact: true }) !== query) {
      return false;
    }

    const error = query?.state.error;

    if (
      error instanceof ApiError &&
      (error.status === 401 || error.status === 404)
    ) {
      return false;
    }

    let applied = false;

    queryClient.setQueryData<MessageHistoryData>(queryKey, (history) => {
      if (!history || history.pages.length === 0) {
        return undefined;
      }

      const updatedHistory = mergeHistoryMessages(history, messagesToApply);

      applied = true;

      return updatedHistory === history ? undefined : updatedHistory;
    });

    return applied;
  }

  const pendingBatches = pendingUpdatesByQuery.get(query);

  if (!pendingBatches && query.state.fetchStatus === "idle") {
    return Promise.resolve(applyMessages(messages));
  }

  const { promise, resolve } = Promise.withResolvers<boolean>();

  const batch: PendingHistoryBatch = {
    messages,
    isCurrent,
    resolve,
  };

  if (pendingBatches) {
    pendingBatches.push(batch);

    return promise;
  }

  const buffer = [batch];

  pendingUpdatesByQuery.set(query, buffer);

  const unsubscribe = queryCache.subscribe((event) => {
    if (event.query !== query) {
      return;
    }

    if (event.type === "removed") {
      pendingUpdatesByQuery.delete(query);
      unsubscribe();

      for (const batch of buffer) {
        batch.resolve(false);
      }

      return;
    }

    if (event.type !== "updated" || query.state.fetchStatus !== "idle") {
      return;
    }

    pendingUpdatesByQuery.delete(query);
    unsubscribe();

    const currentBatches = new Set(buffer.filter((batch) => batch.isCurrent()));

    const applied =
      currentBatches.size > 0 &&
      applyMessages([...currentBatches].flatMap((batch) => batch.messages));

    for (const batch of buffer) {
      batch.resolve(applied && currentBatches.has(batch));
    }
  });

  return promise;
}

export { mergeHistoryMessages, updateMessageHistory };
export type { MessageHistoryData };
