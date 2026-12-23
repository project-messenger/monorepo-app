import type { Query, QueryClient } from "@tanstack/react-query";

import {
  updateMessageHistory,
  type MessageHistoryData,
} from "@/entities/conversation";
import { ApiError } from "@/shared/api";
import type { RealtimeSocket } from "@/shared/realtime";

import { syncConversationMessages } from "./message-sync";
import {
  confirmMessageChanges,
  createMessageSyncCursor,
  registerMessageChange,
  type MessageSyncCursor,
} from "./message-sync-cursor";

const GAP_TIMEOUT_MS = 1_500;
const SYNC_RETRY_DELAY_MS = 3_000;

type MessageSyncManagerOptions = {
  socket: RealtimeSocket;
  queryClient: QueryClient;
  isCurrentSession: () => boolean;
};

type ConversationSyncState = {
  query: Query;
  conversationId: string;
  cursor: MessageSyncCursor;
  lastHistory?: MessageHistoryData;
  timer?: ReturnType<typeof setTimeout>;
  operation?: symbol;
  needsSync: boolean;
  blocked: boolean;
};

/** Управляет синхронизацией открытых переписок. */
function createMessageSyncManager(options: MessageSyncManagerOptions) {
  const { socket, queryClient, isCurrentSession } = options;

  const queryCache = queryClient.getQueryCache();
  const states = new Map<Query, ConversationSyncState>();

  let connected = false;
  let disposed = false;

  function clearTimer(state: ConversationSyncState) {
    clearTimeout(state.timer);
    state.timer = undefined;
  }

  function removeState(query: Query) {
    const state = states.get(query);

    if (state) {
      clearTimer(state);
      state.operation = undefined;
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

  function scheduleSync(state: ConversationSyncState, delay: number) {
    if (state.timer !== undefined) {
      return;
    }

    state.timer = setTimeout(() => {
      state.timer = undefined;

      void synchronize(state);
    }, delay);
  }

  function reconcile(state: ConversationSyncState) {
    if (!canSync(state) || state.operation !== undefined || state.blocked) {
      return;
    }

    if (state.needsSync) {
      if (state.timer === undefined) {
        void synchronize(state);
      }

      return;
    }

    if (state.cursor.pendingChangeSeqs.size > 0) {
      scheduleSync(state, GAP_TIMEOUT_MS);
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

      state.operation = undefined;

      switch (result.status) {
        case "synced":
          confirmMessageChanges(state.cursor, result.lastChangeSeq);

          reconcile(state);
          break;

        case "retry":
        case "cancelled":
          state.needsSync = true;

          scheduleSync(state, SYNC_RETRY_DELAY_MS);
          break;

        case "failed":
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

    const hasAccessError =
      error instanceof ApiError &&
      (error.status === 401 || error.status === 404);

    if (
      typeof conversationId !== "string" ||
      !query.isActive() ||
      hasAccessError
    ) {
      removeState(query);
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

    if (!state) {
      state = {
        query,
        conversationId,
        cursor: createMessageSyncCursor(latestPage.lastChangeSeq),
        needsSync: true,
        blocked: false,
      };

      states.set(query, state);
    }

    if (state.lastHistory !== history) {
      state.lastHistory = history;

      confirmMessageChanges(state.cursor, latestPage.lastChangeSeq);

      for (const page of history.pages) {
        for (const message of page.messages) {
          registerMessageChange(state.cursor, message.changeSeq);
        }
      }
    }

    reconcile(state);
  }

  const unsubscribe = queryCache.subscribe((event) => {
    switch (event.type) {
      case "removed":
        removeState(event.query);
        break;

      case "updated":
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
      clearTimer(state);

      state.operation = undefined;
      state.needsSync = true;
    }
  }

  function dispose() {
    disposed = true;

    onDisconnect();
    unsubscribe();
    states.clear();
  }

  return {
    onConnect,
    onDisconnect,
    dispose,
  };
}

export { createMessageSyncManager };
