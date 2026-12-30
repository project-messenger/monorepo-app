import type { Query, QueryClient } from "@tanstack/react-query";

import {
  subscribeMessageChanges,
  updateMessageHistory,
  refreshConversationHistories,
  removeThreadHistories,
  type MessageHistoryData,
  isConversationAccessError,
  reconcileDirectMessagesAccess,
  recheckConversationAccess,
} from "@/entities/conversation";
import type { RealtimeSocket } from "@/shared/realtime";

import { syncConversationMessages } from "../transport/message-sync";
import {
  confirmMessageChanges,
  registerMessageChange,
} from "../cursor/message-sync-cursor";

import {
  createConversationSyncState,
  updateSyncSnapshot,
  clearTimer,
  scheduleSync,
  pauseSync,
  type ConversationSyncState,
} from "./message-sync-state";

const GAP_TIMEOUT_MS = 1_500;
const SYNC_RETRY_DELAY_MS = 3_000;

type MessageSyncManagerOptions = {
  socket: RealtimeSocket;
  queryClient: QueryClient;
  isCurrentSession: () => boolean;
};

/** Управляет синхронизацией открытых переписок. */
function createMessageSyncManager(options: MessageSyncManagerOptions) {
  const { socket, queryClient, isCurrentSession } = options;

  const queryCache = queryClient.getQueryCache();
  const states = new Map<Query, ConversationSyncState>();

  let connected = false;
  let disposed = false;

  function removeState(query: Query) {
    const state = states.get(query);

    if (state) {
      pauseSync(state);

      states.delete(query);
    }
  }
  function canSync(state: ConversationSyncState) {
    return (
      !disposed &&
      connected &&
      socket.connected &&
      isCurrentSession() &&
      states.get(state.query) === state &&
      state.query.isActive()
    );
  }

  function reconcile(state: ConversationSyncState) {
    if (!canSync(state) || state.operation !== undefined || state.blocked) {
      return;
    }

    if (
      state.needsSync ||
      state.cursor.lastChangeSeq < state.snapshotChangeSeq
    ) {
      if (state.timer === undefined) {
        void synchronize(state);
      }

      return;
    }

    if (state.cursor.pendingChangeSeqs.size > 0) {
      scheduleSync(state, GAP_TIMEOUT_MS, synchronize);
    } else {
      clearTimer(state);
    }
  }

  async function synchronize(state: ConversationSyncState) {
    if (!canSync(state) || state.operation !== undefined || state.blocked) {
      return;
    }

    clearTimer(state);

    const operation = Symbol("message-sync");

    state.operation = operation;
    state.needsSync = false;

    function isCurrent() {
      return canSync(state) && state.operation === operation;
    }

    try {
      const result = await syncConversationMessages({
        socket,
        conversationId: state.conversationId,
        afterChangeSeq: state.cursor.lastChangeSeq.toString(),
        isCurrent,
        applyMessages: (messages) =>
          updateMessageHistory(
            queryClient,
            state.conversationId,
            messages,
            isCurrent,
          ),
      });

      if (!isCurrent()) {
        return;
      }

      switch (result.status) {
        case "synced":
          confirmMessageChanges(state.cursor, result.lastChangeSeq);

          await refreshConversationHistories(
            queryClient,
            state.conversationId,
            result.lastChangeSeq,
            isCurrent,
          );

          if (!isCurrent()) {
            return;
          }

          state.operation = undefined;

          reconcile(state);
          break;

        case "retry":
        case "cancelled":
          state.operation = undefined;
          state.needsSync = true;

          scheduleSync(state, SYNC_RETRY_DELAY_MS, synchronize);
          break;

        case "failed":
          state.operation = undefined;
          state.blocked = true;

          if (result.reason === "not_found") {
            void queryClient.invalidateQueries({
              queryKey: state.query.queryKey,
              exact: true,
            });
          }

          break;
      }
    } catch (error) {
      if (!isCurrent()) {
        return;
      }

      state.operation = undefined;
      state.blocked = true;

      console.error("Ошибка синхронизации сообщений", error);
    }
  }

  function reconcileQuery(query: Query) {
    const conversationId = query.meta?.messageHistoryConversationId;
    const error = query.state.error;

    const hasAccessError = isConversationAccessError(error);

    if (typeof conversationId !== "string") {
      removeState(query);
      return;
    }

    if (hasAccessError) {
      removeState(query);
      removeThreadHistories(queryClient, conversationId);
      return;
    }

    const history = queryClient.getQueryData<MessageHistoryData>(
      query.queryKey,
    );

    const latestPage = history?.pages[0];

    if (!history || !latestPage) {
      removeState(query);
      return;
    }

    let state = states.get(query);

    // Сохраняем курсор закрытой переписки, пока существует её кэш.
    if (!query.isActive()) {
      if (state) {
        pauseSync(state);
        state.blocked = false;
      }

      return;
    }

    if (!state) {
      state = createConversationSyncState(
        query,
        conversationId,
        history,
        latestPage.lastChangeSeq,
      );

      states.set(query, state);
    } else {
      updateSyncSnapshot(state, latestPage.lastChangeSeq);
    }

    reconcile(state);
  }

  const unsubscribeMessageChanges = subscribeMessageChanges(
    queryClient,
    (conversationId, changeSeqs) => {
      if (disposed || !isCurrentSession()) {
        return;
      }

      for (const state of states.values()) {
        if (state.conversationId !== conversationId) {
          continue;
        }

        for (const changeSeq of changeSeqs) {
          registerMessageChange(state.cursor, changeSeq);
        }

        reconcile(state);
      }
    },
  );

  const unsubscribe = queryCache.subscribe((event) => {
    switch (event.type) {
      case "removed":
        removeState(event.query);
        break;

      case "updated":
        reconcileDirectMessagesAccess(queryClient, event.query);
        reconcileQuery(event.query);

        if (event.action.type === "error" && isCurrentSession()) {
          recheckConversationAccess(queryClient, event.query);
        }

        break;
      case "observerAdded":
      case "observerRemoved":
      case "observerOptionsUpdated":
        reconcileQuery(event.query);
        break;
    }
  });

  function onConnect() {
    if (disposed || connected) {
      return;
    }

    connected = true;

    for (const state of states.values()) {
      state.needsSync = true;
      state.blocked = false;
    }

    for (const query of queryCache.findAll({ type: "active" })) {
      reconcileQuery(query);
    }
  }

  function onDisconnect() {
    connected = false;

    for (const state of states.values()) {
      pauseSync(state);
    }
  }

  function dispose() {
    disposed = true;

    onDisconnect();
    unsubscribe();
    unsubscribeMessageChanges();
    states.clear();
  }

  return {
    onConnect,
    onDisconnect,
    dispose,
    removeState,
  };
}

export { createMessageSyncManager };
