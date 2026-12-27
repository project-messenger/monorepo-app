import type { Message, SendMessagePayload } from "@app/shared";

import type { SendMessageResult } from "../../api/send/send-message";

type PendingDirectMessage = {
  payload: SendMessagePayload;
  clearDraftOnSuccess: boolean;
};

type SendState =
  { status: "sending" } | Exclude<SendMessageResult, { status: "sent" }>;

type MessageSendActions = {
  startSend: (userId: string, payload: SendMessagePayload) => boolean;
  startRetry: (
    userId: string,
    conversationId: string,
    parentId?: string | null,
  ) => SendMessagePayload | undefined;
  discardPendingSend: (
    userId: string,
    conversationId: string,
    parentId?: string | null,
  ) => void;
  finishSend: (
    userId: string,
    payload: SendMessagePayload,
    result: { status: "sent" } | Exclude<SendState, { status: "sending" }>,
  ) => void;
  confirmPendingMessages: (
    userId: string,
    messages: readonly Message[],
  ) => void;
};

type DirectMessageDraftStore = MessageSendActions & {
  userId: string | null;
  drafts: Record<string, string>;
  pendingMessages: Record<string, PendingDirectMessage>;
  sendStates: Record<string, SendState>;
  isInitialized: boolean;
  setUser: (userId: string | null) => void;
  setDraft: (
    userId: string,
    conversationId: string,
    text: string,
    parentId?: string | null,
  ) => void;
};

export type { DirectMessageDraftStore, MessageSendActions };
