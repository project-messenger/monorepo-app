import type { SendMessagePayload } from "@app/shared";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  refreshDirectMessagesLists,
  sendMessage,
  type SendMessageResult,
  useDirectMessageDraftStore,
} from "@/entities/conversation";
import { sessionQueryKey, type User, type MessagePage } from "@/shared/api";
import { useConnectionStore } from "@/shared/realtime";

import { useDirectMessageComposer } from "./use-direct-message-composer";

vi.mock("@/entities/conversation", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/entities/conversation")>();

  return {
    ...actual,
    sendMessage: vi.fn(),
    refreshDirectMessagesLists: vi.fn(),
  };
});

const sendMessageMock = vi.mocked(sendMessage);
const refreshListsMock = vi.mocked(refreshDirectMessagesLists);

const USER_ID = "6f1c1c3e-0000-4000-8000-000000000001";
const CONVERSATION_ID = "6f1c1c3e-0000-4000-8000-000000000002";
const CLIENT_ID = "6f1c1c3e-0000-4000-8000-000000000003";
const emptyHistory: MessagePage[] = [
  {
    messages: [],
    hasMore: false,
    lastChangeSeq: "0",
  },
];

const user: User = {
  id: USER_ID,
  name: "Максим Волков",
  email: "max@example.com",
};

const payload: SendMessagePayload = {
  conversationId: CONVERSATION_ID,
  clientId: CLIENT_ID,
  text: "Первое сообщение",
};

const sentResult: SendMessageResult = {
  status: "sent",
  message: {
    ...payload,
    id: "1",
    seq: "1",
    changeSeq: "1",
    kind: "user",
    userId: USER_ID,
    mentions: [],
    reactions: [],
    savedFrom: null,
    editedAt: null,
    deletedAt: null,
    parentId: null,
    replyToMessageId: null,
    replyTo: null,
    replyCount: 0,
    lastReplyAt: null,
    replyParticipantIds: [],
    threadSubscribed: false,
    threadUnreadCount: 0,
    createdAt: "2026-12-20T10:00:00.000Z",
  },
  historyUpdate: Promise.resolve(true),
};

const store = useDirectMessageDraftStore;

function resetStore() {
  store.setState({
    userId: null,
    drafts: {},
    pendingMessages: {},
    sendStates: {},
    isInitialized: false,
  });

  store.persist.clearStorage();
}

function preparePendingMessage(messagePayload: SendMessagePayload = payload) {
  store.getState().startSend(USER_ID, messagePayload);

  store.getState().finishSend(USER_ID, messagePayload, {
    status: "retry",
    reason: "ack_failed",
  });
}

