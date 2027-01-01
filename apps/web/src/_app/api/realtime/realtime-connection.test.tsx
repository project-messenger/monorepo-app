import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recoverSession } from "./connection/session-recovery";

import {
  getConversationsControllerFindDirectMessagesQueryKey,
  sessionQueryKey,
  type DirectMessage,
  type MessagePage,
  type User,
} from "@/shared/api";
import {
  disposeSocket,
  getActiveConnection,
  useConnectionStore,
} from "@/shared/realtime";

import { RealtimeConnection } from "./realtime-connection";

import type { Message, TypingChangedPayload } from "@app/shared";
import type { InfiniteData } from "@tanstack/react-query";
import { AuthProvider, clearSession, storeSessionUser } from "@/features/auth";
import {
  getMessageHistoryQueryKey,
  useTypingStore,
} from "@/entities/conversation";

const socket = vi.hoisted(() => ({
  active: false,
  connected: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  on: vi.fn<(event: string, handler: (...args: unknown[]) => void) => void>(),
  off: vi.fn<(event: string, handler: (...args: unknown[]) => void) => void>(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socket,
}));

vi.mock("./connection/session-recovery", () => ({
  recoverSession: vi.fn(),
}));

const recoverSessionMock = vi.mocked(recoverSession);

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const conversationId = "6f1c1c3e-0000-4000-8000-000000000003";
const historyQueryKey = getMessageHistoryQueryKey(conversationId);

const incomingMessage: Message = {
  id: "6f1c1c3e-0000-4000-8000-000000000004",
  conversationId,
  seq: "1",
  changeSeq: "1",
  clientId: crypto.randomUUID(),
  kind: "user",
  userId: "6f1c1c3e-0000-4000-8000-000000000002",
  text: "Новое сообщение",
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
  createdAt: "2026-12-19T10:00:00.000Z",
};

function createEmptyHistory(): InfiniteData<MessagePage, string | null> {
  return {
    pages: [
      {
        messages: [],
        hasMore: false,
        lastChangeSeq: "0",
      },
    ],
    pageParams: [null],
  };
}

function renderConnection(currentUser: User | null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  queryClient.setQueryData(sessionQueryKey, currentUser);

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <RealtimeConnection />
        </AuthProvider>
      </QueryClientProvider>,
    ),
  };
}

function emitSocketEvent(
  event:
    | "connect"
    | "disconnect"
    | "connect_error"
    | "exception"
    | "message:new"
    | "message:updated"
    | "typing:changed",
  ...args: unknown[]
) {
  const handler = socket.on.mock.calls.find(
    ([eventName]) => eventName === event,
  )?.[1];

  expect(handler).toBeDefined();

  act(() => {
    if (event === "connect") {
      socket.connected = true;
    } else if (event === "disconnect") {
      socket.connected = false;
    }

    handler?.(...args);
  });
}

