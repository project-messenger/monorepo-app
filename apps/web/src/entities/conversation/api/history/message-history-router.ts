import type { Message, Seq } from "@app/shared";
import type { Query, QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

import { useDirectMessageDraftStore } from "../../model/draft-store/direct-message-draft-store";
import { updateDirectMessagesCache } from "../direct-messages/direct-messages-cache";
import {
  updateMessageHistoryScope,
  type MessageHistoryData,
} from "./message-history-cache";
import { notifyMessageChanges } from "./message-change-events";

type MessageHistoryUpdates = {
  rootUpdate: Promise<boolean>;
  threadUpdates: Map<string, Promise<boolean>>;
  completion: Promise<boolean>;
};

/** Обрабатывает полученные изменения независимо от их источника. */
function applyMessageChanges(
  queryClient: QueryClient,
  conversationId: string,
  incomingMessages: readonly Message[],
  isCurrent: () => boolean = () => true,
): MessageHistoryUpdates {
  if (!isCurrent()) {
    const skipped = Promise.resolve(false);

    return {
      rootUpdate: skipped,
      threadUpdates: new Map(),
      completion: skipped,
    };
  }

  const messages = incomingMessages.filter(
    (message) => message.conversationId === conversationId,
  );

  if (incomingMessages.length > 0 && messages.length === 0) {
    const skipped = Promise.resolve(false);

    return {
      rootUpdate: skipped,
      threadUpdates: new Map(),
      completion: skipped,
    };
  }

  const currentUser = queryClient.getQueryData<User | null>(sessionQueryKey);

  if (currentUser) {
    useDirectMessageDraftStore
      .getState()
      .confirmPendingMessages(currentUser.id, messages);
  }

  const repliesByParent = new Map<string, Message[]>();

  let latestMessage: Message | undefined;

  for (const message of messages) {
    if (
      !latestMessage ||
      BigInt(message.changeSeq) > BigInt(latestMessage.changeSeq)
    ) {
      latestMessage = message;
    }

    if (message.parentId === null) {
      continue;
    }

    const replies = repliesByParent.get(message.parentId) ?? [];

    replies.push(message);
    repliesByParent.set(message.parentId, replies);
  }

  if (latestMessage) {
    try {
      updateDirectMessagesCache(queryClient, latestMessage, isCurrent);
    } catch (error) {
      console.error("Не удалось обновить список личных переписок", error);
    }
  }

  const rootUpdate = updateMessageHistoryScope(
    queryClient,
    conversationId,
    null,
    messages,
    isCurrent,
  );

  const threadUpdates = new Map(
    Array.from(
      repliesByParent,
      ([parentId, replies]) =>
        [
          parentId,
          updateMessageHistoryScope(
            queryClient,
            conversationId,
            parentId,
            replies,
            isCurrent,
          ),
        ] as const,
    ),
  );

  const completion = Promise.all([rootUpdate, ...threadUpdates.values()]).then(
    ([rootApplied]) => {
      if (rootApplied && isCurrent()) {
        notifyMessageChanges(
          queryClient,
          conversationId,
          messages.map((message) => message.changeSeq),
        );
      }

      return rootApplied;
    },
  );

  return { rootUpdate, threadUpdates, completion };
}

/** Обновляет истории переписки для входящих событий и синхронизации. */
async function updateMessageHistory(
  queryClient: QueryClient,
  conversationId: string,
  incomingMessages: readonly Message[],
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  const { completion } = applyMessageChanges(
    queryClient,
    conversationId,
    incomingMessages,
    isCurrent,
  );

  return completion;
}

/** Согласует кэшированные истории с сервером после синхронизации. */
async function refreshConversationHistories(
  queryClient: QueryClient,
  conversationId: string,
  lastChangeSeq: Seq,
  isCurrent: () => boolean,
): Promise<void> {
  if (!isCurrent()) {
    return;
  }

  const shouldRefresh = (query: Query): boolean => {
    const isRootHistory =
      query.meta?.messageHistoryConversationId === conversationId;

    const isThreadHistory =
      query.meta?.threadHistoryConversationId === conversationId;

    if (!isRootHistory && !isThreadHistory) {
      return false;
    }

    const history = queryClient.getQueryData<MessageHistoryData>(
      query.queryKey,
    );

    if (!history?.pages.length) {
      return false;
    }

    if (isRootHistory) {
      return (
        query.isActive() &&
        history.pages.some(
          (page) =>
            page.threadSummaryNeedsRefresh === true ||
            Object.values(page.threadSummaryStates ?? {}).some(
              (state) => state !== null && state.replies.length > 0,
            ),
        )
      );
    }

    return history.pages.some(
      (page) => BigInt(page.lastChangeSeq) < BigInt(lastChangeSeq),
    );
  };

  function removeStaleInactiveHistories() {
    queryClient.removeQueries({
      predicate: shouldRefresh,
      type: "inactive",
    });
  }

  // Удаляем устаревшие кэши закрытых веток без HTTP-запросов.
  removeStaleInactiveHistories();

  if (!isCurrent()) {
    return;
  }

  // Обновляем только активные истории.
  await queryClient.invalidateQueries(
    {
      predicate: shouldRefresh,
      type: "active",
      refetchType: "active",
    },
    {
      cancelRefetch: true,
    },
  );

  // Учитываем ветки, закрытые во время обновления активных историй.
  if (isCurrent()) {
    removeStaleInactiveHistories();
  }
}

/** Удаляет кэш всех веток указанной переписки. */
function removeThreadHistories(
  queryClient: QueryClient,
  conversationId: string,
): void {
  queryClient.removeQueries({
    predicate: (query) =>
      query.meta?.threadHistoryConversationId === conversationId,
  });
}

export {
  applyMessageChanges,
  updateMessageHistory,
  refreshConversationHistories,
  removeThreadHistories,
};
