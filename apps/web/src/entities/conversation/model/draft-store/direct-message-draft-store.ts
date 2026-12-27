"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { getMessageScopeKey } from "../message-scope-key";

import type { DirectMessageDraftStore } from "./draft-store.types";
import { createMessageSendActions } from "./message-send-actions";

/** Хранилище черновиков и незавершённых отправок личных переписок. */
const useDirectMessageDraftStore = create<DirectMessageDraftStore>()(
  persist(
    (set, get) => ({
      userId: null,
      drafts: {},
      pendingMessages: {},
      sendStates: {},
      isInitialized: false,

      setUser: (userId) => {
        if (get().userId === userId) {
          set({ isInitialized: true });
          return;
        }

        set({
          userId,
          drafts: {},
          pendingMessages: {},
          sendStates: {},
          isInitialized: true,
        });
      },

      setDraft: (userId, conversationId, text, parentId) => {
        const state = get();
        const scopeKey = getMessageScopeKey(conversationId, parentId);

        if (
          !state.isInitialized ||
          state.userId !== userId ||
          state.sendStates[scopeKey]?.status === "sending"
        ) {
          return;
        }

        if ((state.drafts[scopeKey] ?? "") === text) {
          return;
        }

        const drafts = { ...state.drafts };
        const pendingMessage = state.pendingMessages[scopeKey];

        if (text === "") {
          delete drafts[scopeKey];
        } else {
          drafts[scopeKey] = text;
        }

        if (pendingMessage?.clearDraftOnSuccess) {
          set({
            drafts,
            pendingMessages: {
              ...state.pendingMessages,
              [scopeKey]: {
                ...pendingMessage,
                clearDraftOnSuccess: false,
              },
            },
          });

          return;
        }

        set({ drafts });
      },

      ...createMessageSendActions(set, get),
    }),
    {
      name: "direct-message-drafts",
      storage: createJSONStorage(() => sessionStorage),
      skipHydration: true,
      partialize: (state) => ({
        userId: state.userId,
        drafts: state.drafts,
        pendingMessages: state.pendingMessages,
      }),
    },
  ),
);

export { useDirectMessageDraftStore };
