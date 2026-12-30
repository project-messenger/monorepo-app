"use client";

import { MessageTextSchema } from "@app/shared";

import {
  getMessageScopeKey,
  useDirectMessageDraftStore,
} from "@/entities/conversation";

import { getMessageTextValidationError } from "../errors/error-messages";

type MessageDraftOptions = {
  userId: string | undefined;
  conversationId: string;
  canWrite: boolean;
  parentId?: string | null;
};

/** Управляет черновиком основной переписки или ветки. */
function useMessageDraft(options: MessageDraftOptions) {
  const { userId, conversationId, canWrite, parentId } = options;

  const scopeKey = getMessageScopeKey(conversationId, parentId);

  const isReady = useDirectMessageDraftStore(
    (state) => state.isInitialized && state.userId === userId,
  );

  const draft = useDirectMessageDraftStore((state) =>
    state.isInitialized && state.userId === userId
      ? (state.drafts[scopeKey] ?? "")
      : "",
  );

  const pendingMessage = useDirectMessageDraftStore((state) =>
    state.isInitialized && state.userId === userId
      ? state.pendingMessages[scopeKey]
      : undefined,
  );

  const sendState = useDirectMessageDraftStore((state) =>
    state.isInitialized && state.userId === userId
      ? state.sendStates[scopeKey]
      : undefined,
  );

  const isSending = sendState?.status === "sending";

  const setDraft = useDirectMessageDraftStore((state) => state.setDraft);

  const validation = MessageTextSchema.safeParse(draft);

  const validationError = validation.success
    ? undefined
    : getMessageTextValidationError(validation.error);

  function handleDraftChange(text: string) {
    if (userId && isReady && canWrite) {
      setDraft(userId, conversationId, text, parentId);
    }
  }

  return {
    scopeKey,
    draft,
    isReady,
    isSending,
    isValid: validation.success,
    pendingMessage,
    sendState,
    validationError,
    handleDraftChange,
  };
}

export { useMessageDraft };