describe("RealtimeConnection", () => {
  beforeEach(() => {
    socket.disconnect.mockImplementation(() => {
      socket.active = false;
      socket.connected = false;
    });
  });

  afterEach(() => {
    cleanup();
    disposeSocket();

    socket.active = false;
    socket.connected = false;

    useConnectionStore.setState({ status: "offline" });

    vi.useRealTimers();
    recoverSessionMock.mockReset();
    vi.clearAllMocks();
  });

  it("не подключается без авторизованного пользователя", () => {
    renderConnection(null);

    expect(socket.connect).not.toHaveBeenCalled();
    expect(useConnectionStore.getState().status).toBe("offline");
  });

  it("подключается для авторизованного пользователя", () => {
    renderConnection(user);

    expect(socket.connect).toHaveBeenCalledOnce();
    expect(useConnectionStore.getState().status).toBe("connecting");

    emitSocketEvent("connect");

    expect(useConnectionStore.getState().status).toBe("connected");
  });

  it("отражает состояние переподключения", () => {
    renderConnection(user);
    emitSocketEvent("connect");

    socket.active = true;
    emitSocketEvent("disconnect", "transport close");

    expect(useConnectionStore.getState().status).toBe("reconnecting");

    emitSocketEvent("connect");

    expect(useConnectionStore.getState().status).toBe("connected");
  });

  it("отключается при завершении сессии", async () => {
    const { queryClient } = renderConnection(user);

    emitSocketEvent("connect");

    act(() => {
      queryClient.setQueryData(sessionQueryKey, null);
    });

    await waitFor(() => {
      expect(socket.disconnect).toHaveBeenCalledOnce();
      expect(useConnectionStore.getState().status).toBe("offline");
    });
  });

  it("удаляет обработчики при размонтировании", () => {
    const { unmount } = renderConnection(user);

    const messageHandler = socket.on.mock.calls.find(
      ([eventName]) => eventName === "message:new",
    )?.[1];
    const updatedMessageHandler = socket.on.mock.calls.find(
      ([eventName]) => eventName === "message:updated",
    )?.[1];

    expect(messageHandler).toBeDefined();
    expect(updatedMessageHandler).toBeDefined();

    unmount();

    expect(socket.off).toHaveBeenCalledWith("connect", expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith("disconnect", expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith(
      "connect_error",
      expect.any(Function),
    );
    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(socket.off).toHaveBeenCalledWith("exception", expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith("message:new", messageHandler);
    expect(socket.off).toHaveBeenCalledWith(
      "message:updated",
      updatedMessageHandler,
    );
  });

  it("не дублирует автоматическое переподключение Socket.IO", () => {
    vi.useFakeTimers();

    renderConnection(user);

    socket.active = true;
    emitSocketEvent("connect_error", new Error("transport error"));

    expect(useConnectionStore.getState().status).toBe("reconnecting");

    act(() => {
      vi.advanceTimersByTime(3_000);
    });

    expect(socket.connect).toHaveBeenCalledOnce();
  });

  it("планирует одну повторную попытку при недоступности сервера", () => {
    vi.useFakeTimers();

    renderConnection(user);

    emitSocketEvent("connect_error", new Error("unavailable"));
    emitSocketEvent("connect_error", new Error("unavailable"));

    expect(useConnectionStore.getState().status).toBe("reconnecting");
    expect(socket.connect).toHaveBeenCalledOnce();

    act(() => {
      vi.advanceTimersByTime(3_000);
    });

    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it("отменяет отложенное переподключение при размонтировании", () => {
    vi.useFakeTimers();

    const { unmount } = renderConnection(user);

    emitSocketEvent("connect_error", new Error("unavailable"));

    unmount();

    act(() => {
      vi.advanceTimersByTime(3_000);
    });

    expect(socket.connect).toHaveBeenCalledOnce();
    expect(useConnectionStore.getState().status).toBe("offline");
  });

  it("перепроверяет сессию после отключения сервером", async () => {
    vi.useFakeTimers();
    recoverSessionMock.mockResolvedValue("valid");

    renderConnection(user);

    emitSocketEvent("connect");
    emitSocketEvent("disconnect", "io server disconnect");

    expect(recoverSessionMock).toHaveBeenCalledOnce();
    expect(useConnectionStore.getState().status).toBe("reconnecting");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it.each([
    { name: "до завершения проверки", disconnectAfterRecovery: false },
    { name: "после завершения проверки", disconnectAfterRecovery: true },
  ])(
    "не дублирует проверку сессии при exception и disconnect $name",
    async ({ disconnectAfterRecovery }) => {
      vi.useFakeTimers();
      recoverSessionMock.mockResolvedValue("valid");

      renderConnection(user);

      emitSocketEvent("connect");

      emitSocketEvent("exception", {
        status: "error",
        message: "Unauthorized",
        statusCode: 401,
      });

      if (disconnectAfterRecovery) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });

        expect(socket.connect).toHaveBeenCalledOnce();
      }

      emitSocketEvent("disconnect", "io server disconnect");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(recoverSessionMock).toHaveBeenCalledOnce();
      expect(socket.connect).toHaveBeenCalledTimes(2);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      expect(socket.connect).toHaveBeenCalledTimes(2);
    },
  );

  it("принудительно отключает старое соединение по таймауту", async () => {
    vi.useFakeTimers();
    recoverSessionMock.mockResolvedValue("valid");

    renderConnection(user);

    emitSocketEvent("connect");

    emitSocketEvent("exception", {
      status: "error",
      message: "Unauthorized",
      statusCode: 401,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_999);
    });

    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socket.connect).toHaveBeenCalledOnce();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it("повторяет проверку сессии при временной ошибке", async () => {
    vi.useFakeTimers();

    recoverSessionMock
      .mockResolvedValueOnce("unavailable")
      .mockResolvedValueOnce("valid");

    renderConnection(user);

    emitSocketEvent("connect_error", new Error("unauthorized"));

    expect(recoverSessionMock).toHaveBeenCalledOnce();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_999);
    });

    expect(recoverSessionMock).toHaveBeenCalledOnce();
    expect(socket.connect).toHaveBeenCalledOnce();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(recoverSessionMock).toHaveBeenCalledTimes(2);
    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it("отключает соединение при истечении сессии", async () => {
    recoverSessionMock.mockImplementation(async (queryClient) => {
      queryClient.setQueryData(sessionQueryKey, null);

      return "expired";
    });

    const { queryClient } = renderConnection(user);

    emitSocketEvent("connect_error", new Error("unauthorized"));

    await waitFor(() => {
      expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
      expect(useConnectionStore.getState().status).toBe("offline");
      expect(socket.disconnect).toHaveBeenCalled();
    });

    expect(socket.connect).toHaveBeenCalledOnce();
  });

  it("восстанавливает соединение после повторного входа того же пользователя", async () => {
    vi.useFakeTimers();

    const recovery = Promise.withResolvers<"cancelled">();

    recoverSessionMock.mockReturnValueOnce(recovery.promise);
    recoverSessionMock.mockResolvedValue("valid");

    const { queryClient } = renderConnection(user);

    emitSocketEvent("connect");
    emitSocketEvent("disconnect", "io server disconnect");

    expect(recoverSessionMock).toHaveBeenCalledOnce();

    await act(async () => {
      await storeSessionUser(queryClient, user);
      recovery.resolve("cancelled");
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(useConnectionStore.getState().status).toBe("reconnecting");
    expect(getActiveConnection()).toBeUndefined();
    expect(socket.connect).toHaveBeenCalledOnce();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(recoverSessionMock).toHaveBeenCalledTimes(2);
    expect(socket.connect).toHaveBeenCalledTimes(2);

    emitSocketEvent("connect");

    expect(useConnectionStore.getState().status).toBe("connected");
    expect(getActiveConnection()?.isCurrent()).toBe(true);
  });

  it("отменяет проверку сессии при размонтировании", async () => {
    vi.useFakeTimers();

    const recovery = Promise.withResolvers<"valid">();

    recoverSessionMock.mockReturnValue(recovery.promise);

    const { unmount } = renderConnection(user);

    emitSocketEvent("connect_error", new Error("unauthorized"));

    unmount();

    expect(recoverSessionMock.mock.calls[0]?.[2].aborted).toBe(true);

    await act(async () => {
      recovery.resolve("valid");
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(socket.connect).toHaveBeenCalledOnce();
    expect(useConnectionStore.getState().status).toBe("offline");
  });

  it("обновляет историю при получении message:new без дублирования", () => {
    const { queryClient } = renderConnection(user);

    const otherHistoryQueryKey = getMessageHistoryQueryKey(
      "6f1c1c3e-0000-4000-8000-000000000005",
    );

    const otherHistory = createEmptyHistory();

    queryClient.setQueryData(historyQueryKey, createEmptyHistory());
    queryClient.setQueryData(otherHistoryQueryKey, otherHistory);

    emitSocketEvent("connect");

    emitSocketEvent("message:new", incomingMessage);
    emitSocketEvent("message:new", incomingMessage);

    const history =
      queryClient.getQueryData<InfiniteData<MessagePage, string | null>>(
        historyQueryKey,
      );

    expect(history?.pages[0].messages).toEqual([incomingMessage]);

    expect(queryClient.getQueryData(otherHistoryQueryKey)).toEqual(
      otherHistory,
    );
  });

  it("обновляет историю при получении message:updated по большему changeSeq", () => {
    const { queryClient } = renderConnection(user);

    queryClient.setQueryData(historyQueryKey, {
      pages: [
        {
          messages: [incomingMessage],
          hasMore: false,
          lastChangeSeq: incomingMessage.changeSeq,
        },
      ],
      pageParams: [null],
    });

    emitSocketEvent("connect");

    const updatedMessage: Message = {
      ...incomingMessage,
      changeSeq: "2",
      text: "Изменённое сообщение",
      editedAt: "2026-12-19T10:05:00.000Z",
    };

    emitSocketEvent("message:updated", updatedMessage);

    const history =
      queryClient.getQueryData<InfiniteData<MessagePage, string | null>>(
        historyQueryKey,
      );

    expect(history?.pages[0].messages).toEqual([updatedMessage]);

    emitSocketEvent("message:updated", {
      ...incomingMessage,
      text: "Устаревшая версия",
    });

    expect(
      queryClient.getQueryData<InfiniteData<MessagePage, string | null>>(
        historyQueryKey,
      )?.pages[0].messages,
    ).toEqual([updatedMessage]);
  });

  it("сохраняет время последнего сообщения при message:updated", async () => {
    const { queryClient } = renderConnection(user);

    const workspaceId = "6f1c1c3e-0000-4000-8000-000000000006";

    const listQueryKey =
      getConversationsControllerFindDirectMessagesQueryKey(workspaceId);

    const conversation: DirectMessage = {
      id: conversationId,
      workspaceId,
      otherUser: {
        id: "6f1c1c3e-0000-4000-8000-000000000002",
        name: "Максим",
        isMember: true,
      },
      lastChangeSeq: "1",
      lastReadSeq: "0",
      unreadCount: 0,
      mentionCount: 0,
      firstUnreadSeq: null,
      lastMessageAt: "2026-12-19T11:00:00.000Z",
      createdAt: "2026-12-19T09:00:00.000Z",
    };

    emitSocketEvent("connect");

    await queryClient.query({
      queryKey: listQueryKey,
      queryFn: () => Promise.resolve([conversation]),
      meta: {
        directMessagesWorkspaceId: workspaceId,
      },
    });

    const updated = { ...incomingMessage, changeSeq: "2" };

    emitSocketEvent("message:updated", updated);

    expect(queryClient.getQueryData(listQueryKey)).toEqual([
      {
        ...conversation,
        lastChangeSeq: updated.changeSeq,
      },
    ]);
  });

  it("обновляет список переписок без создания незагруженной истории", async () => {
    const { queryClient } = renderConnection(user);

    const workspaceId = "6f1c1c3e-0000-4000-8000-000000000006";

    const listQueryKey =
      getConversationsControllerFindDirectMessagesQueryKey(workspaceId);

    const conversation: DirectMessage = {
      id: conversationId,
      workspaceId,
      otherUser: {
        id: "6f1c1c3e-0000-4000-8000-000000000002",
        name: "Максим",
        isMember: true,
      },
      lastChangeSeq: "0",
      lastReadSeq: "0",
      unreadCount: 0,
      mentionCount: 0,
      firstUnreadSeq: null,
      lastMessageAt: null,
      createdAt: "2026-12-19T09:00:00.000Z",
    };

    emitSocketEvent("connect");

    await queryClient.query({
      queryKey: listQueryKey,
      queryFn: () => Promise.resolve([conversation]),
      meta: {
        directMessagesWorkspaceId: workspaceId,
      },
    });

    emitSocketEvent("message:new", incomingMessage);

    expect(queryClient.getQueryState(historyQueryKey)).toBeUndefined();

    expect(queryClient.getQueryData(listQueryKey)).toEqual([
      {
        ...conversation,
        lastChangeSeq: incomingMessage.changeSeq,
        lastMessageAt: incomingMessage.createdAt,
      },
    ]);
  });

  it("не обновляет историю во время восстановления сессии", async () => {
    const recovery = Promise.withResolvers<"valid">();

    recoverSessionMock.mockReturnValue(recovery.promise);

    const { queryClient, unmount } = renderConnection(user);

    const history = createEmptyHistory();

    queryClient.setQueryData(historyQueryKey, history);

    emitSocketEvent("connect");

    emitSocketEvent("exception", {
      status: "error",
      message: "Unauthorized",
      statusCode: 401,
    });

    emitSocketEvent("message:new", incomingMessage);

    expect(queryClient.getQueryData(historyQueryKey)).toEqual(history);

    unmount();

    await act(async () => {
      recovery.resolve("valid");
    });
  });

  it("игнорирует вызов старого обработчика после размонтирования", () => {
    const { queryClient, unmount } = renderConnection(user);

    const history = createEmptyHistory();

    queryClient.setQueryData(historyQueryKey, history);

    emitSocketEvent("connect");

    unmount();

    emitSocketEvent("message:new", incomingMessage);

    expect(queryClient.getQueryData(historyQueryKey)).toEqual(history);
  });

  it.each(["входе", "выходе"] as const)(
    "не перепроверяет отменённую сессию при незавершённом %s",
    async (operation) => {
      vi.useFakeTimers();

      const recovery = Promise.withResolvers<"cancelled">();
      const cleanup = Promise.withResolvers<void>();

      recoverSessionMock.mockReturnValueOnce(recovery.promise);
      recoverSessionMock.mockResolvedValue("valid");

      const { queryClient } = renderConnection(user);

      emitSocketEvent("connect");
      emitSocketEvent("disconnect", "io server disconnect");

      const cancelQueries = queryClient.cancelQueries.bind(queryClient);
      const spy = vi
        .spyOn(queryClient, "cancelQueries")
        .mockImplementation(async (filters, options) => {
          if (filters?.predicate) await cleanup.promise;
          return cancelQueries(filters, options);
        });

      try {
        let transition: Promise<boolean> | undefined;

        await act(async () => {
          transition =
            operation === "входе"
              ? storeSessionUser(queryClient, user)
              : clearSession(queryClient, { explicitLogout: true });

          recovery.resolve("cancelled");
          await vi.advanceTimersByTimeAsync(3_000);
        });

        expect(recoverSessionMock).toHaveBeenCalledOnce();
        expect(socket.connect).toHaveBeenCalledOnce();
        expect(getActiveConnection()).toBeUndefined();
        expect(useConnectionStore.getState().status).toBe("reconnecting");

        await act(async () => {
          cleanup.resolve();
          await transition;
        });

        await act(async () => {
          await vi.advanceTimersByTimeAsync(3_000);
        });

        if (operation === "входе") {
          expect(recoverSessionMock).toHaveBeenCalledTimes(2);
          expect(socket.connect).toHaveBeenCalledTimes(2);
        } else {
          expect(queryClient.getQueryData(sessionQueryKey)).toBeNull();
          expect(recoverSessionMock).toHaveBeenCalledOnce();
          expect(socket.connect).toHaveBeenCalledOnce();
          expect(useConnectionStore.getState().status).toBe("offline");
        }
      } finally {
        cleanup.resolve();
        spy.mockRestore();
      }
    },
  );

  it("отменяет повторную проверку после cancelled при размонтировании", async () => {
    vi.useFakeTimers();

    recoverSessionMock.mockResolvedValueOnce("cancelled");

    const { unmount } = renderConnection(user);

    emitSocketEvent("connect_error", new Error("unauthorized"));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    unmount();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });

    expect(recoverSessionMock).toHaveBeenCalledOnce();
    expect(socket.connect).toHaveBeenCalledOnce();
    expect(useConnectionStore.getState().status).toBe("offline");
  });

  it("сбрасывает индикатор автора нового сообщения только в соответствующей области", () => {
    renderConnection(user);

    emitSocketEvent("connect");

    const unregisterMain = useTypingStore
      .getState()
      .registerScope(conversationId);

    const unregisterThread = useTypingStore
      .getState()
      .registerScope(conversationId, "101");

    const typingPayload: TypingChangedPayload = {
      conversationId,
      parentId: null,
      userId: "6f1c1c3e-0000-4000-8000-000000000002",
      isTyping: true,
    };

    try {
      emitSocketEvent("typing:changed", typingPayload);

      emitSocketEvent("typing:changed", {
        ...typingPayload,
        parentId: "101",
      });

      expect(useTypingStore.getState().typingUsersByScope).toEqual({
        [conversationId]: [typingPayload.userId],
        [`${conversationId}:101`]: [typingPayload.userId],
      });

      emitSocketEvent("message:new", incomingMessage);

      expect(useTypingStore.getState().typingUsersByScope).toEqual({
        [`${conversationId}:101`]: [typingPayload.userId],
      });
    } finally {
      unregisterMain();
      unregisterThread();
    }
  });
});
