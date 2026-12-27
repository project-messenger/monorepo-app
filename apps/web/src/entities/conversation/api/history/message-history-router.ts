import type { Message } from "@app/shared";
import type { QueryClient } from "@tanstack/react-query";

import { sessionQueryKey, type User } from "@/shared/api";

import { useDirectMessageDraftStore } from "../../model/draft-store/direct-message-draft-store";
import { updateDirectMessagesCache } from "../direct-messages/direct-messages-cache";
import { updateMessageHistoryScope } from "./message-history-cache";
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

export { applyMessageChanges, updateMessageHistory };
