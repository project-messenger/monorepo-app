import type { Seq } from "@app/shared";
import type { QueryClient } from "@tanstack/react-query";

type MessageChangesListener = (
  conversationId: string,
  changeSeqs: readonly Seq[],
) => void;

const listenersByClient = new WeakMap<
  QueryClient,
  Set<MessageChangesListener>
>();

/** Подписывает менеджер синхронизации на обработанные изменения. */
function subscribeMessageChanges(
  queryClient: QueryClient,
  listener: MessageChangesListener,
): () => void {
  const listeners =
    listenersByClient.get(queryClient) ?? new Set<MessageChangesListener>();

  listeners.add(listener);
  listenersByClient.set(queryClient, listeners);

  return () => {
    listeners.delete(listener);

    if (listeners.size === 0) {
      listenersByClient.delete(queryClient);
    }
  };
}

/** Передаёт номера обработанных изменений подписчикам. */
function notifyMessageChanges(
  queryClient: QueryClient,
  conversationId: string,
  changeSeqs: readonly Seq[],
): void {
  if (changeSeqs.length === 0) {
    return;
  }

  for (const listener of listenersByClient.get(queryClient) ?? []) {
    listener(conversationId, changeSeqs);
  }
}

export { subscribeMessageChanges, notifyMessageChanges };
