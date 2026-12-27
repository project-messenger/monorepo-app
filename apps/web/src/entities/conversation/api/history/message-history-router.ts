import type { Message } from "@app/shared";
import type { QueryClient } from "@tanstack/react-query";

import { updateMessageHistoryScope } from "./message-history-cache";

/** Распределяет сообщения по основной истории и историям веток. */
async function updateMessageHistory(
  queryClient: QueryClient,
  conversationId: string,
  incomingMessages: readonly Message[],
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  if (!isCurrent()) {
    return false;
  }

  const messages = incomingMessages.filter(
    (message) => message.conversationId === conversationId,
  );

  if (incomingMessages.length > 0 && messages.length === 0) {
    return false;
  }

  const rootMessages: Message[] = [];
  const repliesByParent = new Map<string, Message[]>();

  for (const message of messages) {
    if (message.parentId === null) {
      rootMessages.push(message);
      continue;
    }

    const replies = repliesByParent.get(message.parentId) ?? [];

    replies.push(message);
    repliesByParent.set(message.parentId, replies);
  }

  const rootUpdate = updateMessageHistoryScope(
    queryClient,
    conversationId,
    null,
    rootMessages,
    isCurrent,
  );

  const threadUpdates = Array.from(repliesByParent, ([parentId, replies]) =>
    updateMessageHistoryScope(
      queryClient,
      conversationId,
      parentId,
      replies,
      isCurrent,
    ),
  );

  const [rootApplied] = await Promise.all([rootUpdate, ...threadUpdates]);

  return rootApplied;
}

export { updateMessageHistory };
