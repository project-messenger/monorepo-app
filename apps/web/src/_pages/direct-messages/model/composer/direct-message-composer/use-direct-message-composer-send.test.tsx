import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  sendMessage,
  type SendMessageResult,
  useDirectMessageDraftStore,
} from "@/entities/conversation";
import { sessionQueryKey, type User, type MessagePage } from "@/shared/api";
import {
  disposeSocket,
  getSocket,
  registerActiveConnection,
  useConnectionStore,
} from "@/shared/realtime";

import { useDirectMessageComposer } from "./use-direct-message-composer";

const socketMock = vi.hoisted(() => ({
  connected: false,
  disconnect: vi.fn(),
  emit: vi.fn(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socketMock,
}));

function activateConnection() {
  socketMock.connected = true;

  registerActiveConnection(getSocket(), () => true);
}

vi.mock("@/entities/conversation", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/entities/conversation")>();

  return {
    ...actual,
    sendMessage: vi.fn(),
  };
});

const sendMessageMock = vi.mocked(sendMessage);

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

const draft = "  Новое сообщение  ";

const payload = {
  conversationId: CONVERSATION_ID,
  clientId: CLIENT_ID,
  text: "Новое сообщение",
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
  historyUpdate: Promise.resolve(false),
};

describe("useDirectMessageComposer — отправка сообщений", () => {
  let queryClient: QueryClient;

  function resetStore() {
    useDirectMessageDraftStore.setState({
      userId: null,
      drafts: {},
      pendingMessages: {},
      sendStates: {},
      isInitialized: false,
    });

    useDirectMessageDraftStore.persist.clearStorage();
  }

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

    useDirectMessageDraftStore.getState().setUser(USER_ID);
    useDirectMessageDraftStore
      .getState()
      .setDraft(USER_ID, CONVERSATION_ID, draft);

    useConnectionStore.getState().setStatus("connected");

    sendMessageMock.mockReset();
    socketMock.emit.mockClear();

    vi.spyOn(crypto, "randomUUID").mockReturnValue(CLIENT_ID);
  });

  afterEach(() => {
    cleanup();
    disposeSocket();
    socketMock.connected = false;
    queryClient.clear();
    resetStore();
    useConnectionStore.getState().setStatus("offline");
    vi.restoreAllMocks();
  });

  it("отправляет нормализованный текст и очищает черновик после успешного ack", async () => {
    sendMessageMock.mockResolvedValueOnce(sentResult);

    const { result } = renderComposer();

    expect(result.current.canSend).toBe(true);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith(
      queryClient,
      payload,
    );

    expect(result.current.draft).toBe("");
    expect(result.current.isSending).toBe(false);
    expect(result.current.canSend).toBe(false);

    expect(useDirectMessageDraftStore.getState().pendingMessages).toEqual({});
  });

  it("блокирует изменение черновика и повторную отправку до получения ack", async () => {
    const response = Promise.withResolvers<SendMessageResult>();

    sendMessageMock.mockReturnValueOnce(response.promise);

    const { result } = renderComposer();

    let sending = Promise.resolve();

    act(() => {
      sending = result.current.handleSend();
      void result.current.handleSend();
    });

    expect(sendMessageMock).toHaveBeenCalledTimes(1);

    expect(result.current.isSending).toBe(true);
    expect(result.current.canSend).toBe(false);
    expect(result.current.draft).toBe(draft);

    act(() => {
      result.current.handleDraftChange("Другой текст");
    });

    expect(result.current.draft).toBe(draft);

    await act(async () => {
      response.resolve(sentResult);
      await sending;
    });

    expect(result.current.isSending).toBe(false);
    expect(result.current.draft).toBe("");
  });

  it.each([
    {
      result: { status: "retry", reason: "ack_failed" },
      keepsPending: true,
    },
    {
      result: { status: "cancelled" },
      keepsPending: true,
    },
    {
      result: { status: "failed", reason: "read_only" },
      keepsPending: false,
    },
  ] satisfies {
    result: SendMessageResult;
    keepsPending: boolean;
  }[])(
    "сохраняет черновик при результате $result.status",
    async ({ result: sendResult, keepsPending }) => {
      sendMessageMock.mockResolvedValueOnce(sendResult);

      const { result } = renderComposer();

      await act(async () => {
        await result.current.handleSend();
      });

      expect(result.current.draft).toBe(draft);
      expect(result.current.isSending).toBe(false);

      const state = useDirectMessageDraftStore.getState();

      expect(state.sendStates[CONVERSATION_ID]).toEqual(sendResult);

      expect(state.pendingMessages[CONVERSATION_ID]?.payload).toEqual(
        keepsPending ? payload : undefined,
      );
    },
  );

  it("не отправляет сообщение без активного соединения", async () => {
    useConnectionStore.getState().setStatus("offline");

    const { result } = renderComposer();

    expect(result.current.canSend).toBe(false);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(sendMessageMock).not.toHaveBeenCalled();
    expect(result.current.draft).toBe(draft);
  });

  it("не отправляет сообщение в переписку только для чтения", async () => {
    const { result } = renderComposer(false);

    expect(result.current.canSend).toBe(false);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(sendMessageMock).not.toHaveBeenCalled();
  });

  it("отправляет ответ с parentId и сохраняет черновик основной переписки", async () => {
    const parentId = "101";

    const threadPayload = {
      ...payload,
      parentId,
      text: "Ответ в ветке",
    };

    useDirectMessageDraftStore
      .getState()
      .setDraft(USER_ID, CONVERSATION_ID, "  Ответ в ветке  ", parentId);

    sendMessageMock.mockResolvedValueOnce({
      ...sentResult,
      message: {
        ...sentResult.message,
        ...threadPayload,
        id: "102",
        seq: "102",
        changeSeq: "102",
      },
    });

    const { result } = renderComposer(true, parentId);

    expect(result.current.canSend).toBe(true);

    await act(async () => {
      await result.current.handleSend();
    });

    expect(sendMessageMock).toHaveBeenCalledExactlyOnceWith(
      queryClient,
      threadPayload,
    );

    expect(result.current.draft).toBe("");
    expect(result.current.isSending).toBe(false);

    expect(useDirectMessageDraftStore.getState().drafts).toEqual({
      [CONVERSATION_ID]: draft,
    });

    expect(useDirectMessageDraftStore.getState().pendingMessages).toEqual({});
  });
  it("подтверждает отправку ответа после закрытия ветки", async () => {
    const parentId = "101";
    const threadKey = `${CONVERSATION_ID}:${parentId}`;
    const replyText = "Ответ в ветке";

    const store = useDirectMessageDraftStore;

    store.getState().setDraft(USER_ID, CONVERSATION_ID, replyText, parentId);

    store.getState().setDraft(USER_ID, CONVERSATION_ID, "Другая ветка", "103");

    const response = Promise.withResolvers<SendMessageResult>();

    sendMessageMock.mockReturnValueOnce(response.promise);

    const { result, unmount } = renderComposer(true, parentId);

    let sending = Promise.resolve();

    act(() => {
      sending = result.current.handleSend();
    });

    expect(result.current.isSending).toBe(true);

    expect(store.getState().pendingMessages[threadKey]?.payload).toEqual({
      conversationId: CONVERSATION_ID,
      clientId: CLIENT_ID,
      parentId,
      text: replyText,
    });

    unmount();

    await act(async () => {
      response.resolve({
        ...sentResult,
        message: {
          ...sentResult.message,
          id: "102",
          seq: "102",
          changeSeq: "102",
          parentId,
          text: replyText,
        },
      });

      await sending;
    });

    expect(store.getState().pendingMessages).toEqual({});
    expect(store.getState().sendStates).toEqual({});

    expect(store.getState().drafts).toEqual({
      [CONVERSATION_ID]: draft,
      [`${CONVERSATION_ID}:103`]: "Другая ветка",
    });

    const reopened = renderComposer(true, parentId);

    expect(reopened.result.current.draft).toBe("");
    expect(reopened.result.current.pendingMessage).toBeUndefined();
    expect(reopened.result.current.isSending).toBe(false);
  });

  it("не запускает индикатор при восстановлении черновика", () => {
    activateConnection();

    const { result } = renderComposer();

    expect(result.current.draft).toBe(draft);
    expect(socketMock.emit).not.toHaveBeenCalled();

    act(() => {
      result.current.handleDraftChange("Изменённый текст");
    });

    expect(socketMock.emit).toHaveBeenLastCalledWith("typing:set", {
      conversationId: CONVERSATION_ID,
      parentId: null,
      isTyping: true,
    });

    expect(result.current.draft).toBe("Изменённый текст");
  });

  it("завершает набор до получения ack отправленного сообщения", async () => {
    activateConnection();

    const response = Promise.withResolvers<SendMessageResult>();

    sendMessageMock.mockReturnValueOnce(response.promise);

    const { result } = renderComposer();

    act(() => {
      result.current.handleDraftChange("Новое сообщение");
    });

    let sending = Promise.resolve();

    act(() => {
      sending = result.current.handleSend();
    });

    expect(result.current.isSending).toBe(true);

    expect(socketMock.emit).toHaveBeenLastCalledWith("typing:set", {
      conversationId: CONVERSATION_ID,
      parentId: null,
      isTyping: false,
    });

    await act(async () => {
      response.resolve(sentResult);
      await sending;
    });
  });

  it("передаёт parentId при наборе текста в ветке", () => {
    activateConnection();

    const { result } = renderComposer(true, "123");

    act(() => {
      result.current.handleDraftChange("Ответ в ветке");
    });

    expect(socketMock.emit).toHaveBeenLastCalledWith("typing:set", {
      conversationId: CONVERSATION_ID,
      parentId: "123",
      isTyping: true,
    });
  });

  it("не отправляет события набора в read-only переписке", () => {
    activateConnection();

    const { result } = renderComposer(false);

    act(() => {
      result.current.handleDraftChange("Сообщение");
    });

    expect(socketMock.emit).not.toHaveBeenCalled();
  });

  it("завершает набор при повторной отправке сообщения", async () => {
    activateConnection();

    const state = useDirectMessageDraftStore.getState();

    state.startSend(USER_ID, payload);

    useDirectMessageDraftStore.getState().finishSend(USER_ID, payload, {
      status: "retry",
      reason: "ack_failed",
    });

    sendMessageMock.mockResolvedValueOnce(sentResult);

    const { result } = renderComposer();

    act(() => {
      result.current.handleDraftChange("Другой текст");
    });

    expect(result.current.canRetry).toBe(true);

    await act(async () => {
      await result.current.handleRetry();
    });

    expect(socketMock.emit).toHaveBeenLastCalledWith("typing:set", {
      conversationId: CONVERSATION_ID,
      parentId: null,
      isTyping: false,
    });
  });
});
