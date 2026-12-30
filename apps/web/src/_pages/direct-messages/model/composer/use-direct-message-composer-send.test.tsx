import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  sendMessage,
  type SendMessageResult,
  useDirectMessageDraftStore,
} from "@/entities/conversation";
import { sessionQueryKey, type User } from "@/shared/api";
import { useConnectionStore } from "@/shared/realtime";

import { useDirectMessageComposer } from "./use-direct-message-composer";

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

  function renderComposer(canWrite = true) {
    return renderHook(
      () => useDirectMessageComposer(USER_ID, CONVERSATION_ID, canWrite),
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

    vi.spyOn(crypto, "randomUUID").mockReturnValue(CLIENT_ID);
  });

  afterEach(() => {
    cleanup();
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
});
