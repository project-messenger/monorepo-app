"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import type { SendMessagePayload } from "@app/shared";

import type { SendMessageResult } from "../api/send/send-message";

type PendingDirectMessage = {
  payload: SendMessagePayload;
  clearDraftOnSuccess: boolean;
};

type SendState =
  { status: "sending" } | Exclude<SendMessageResult, { status: "sent" }>;

type DirectMessageDraftStore = {
  userId: string | null;
  drafts: Record<string, string>;
  pendingMessages: Record<string, PendingDirectMessage>;
  sendStates: Record<string, SendState>;
  isInitialized: boolean;
  setUser: (userId: string | null) => void;
  setDraft: (userId: string, conversationId: string, text: string) => void;
  startSend: (userId: string, payload: SendMessagePayload) => boolean;
  startRetry: (
    userId: string,
    conversationId: string,
  ) => SendMessagePayload | undefined;
  discardPendingSend: (userId: string, conversationId: string) => void;
  finishSend: (
    userId: string,
    payload: SendMessagePayload,
    result: { status: "sent" } | Exclude<SendState, { status: "sending" }>,
  ) => void;
};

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

      setDraft: (userId, conversationId, text) => {
        const state = get();

        if (
          !state.isInitialized ||
          state.userId !== userId ||
          state.sendStates[conversationId]?.status === "sending"
        ) {
          return;
        }

        if ((state.drafts[conversationId] ?? "") === text) {
          return;
        }

        const drafts = { ...state.drafts };
        const pendingMessages = { ...state.pendingMessages };
        const pendingMessage = pendingMessages[conversationId];

        if (text === "") {
          delete drafts[conversationId];
        } else {
          drafts[conversationId] = text;
        }

        if (pendingMessage) {
          pendingMessages[conversationId] = {
            ...pendingMessage,
            clearDraftOnSuccess: false,
          };
        }

        set({ drafts, pendingMessages });
      },

      startSend: (userId, payload) => {
        const state = get();
        const { conversationId } = payload;

        if (
          !state.isInitialized ||
          state.userId !== userId ||
          state.pendingMessages[conversationId]
        ) {
          return false;
        }

        set({
          pendingMessages: {
            ...state.pendingMessages,
            [conversationId]: {
              payload,
              clearDraftOnSuccess: true,
            },
          },
          sendStates: {
            ...state.sendStates,
            [conversationId]: { status: "sending" },
          },
        });

        return true;
      },

      startRetry: (userId, conversationId) => {
        const state = get();
        const pendingMessage = state.pendingMessages[conversationId];

        if (
          !state.isInitialized ||
          state.userId !== userId ||
          !pendingMessage ||
          state.sendStates[conversationId]?.status === "sending"
        ) {
          return undefined;
        }

        set({
          sendStates: {
            ...state.sendStates,
            [conversationId]: { status: "sending" },
          },
        });

        return pendingMessage.payload;
      },
      discardPendingSend: (userId, conversationId) => {
        const state = get();
        if (
          !state.isInitialized ||
          state.userId !== userId ||
          !state.pendingMessages[conversationId] ||
          state.sendStates[conversationId]?.status === "sending"
        ) {
          return;
        }
        const pendingMessages = { ...state.pendingMessages };
        const sendStates = { ...state.sendStates };
        delete pendingMessages[conversationId];
        delete sendStates[conversationId];
        set({ pendingMessages, sendStates });
      },
      finishSend: (userId, payload, result) => {
        const state = get();
        const { conversationId, clientId } = payload;
        const pendingMessage = state.pendingMessages[conversationId];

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
            delete drafts[conversationId];
          }

          delete pendingMessages[conversationId];
          delete sendStates[conversationId];
        } else {
          sendStates[conversationId] = result;

          if (result.status === "failed" && result.reason !== "not_found") {
            delete pendingMessages[conversationId];
          }
        }

        set({ drafts, pendingMessages, sendStates });
      },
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
