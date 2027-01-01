"use client";

import { MessageTextSchema, type SendMessagePayload } from "@app/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import {
  refreshDirectMessagesLists,
  sendMessage,
  useTyping,
  type SendMessageResult,
  useDirectMessageDraftStore,
} from "@/entities/conversation";
import { sessionQueryKey, type MessagePage, type User } from "@/shared/api";
import { useConnectionStore } from "@/shared/realtime";

import { useMessageDraft } from "../use-message-draft";

/** Управляет полем ввода и отправкой сообщения в переписке или ветке. */
function useDirectMessageComposer(
  userId: string | undefined,
  conversationId: string,
  canWrite: boolean,
  historyPages?: readonly MessagePage[],
  parentId?: string,
) {
  const queryClient = useQueryClient();

  const connectionStatus = useConnectionStore((state) => state.status);

  const {
    scopeKey,
    draft,
    isReady,
    isSending,
    isValid,
    pendingMessage,
    sendState,
    validationError,
    handleDraftChange: updateDraft,
  } = useMessageDraft({
    userId,
    conversationId,
    canWrite,
    parentId,
  });

  const { handleTypingInput, stopTyping } = useTyping({
    userId,
    conversationId,
    parentId,
    enabled: isReady && canWrite && !isSending,
  });

  const hasLoadedHistory = (historyPages?.length ?? 0) > 0;

  const canTransmit =
    isReady &&
    canWrite &&
    hasLoadedHistory &&
    connectionStatus === "connected" &&
    !isSending;

  const canSend = canTransmit && isValid && !pendingMessage;

  const canRetry = canTransmit && !!pendingMessage;
  const canDiscard = isReady && !!pendingMessage && !isSending;

  useEffect(() => {
    if (!userId || !pendingMessage || !historyPages) {
      return;
    }

    if (queryClient.getQueryData<User | null>(sessionQueryKey)?.id !== userId) {
      return;
    }

    useDirectMessageDraftStore.getState().confirmPendingMessages(
      userId,
      historyPages.flatMap((page) => page.messages),
    );
  }, [historyPages, pendingMessage, queryClient, userId]);

  function handleDraftChange(text: string) {
    updateDraft(text);
    handleTypingInput(text);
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
      state.drafts[scopeKey] ?? "",
    );

    if (!validation.success) {
      return;
    }

    const payload: SendMessagePayload = {
      conversationId,
      clientId: crypto.randomUUID(),
      text: validation.data,
      ...(parentId !== undefined ? { parentId } : {}),
    };

    if (!state.startSend(userId, payload)) {
      return;
    }
    stopTyping();
    await sendPayload(userId, payload);
  }

  async function handleRetry() {
    if (!userId || !canRetry || !isConnectionAvailable(userId)) {
      return;
    }

    const payload = useDirectMessageDraftStore
      .getState()
      .startRetry(userId, conversationId, parentId);

    if (!payload) {
      return;
    }
    stopTyping();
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
      .discardPendingSend(userId, conversationId, parentId);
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
    stopTyping,
    handleSend,
    handleRetry,
    handleDiscard,
  };
}

export { useDirectMessageComposer };
