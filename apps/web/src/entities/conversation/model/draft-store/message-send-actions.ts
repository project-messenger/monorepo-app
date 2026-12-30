import { getMessageScopeKey } from "../message-scope-key";

import type {
  DirectMessageDraftStore,
  MessageSendActions,
} from "./draft-store.types";

/** Управляет жизненным циклом отправки сообщений и ответов. */
function createMessageSendActions(
  set: (state: Partial<DirectMessageDraftStore>) => void,
  get: () => DirectMessageDraftStore,
): MessageSendActions {
  return {
    startSend: (userId, payload) => {
      const state = get();
      const scopeKey = getMessageScopeKey(
        payload.conversationId,
        payload.parentId,
      );

      if (
        !state.isInitialized ||
        state.userId !== userId ||
        state.pendingMessages[scopeKey]
      ) {
        return false;
      }

      set({
        pendingMessages: {
          ...state.pendingMessages,
          [scopeKey]: {
            payload,
            clearDraftOnSuccess: true,
          },
        },
        sendStates: {
          ...state.sendStates,
          [scopeKey]: { status: "sending" },
        },
      });

      return true;
    },
    startRetry: (userId, conversationId, parentId) => {
      const state = get();
      const scopeKey = getMessageScopeKey(conversationId, parentId);
      const pendingMessage = state.pendingMessages[scopeKey];

      if (
        !state.isInitialized ||
        state.userId !== userId ||
        !pendingMessage ||
        state.sendStates[scopeKey]?.status === "sending"
      ) {
        return undefined;
      }

      set({
        sendStates: {
          ...state.sendStates,
          [scopeKey]: { status: "sending" },
        },
      });

      return pendingMessage.payload;
    },
    discardPendingSend: (userId, conversationId, parentId) => {
      const state = get();
      const scopeKey = getMessageScopeKey(conversationId, parentId);

      if (
        !state.isInitialized ||
        state.userId !== userId ||
        !state.pendingMessages[scopeKey] ||
        state.sendStates[scopeKey]?.status === "sending"
      ) {
        return;
      }

      const pendingMessages = { ...state.pendingMessages };
      const sendStates = { ...state.sendStates };

      delete pendingMessages[scopeKey];
      delete sendStates[scopeKey];

      set({ pendingMessages, sendStates });
    },
    finishSend: (userId, payload, result) => {
      const state = get();
      const { conversationId, parentId, clientId } = payload;
      const scopeKey = getMessageScopeKey(conversationId, parentId);
      const pendingMessage = state.pendingMessages[scopeKey];

      if (
        !state.isInitialized ||
        state.userId !== userId ||
        pendingMessage?.payload.clientId !== clientId
      ) {
        return;
      }

      const drafts = { ...state.drafts };
      const pendingMessages = { ...state.pendingMessages };
      const sendStates = { ...state.sendStates };

      if (result.status === "sent") {
        if (pendingMessage.clearDraftOnSuccess) {
          delete drafts[scopeKey];
        }

        delete pendingMessages[scopeKey];
        delete sendStates[scopeKey];
      } else {
        sendStates[scopeKey] = result;

        if (result.status === "failed" && result.reason !== "not_found") {
          delete pendingMessages[scopeKey];
        }
      }

      set({ drafts, pendingMessages, sendStates });
    },
    confirmPendingMessages: (userId, messages) => {
      const state = get();

      if (!state.isInitialized || state.userId !== userId) {
        return;
      }

      for (const message of messages) {
        if (message.userId !== userId) {
          continue;
        }

        const scopeKey = getMessageScopeKey(
          message.conversationId,
          message.parentId,
        );

        const payload = get().pendingMessages[scopeKey]?.payload;

        if (
          !payload ||
          payload.clientId !== message.clientId ||
          payload.conversationId !== message.conversationId ||
          (payload.parentId ?? null) !== message.parentId
        ) {
          continue;
        }

        get().finishSend(userId, payload, { status: "sent" });
      }
    },
  };
}

export { createMessageSendActions };
