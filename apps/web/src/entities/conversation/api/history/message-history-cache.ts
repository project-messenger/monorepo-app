import type { Message, Seq } from "@app/shared";
import type { InfiniteData, Query, QueryClient } from "@tanstack/react-query";

import { type MessagePage } from "@/shared/api";

import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
} from "./message-history-query-key";
import type { ThreadSummaryState } from "./thread-summary/thread-summary";
import { updateThreadSummaries } from "./thread-summary/thread-summary-history";
import { isConversationAccessError } from "../errors/conversation-access-error";

type MessageHistoryPage = MessagePage & {
  threadSummaryStates?: Record<string, ThreadSummaryState | null>;
  threadSummaryNeedsRefresh?: boolean;
  pendingThreadSummaryParents?: Record<string, Seq>;
};

type MessageHistoryData = InfiniteData<MessageHistoryPage, string | null>;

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

/** Обновляет кэш выбранной истории с учётом выполняющихся HTTP-запросов. */
function updateMessageHistoryScope(
  queryClient: QueryClient,
  conversationId: string,
  parentId: string | null,
  incomingMessages: readonly Message[],
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  if (!isCurrent()) {
    return Promise.resolve(false);
  }

  const messages = incomingMessages.filter(
    (message) =>
      message.conversationId === conversationId &&
      (parentId === null || message.parentId === parentId),
  );

  if (incomingMessages.length > 0 && messages.length === 0) {
    return Promise.resolve(false);
  }

  const queryKey =
    parentId === null
      ? getMessageHistoryQueryKey(conversationId)
      : getThreadHistoryQueryKey(conversationId, parentId);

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

    const rootHistoryError = queryClient.getQueryState(
      getMessageHistoryQueryKey(conversationId),
    )?.error;

    if (
      isConversationAccessError(error) ||
      isConversationAccessError(rootHistoryError)
    ) {
      return false;
    }

    let applied = false;
    let needsSummaryRefresh = false;

    queryClient.setQueryData<MessageHistoryData>(queryKey, (history) => {
      if (!history || history.pages.length === 0) {
        return undefined;
      }

      const historyMessages =
        parentId === null
          ? messagesToApply.filter((message) => message.parentId === null)
          : messagesToApply;

      const mergedHistory = mergeHistoryMessages(history, historyMessages);

      const updatedHistory =
        parentId === null
          ? updateThreadSummaries(history, mergedHistory, messagesToApply)
          : mergedHistory;

      needsSummaryRefresh =
        parentId === null &&
        updatedHistory.pages.some(
          (page) => page.threadSummaryNeedsRefresh === true,
        );

      applied = true;

      return updatedHistory === history ? undefined : updatedHistory;
    });

    if (
      needsSummaryRefresh &&
      query !== undefined &&
      !query.state.isInvalidated &&
      queryCache.find({ queryKey, exact: true }) === query
    ) {
      void queryClient.invalidateQueries(
        {
          queryKey,
          exact: true,
          refetchType: "active",
        },
        {
          cancelRefetch: false,
        },
      );
    }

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

export { mergeHistoryMessages, updateMessageHistoryScope };
export type { MessageHistoryData };
