"use client";

import { MessageTextSchema, type SendMessagePayload } from "@app/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import {
  refreshDirectMessagesLists,
  sendMessage,
  type SendMessageResult,
  useDirectMessageDraftStore,
} from "@/entities/conversation";
import { sessionQueryKey, type MessagePage, type User } from "@/shared/api";
import { useConnectionStore } from "@/shared/realtime";

import { getMessageTextValidationError } from "../errors/error-messages";

/** Управляет полем ввода и отправкой сообщения в личной переписке. */
function useDirectMessageComposer(
  userId: string | undefined,
  conversationId: string,
  canWrite: boolean,
  historyPages?: readonly MessagePage[],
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

  const canTransmit =
    isReady && canWrite && connectionStatus === "connected" && !isSending;

  const canSend = canTransmit && validation.success && !pendingMessage;

  const canRetry = canTransmit && !!pendingMessage;
  const canDiscard = isReady && !!pendingMessage && !isSending;

  useEffect(() => {
    if (!userId || !pendingMessage || !historyPages) {
      return;
    }

    if (queryClient.getQueryData<User | null>(sessionQueryKey)?.id !== userId) {
      return;
    }

    const { payload } = pendingMessage;

    const isConfirmed = historyPages.some((page) =>
      page.messages.some(
        (message) =>
          message.clientId === payload.clientId &&
          message.userId === userId &&
          message.conversationId === payload.conversationId,
      ),
    );

    if (isConfirmed) {
      useDirectMessageDraftStore
        .getState()
        .finishSend(userId, payload, { status: "sent" });
    }
  }, [historyPages, pendingMessage, queryClient, userId]);

  function handleDraftChange(text: string) {
    if (userId && isReady && canWrite) {
      setDraft(userId, conversationId, text);
    }
  }

  function isConnectionAvailable(ownerId: string) {
    return (
      queryClient.getQueryData<User | null>(sessionQueryKey)?.id === ownerId &&
      useConnectionStore.getState().status === "connected"
    );
  }

  async function sendPayload(ownerId: string, payload: SendMessagePayload) {
    let result: SendMessageResult;

    try {
      result = await sendMessage(queryClient, payload);
    } catch {
      result = {
        status: "retry",
        reason: "ack_failed",
      };
    }

    if (
      queryClient.getQueryData<User | null>(sessionQueryKey)?.id === ownerId
    ) {
      useDirectMessageDraftStore
        .getState()
        .finishSend(ownerId, payload, result);

      if (
        result.status === "failed" &&
        (result.reason === "read_only" || result.reason === "not_found")
      ) {
        refreshDirectMessagesLists(
          queryClient,
          () =>
            queryClient.getQueryData<User | null>(sessionQueryKey)?.id ===
            ownerId,
        );
      }
    }
  }

  async function handleSend() {
    if (!userId || !canSend || !isConnectionAvailable(userId)) {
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
    await sendPayload(userId, payload);
  }

  async function handleRetry() {
    if (!userId || !canRetry || !isConnectionAvailable(userId)) {
      return;
    }

    const payload = useDirectMessageDraftStore
      .getState()
      .startRetry(userId, conversationId);

    if (!payload) {
      return;
    }

    await sendPayload(userId, payload);
  }

  function handleDiscard() {
    if (
      !userId ||
      !canDiscard ||
      queryClient.getQueryData<User | null>(sessionQueryKey)?.id !== userId
    ) {
      return;
    }

    useDirectMessageDraftStore
      .getState()
      .discardPendingSend(userId, conversationId);
  }

  return {
    draft,
    isReady,
    isSending,
    canSend,
    canRetry,
    canDiscard,
    sendState,
    pendingMessage,
    validationError,
    handleDraftChange,
    handleSend,
    handleRetry,
    handleDiscard,
  };
}

export { useDirectMessageComposer };