describe("useDirectMessageComposer — повторная отправка", () => {
  let queryClient: QueryClient;

  function renderComposer(canWrite = true, parentId?: string) {
    return renderHook(
      () =>
        useDirectMessageComposer(
          USER_ID,
          CONVERSATION_ID,
          canWrite,
          emptyHistory,
          parentId,
        ),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={queryClient}>
            {children}
          </QueryClientProvider>
        ),
      },
    );
  }

  beforeEach(() => {
    resetStore();

    queryClient = new QueryClient();
    queryClient.setQueryData<User>(sessionQueryKey, user);

    store.getState().setUser(USER_ID);
    store.getState().setDraft(USER_ID, CONVERSATION_ID, payload.text);

    useConnectionStore.getState().setStatus("connected");

    sendMessageMock.mockReset();
    refreshListsMock.mockReset();

    vi.spyOn(crypto, "randomUUID").mockReturnValue(CLIENT_ID);
  });

  afterEach(() => {
    cleanup();
    queryClient.clear();
    resetStore();

    useConnectionStore.getState().setStatus("offline");

    vi.restoreAllMocks();
  });

  it.each([
    { name: "основной переписки", parentId: undefined, reason: "ack_failed" },
    { name: "ветки", parentId: "101", reason: "ack_failed" },
    { name: "основной переписки", parentId: undefined, reason: "rate_limited" },
    { name: "ветки", parentId: "101", reason: "rate_limited" },
  ] as const)(
    "повторяет исходный payload $name при $reason и сохраняет изменённый черновик",
    async ({ parentId, reason }) => {
      const scopedPayload: SendMessagePayload = {
        ...payload,
        ...(parentId !== undefined ? { parentId } : {}),
      };

      if (parentId !== undefined) {
        store
          .getState()
          .setDraft(USER_ID, CONVERSATION_ID, payload.text, parentId);
      }

      sendMessageMock
        .mockResolvedValueOnce({
          status: "retry",
          reason,
        })
        .mockResolvedValueOnce({
          ...sentResult,
          message: {
            ...sentResult.message,
            parentId: parentId ?? null,
          },
        });

      const { result } = renderComposer(true, parentId);

      await act(async () => {
        await result.current.handleSend();
      });

      expect(result.current.pendingMessage?.payload).toEqual(scopedPayload);
      expect(result.current.sendState).toEqual({
        status: "retry",
        reason,
      });
      expect(result.current.canRetry).toBe(true);
      expect(result.current.canSend).toBe(false);

      act(() => {
        result.current.handleDraftChange("Новый черновик");
      });

      await act(async () => {
        await result.current.handleRetry();
      });

      expect(sendMessageMock).toHaveBeenCalledTimes(2);

      expect(sendMessageMock).toHaveBeenNthCalledWith(
        1,
        queryClient,
        scopedPayload,
      );

      expect(sendMessageMock).toHaveBeenNthCalledWith(
        2,
        queryClient,
        scopedPayload,
      );

      expect(crypto.randomUUID).toHaveBeenCalledTimes(1);

      expect(result.current.draft).toBe("Новый черновик");
      expect(result.current.canSend).toBe(true);
      expect(result.current.canRetry).toBe(false);

      expect(store.getState().pendingMessages).toEqual({});

      if (parentId !== undefined) {
        expect(store.getState().drafts[CONVERSATION_ID]).toBe(payload.text);
      }
    },
  );

  it.each([
    { name: "основной переписки", parentId: undefined },
    { name: "ветки", parentId: "101" },
  ])(
    "отказывается от повтора $name без соединения и сохраняет черновик",
    ({ parentId }) => {
      const scopedPayload: SendMessagePayload = {
        ...payload,
        ...(parentId !== undefined ? { parentId } : {}),
      };

      if (parentId !== undefined) {
        store
          .getState()
          .setDraft(USER_ID, CONVERSATION_ID, payload.text, parentId);
      }

      preparePendingMessage(scopedPayload);

      const { result } = renderComposer(true, parentId);

      act(() => {
        result.current.handleDraftChange("Новый черновик");
      });

      expect(result.current.canSend).toBe(false);
      expect(result.current.canDiscard).toBe(true);

      act(() => {
        useConnectionStore.getState().setStatus("offline");
      });

      expect(result.current.canDiscard).toBe(true);

      act(() => {
        result.current.handleDiscard();
      });

      expect(result.current.pendingMessage).toBeUndefined();
      expect(result.current.canDiscard).toBe(false);
      expect(result.current.canRetry).toBe(false);
      expect(result.current.draft).toBe("Новый черновик");
      expect(sendMessageMock).not.toHaveBeenCalled();

      act(() => {
        useConnectionStore.getState().setStatus("connected");
      });

      expect(result.current.canSend).toBe(true);

      if (parentId !== undefined) {
        expect(store.getState().drafts[CONVERSATION_ID]).toBe(payload.text);
      }
    },
  );

  it("защищает от двойной повторной отправки", async () => {
    preparePendingMessage();

    const response = Promise.withResolvers<SendMessageResult>();

    sendMessageMock.mockReturnValueOnce(response.promise);

    const { result } = renderComposer();

    let sending = Promise.resolve();

    act(() => {
      sending = result.current.handleRetry();
      void result.current.handleRetry();
    });

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith(
      queryClient,
      payload,
    );

    expect(result.current.isSending).toBe(true);
    expect(result.current.canRetry).toBe(false);

    await act(async () => {
      response.resolve(sentResult);
      await sending;
    });

    expect(result.current.isSending).toBe(false);
    expect(result.current.draft).toBe("");
  });

  it("позволяет повторить восстановленную незавершённую отправку", async () => {
    store.getState().startSend(USER_ID, payload);

    store.setState({
      sendStates: {},
    });

    sendMessageMock.mockResolvedValueOnce(sentResult);

    const { result } = renderComposer();

    expect(result.current.canRetry).toBe(true);
    expect(result.current.isSending).toBe(false);

    await act(async () => {
      await result.current.handleRetry();
    });

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith(
      queryClient,
      payload,
    );

    expect(crypto.randomUUID).not.toHaveBeenCalled();
    expect(result.current.draft).toBe("");
    expect(store.getState().pendingMessages).toEqual({});
  });

  it.each([
    {
      name: "без соединения",
      connectionStatus: "offline",
      canWrite: true,
    },
    {
      name: "в переписке только для чтения",
      connectionStatus: "connected",
      canWrite: false,
    },
  ] as const)(
    "блокирует повторную отправку $name",
    async ({ connectionStatus, canWrite }) => {
      preparePendingMessage();

      useConnectionStore.getState().setStatus(connectionStatus);

      const { result } = renderComposer(canWrite);

      expect(result.current.canRetry).toBe(false);

      await act(async () => {
        await result.current.handleRetry();
      });

      expect(sendMessageMock).not.toHaveBeenCalled();

      expect(
        store.getState().pendingMessages[CONVERSATION_ID]?.payload,
      ).toEqual(payload);
    },
  );

  it.each([
    {
      reason: "not_found",
      keepsPending: true,
    },
    {
      reason: "read_only",
      keepsPending: false,
    },
  ] as const)(
    "актуализирует доступ к переписке при ошибке $reason",
    async ({ reason, keepsPending }) => {
      preparePendingMessage();

      sendMessageMock.mockResolvedValueOnce({
        status: "failed",
        reason,
      });

      const { result } = renderComposer();

      await act(async () => {
        await result.current.handleRetry();
      });

      expect(refreshListsMock).toHaveBeenCalledTimes(1);

      expect(refreshListsMock).toHaveBeenCalledWith(
        queryClient,
        expect.any(Function),
      );

      expect(result.current.draft).toBe(payload.text);

      expect(
        store.getState().pendingMessages[CONVERSATION_ID]?.payload,
      ).toEqual(keepsPending ? payload : undefined);
    },
  );
});
