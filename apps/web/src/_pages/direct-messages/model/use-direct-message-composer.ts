"use client";

import { MessageTextSchema, type SendMessagePayload } from "@app/shared";
import { useQueryClient } from "@tanstack/react-query";

import {
  sendMessage,
  type SendMessageResult,
  useDirectMessageDraftStore,
} from "@/entities/conversation";
import { sessionQueryKey, type User } from "@/shared/api";
import { useConnectionStore } from "@/shared/realtime";

import { getMessageTextValidationError } from "./error-messages";

/** Управляет полем ввода и отправкой сообщения в личной переписке. */
function useDirectMessageComposer(
  userId: string | undefined,
  conversationId: string,
  canWrite: boolean,
) {
  const queryClient = useQueryClient();

  const connectionStatus = useConnectionStore((state) => state.status);

  const isReady = useDirectMessageDraftStore(
    (state) => state.isInitialized && state.userId === userId,
  );

  const draft = useDirectMessageDraftStore((state) =>
    state.isInitialized && state.userId === userId
      ? (state.drafts[conversationId] ?? "")
      : "",
  );

  const pendingMessage = useDirectMessageDraftStore((state) =>
    state.isInitialized && state.userId === userId
      ? state.pendingMessages[conversationId]
      : undefined,
  );

  const sendState = useDirectMessageDraftStore((state) =>
    state.isInitialized && state.userId === userId
      ? state.sendStates[conversationId]
      : undefined,
  );

  const isSending = sendState?.status === "sending";

  const setDraft = useDirectMessageDraftStore((state) => state.setDraft);

  const validation = MessageTextSchema.safeParse(draft);

  const validationError = validation.success
    ? undefined
    : getMessageTextValidationError(validation.error);

  const canSend =
    isReady &&
    canWrite &&
    connectionStatus === "connected" &&
    validation.success &&
    !pendingMessage &&
    !isSending;

  function handleDraftChange(text: string) {
    if (userId && isReady && canWrite) {
      setDraft(userId, conversationId, text);
    }
  }

  async function handleSend() {
    if (!userId || !canSend) {
      return;
    }

    const currentUser = queryClient.getQueryData<User | null>(sessionQueryKey);

    if (
      currentUser?.id !== userId ||
      useConnectionStore.getState().status !== "connected"
    ) {
      return;
    }

    const state = useDirectMessageDraftStore.getState();

    if (!state.isInitialized || state.userId !== userId) {
      return;
    }

    const validation = MessageTextSchema.safeParse(
      state.drafts[conversationId] ?? "",
    );

    if (!validation.success) {
      return;
    }

    const payload: SendMessagePayload = {
      conversationId,
      clientId: crypto.randomUUID(),
      text: validation.data,
    };

    if (!state.startSend(userId, payload)) {
      return;
    }

    let result: SendMessageResult;

    try {
      result = await sendMessage(queryClient, payload);
    } catch {
      result = {
        status: "retry",
        reason: "ack_failed",
      };
    }

    if (queryClient.getQueryData<User | null>(sessionQueryKey)?.id === userId) {
      useDirectMessageDraftStore.getState().finishSend(userId, payload, result);
    }
  }

  return {
    draft,
    isReady,
    isSending,
    canSend,
    validationError,
    handleDraftChange,
    handleSend,
  };
}

export { useDirectMessageComposer };
