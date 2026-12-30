import type {
  Message,
  SyncMessagesAck,
  SyncMessagesPayload,
} from "@app/shared";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
  updateMessageHistory,
  type MessageHistoryData,
} from "@/entities/conversation";
import { ApiError, type MessagePage } from "@/shared/api";
import { disposeSocket, getSocket } from "@/shared/realtime";

import { createMessageSyncManager } from "./message-sync-manager";

const socketMock = vi.hoisted(() => ({
  connected: false,
  timeout: vi.fn(),
  disconnect: vi.fn(),
  emitWithAck:
    vi.fn<
      (
        event: "message:sync",
        payload: SyncMessagesPayload,
      ) => Promise<SyncMessagesAck>
    >(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socketMock,
}));

const conversationId = "6f1c1c3e-0000-4000-8000-000000000001";
const otherConversationId = "6f1c1c3e-0000-4000-8000-000000000002";
const userId = "6f1c1c3e-0000-4000-8000-000000000003";

const historyQueryKey = getMessageHistoryQueryKey(conversationId);

function createMessage(seq: string, id = conversationId): Message {
  return {
    id: `${id}-${seq}`,
    conversationId: id,
    seq,
    changeSeq: seq,
    clientId: crypto.randomUUID(),
    kind: "user",
    userId,
    text: `Сообщение ${seq}`,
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
}

function createHistory(id = conversationId): MessageHistoryData {
  return {
    pages: [
      {
        messages: [createMessage("5", id)],
        hasMore: false,
        lastChangeSeq: "5",
      },
    ],
    pageParams: [null],
  };
}

describe("createMessageSyncManager", () => {
  let queryClient: QueryClient;
  let manager: ReturnType<typeof createMessageSyncManager>;
  let isCurrentSession: boolean;

  const subscriptions = new Set<() => void>();

  function observeHistory(
    id: string,
    queryFn: () => Promise<MessagePage> = () =>
      Promise.resolve(createHistory(id).pages[0]),
  ) {
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: getMessageHistoryQueryKey(id),
      meta: {
        messageHistoryConversationId: id,
      },
      queryFn,
      initialPageParam: null as string | null,
      getNextPageParam: (lastPage) =>
        lastPage.hasMore ? lastPage.messages[0]?.seq : undefined,
    });

    const unsubscribe = observer.subscribe(() => {});

    subscriptions.add(unsubscribe);

    return () => {
      if (subscriptions.delete(unsubscribe)) {
        unsubscribe();
      }
    };
  }

  function openHistory(id = conversationId, history = createHistory(id)) {
    queryClient.setQueryData<MessageHistoryData>(
      getMessageHistoryQueryKey(id),
      history,
    );

    return observeHistory(id);
  }

  function connect() {
    socketMock.connected = true;
    manager.onConnect();
  }

  function disconnect() {
    socketMock.connected = false;
    manager.onDisconnect();
  }

  beforeEach(() => {
    vi.useFakeTimers();

    queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          staleTime: Infinity,
          gcTime: Infinity,
        },
      },
    });

    socketMock.connected = false;
    socketMock.timeout.mockReturnValue(socketMock);

    socketMock.emitWithAck.mockImplementation(async (_, payload) => ({
      ok: true,
      messages: [],
      hasMore: false,
      lastChangeSeq: payload.afterChangeSeq ?? "0",
    }));

    isCurrentSession = true;

    manager = createMessageSyncManager({
      queryClient,
      socket: getSocket(),
      isCurrentSession: () => isCurrentSession,
    });
  });

  afterEach(() => {
    manager.dispose();

    for (const unsubscribe of subscriptions) {
      unsubscribe();
    }

    subscriptions.clear();
    queryClient.clear();
    disposeSocket();

    vi.resetAllMocks();
    vi.useRealTimers();
  });

  it("синхронизирует только открытые переписки с номера последней страницы", async () => {
    const history = createHistory();

    history.pages[0].hasMore = true;

    history.pages.push({
      messages: [createMessage("4")],
      hasMore: false,
      lastChangeSeq: "9",
    });

    history.pageParams.push("5");

    openHistory(conversationId, history);

    const closeOtherHistory = openHistory(otherConversationId);
    closeOtherHistory();

    connect();

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    expect(socketMock.emitWithAck).toHaveBeenCalledWith("message:sync", {
      conversationId,
      afterChangeSeq: "5",
    });
  });

  it("ожидает первоначальную загрузку истории открытой переписки", async () => {
    const response = Promise.withResolvers<MessagePage>();

    connect();

    observeHistory(conversationId, () => response.promise);

    expect(socketMock.emitWithAck).not.toHaveBeenCalled();

    response.resolve(createHistory().pages[0]);

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    expect(socketMock.emitWithAck).toHaveBeenCalledWith("message:sync", {
      conversationId,
      afterChangeSeq: "5",
    });
  });

  it("отменяет синхронизацию при своевременном устранении пропуска", async () => {
    openHistory();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    await updateMessageHistory(queryClient, conversationId, [
      createMessage("7"),
    ]);

    await vi.advanceTimersByTimeAsync(1_000);

    await updateMessageHistory(queryClient, conversationId, [
      createMessage("6"),
    ]);

    await vi.advanceTimersByTimeAsync(1_000);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();
  });

  it("восстанавливает пропуски с учётом событий во время синхронизации", async () => {
    openHistory();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    const message6 = createMessage("6");
    const message7 = createMessage("7");
    const message8 = createMessage("8");
    const message9 = createMessage("9");

    const response = Promise.withResolvers<SyncMessagesAck>();

    socketMock.emitWithAck.mockReturnValueOnce(response.promise);

    await updateMessageHistory(queryClient, conversationId, [message7]);

    await vi.advanceTimersByTimeAsync(1_500);

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(2, "message:sync", {
      conversationId,
      afterChangeSeq: "5",
    });

    await updateMessageHistory(queryClient, conversationId, [message9]);

    response.resolve({
      ok: true,
      messages: [message6, message7],
      hasMore: false,
      lastChangeSeq: "7",
    });

    await vi.advanceTimersByTimeAsync(0);

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [message8, message9],
      hasMore: false,
      lastChangeSeq: "9",
    });

    await vi.advanceTimersByTimeAsync(1_500);

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(3, "message:sync", {
      conversationId,
      afterChangeSeq: "7",
    });

    const history =
      queryClient.getQueryData<MessageHistoryData>(historyQueryKey);

    expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
      "5",
      "6",
      "7",
      "8",
      "9",
    ]);
  });

  it("повторяет запрос при временной ошибке и прекращает при постоянной", async () => {
    socketMock.emitWithAck
      .mockResolvedValueOnce({
        ok: false,
        error: "unavailable",
      })
      .mockResolvedValueOnce({
        ok: false,
        error: "invalid_payload",
      });

    openHistory();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(2_999);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(1);

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(6_000);

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
  });

  it("сохраняет курсор при переподключении и игнорирует устаревший ack", async () => {
    openHistory();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    await updateMessageHistory(queryClient, conversationId, [
      createMessage("6"),
    ]);

    disconnect();

    const response = Promise.withResolvers<SyncMessagesAck>();

    socketMock.emitWithAck.mockReturnValueOnce(response.promise);

    connect();
    disconnect();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    response.resolve({
      ok: true,
      messages: [createMessage("7")],
      hasMore: false,
      lastChangeSeq: "7",
    });

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(3);

    expect(socketMock.emitWithAck).toHaveBeenLastCalledWith("message:sync", {
      conversationId,
      afterChangeSeq: "6",
    });

    const history =
      queryClient.getQueryData<MessageHistoryData>(historyQueryKey);

    expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
      "5",
      "6",
    ]);
  });

  it("игнорирует ответ синхронизации после смены сессии", async () => {
    const response = Promise.withResolvers<SyncMessagesAck>();

    socketMock.emitWithAck.mockReturnValueOnce(response.promise);

    openHistory();
    connect();

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    // Сессия изменилась во время ожидания ответа сервера.
    isCurrentSession = false;

    response.resolve({
      ok: true,
      messages: [createMessage("6")],
      hasMore: false,
      lastChangeSeq: "6",
    });

    await vi.advanceTimersByTimeAsync(0);

    const history =
      queryClient.getQueryData<MessageHistoryData>(historyQueryKey);

    expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
      "5",
    ]);

    expect(history?.pages[0].lastChangeSeq).toBe("5");

    await vi.advanceTimersByTimeAsync(3_000);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();
  });

  it.each([true, false])(
    "не применяет устаревший ack к заново открытой переписке (удаление кэша: %s)",
    async (removeCache) => {
      const response = Promise.withResolvers<SyncMessagesAck>();

      socketMock.emitWithAck.mockReturnValueOnce(response.promise);

      const closeHistory = openHistory();

      connect();

      closeHistory();

      if (removeCache) {
        queryClient.removeQueries({
          queryKey: historyQueryKey,
          exact: true,
        });

        openHistory();
      } else {
        observeHistory(conversationId);
      }

      await vi.advanceTimersByTimeAsync(0);

      response.resolve({
        ok: true,
        messages: [createMessage("6")],
        hasMore: false,
        lastChangeSeq: "6",
      });

      await vi.advanceTimersByTimeAsync(0);

      const history =
        queryClient.getQueryData<MessageHistoryData>(historyQueryKey);

      expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
        "5",
      ]);

      expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
    },
  );

  it("сохраняет курсор при переключении переписок и учитывает ответы закрытой ветки", async () => {
    const closeHistory = openHistory();

    connect();

    await vi.advanceTimersByTimeAsync(0);

    const rootMessage = createMessage("5");

    const reply6: Message = {
      ...createMessage("6"),
      parentId: rootMessage.id,
    };

    const reply8: Message = {
      ...createMessage("8"),
      parentId: rootMessage.id,
    };

    // Получили изменение 8, но ещё не получили 6 и 7.
    await updateMessageHistory(queryClient, conversationId, [reply8]);

    closeHistory();

    const closeOtherHistory = openHistory(otherConversationId);

    // Ответ приходит, пока первая переписка закрыта.
    await updateMessageHistory(queryClient, conversationId, [reply6]);

    await vi.advanceTimersByTimeAsync(1_500);

    // Для закрытой переписки дополнительный sync не выполняется.
    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);

    closeOtherHistory();

    const reply7: Message = {
      ...createMessage("7"),
      parentId: rootMessage.id,
    };

    const message9 = createMessage("9");

    queryClient.setQueryData<MessageHistoryData>(historyQueryKey, {
      pages: [
        {
          messages: [rootMessage, message9],
          hasMore: false,
          lastChangeSeq: "9",
        },
      ],
      pageParams: [null],
    });

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [reply7, reply8, message9],
      hasMore: false,
      lastChangeSeq: "9",
    });

    observeHistory(conversationId);

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(3);

    expect(socketMock.emitWithAck).toHaveBeenLastCalledWith("message:sync", {
      conversationId,
      afterChangeSeq: "6",
    });
  });

  it("отменяет таймеры и подписку при уничтожении менеджера", async () => {
    openHistory();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    await updateMessageHistory(queryClient, conversationId, [
      createMessage("7"),
    ]);

    manager.dispose();

    await vi.advanceTimersByTimeAsync(1_500);

    openHistory(otherConversationId);

    await vi.advanceTimersByTimeAsync(3_000);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();
  });

  it("учитывает ответ незагруженной ветки в едином курсоре переписки", async () => {
    const history = createHistory();
    const parentId = history.pages[0].messages[0].id;

    openHistory(conversationId, history);
    connect();

    await vi.advanceTimersByTimeAsync(0);

    const reply: Message = {
      ...createMessage("6"),
      parentId,
    };

    await updateMessageHistory(queryClient, conversationId, [reply]);

    await updateMessageHistory(queryClient, conversationId, [
      createMessage("7"),
    ]);

    await vi.advanceTimersByTimeAsync(1_500);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    expect(
      queryClient.getQueryState(
        getThreadHistoryQueryKey(conversationId, parentId),
      ),
    ).toBeUndefined();

    disconnect();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);

    expect(socketMock.emitWithAck).toHaveBeenLastCalledWith("message:sync", {
      conversationId,
      afterChangeSeq: "7",
    });
  });
  it("не продвигает курсор по новому HTTP-снимку без синхронизации", async () => {
    const history = createHistory();
    const parentId = history.pages[0].messages[0].id;

    openHistory(conversationId, history);
    connect();

    await vi.advanceTimersByTimeAsync(0);

    const reply6: Message = {
      ...createMessage("6"),
      parentId,
    };

    const reply7: Message = {
      ...createMessage("7"),
      parentId,
    };

    const rootMessage8 = createMessage("8");

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [reply6, reply7, rootMessage8],
      hasMore: false,
      lastChangeSeq: "8",
    });

    queryClient.setQueryData<MessageHistoryData>(historyQueryKey, {
      pages: [
        {
          messages: [...history.pages[0].messages, rootMessage8],
          hasMore: false,
          lastChangeSeq: "8",
        },
      ],
      pageParams: [null],
    });

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);

    expect(socketMock.emitWithAck).toHaveBeenLastCalledWith("message:sync", {
      conversationId,
      afterChangeSeq: "5",
    });
  });
  it("восстанавливает пропущенный ответ без загрузки закрытой ветки", async () => {
    const initialHistory = createHistory();
    const root = initialHistory.pages[0].messages[0];

    let serverPage: MessagePage = initialHistory.pages[0];

    queryClient.setQueryData(historyQueryKey, initialHistory);
    observeHistory(conversationId, () => Promise.resolve(serverPage));

    const threadKey = getThreadHistoryQueryKey(conversationId, root.id);

    queryClient.setQueryData<MessageHistoryData>(threadKey, {
      pages: [
        {
          messages: [],
          hasMore: false,
          lastChangeSeq: "5",
        },
      ],
      pageParams: [null],
    });

    const response = Promise.withResolvers<MessagePage>();
    const queryFn = vi.fn(() => response.promise);

    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: threadKey,
      queryFn,
      meta: {
        threadHistoryConversationId: conversationId,
        threadHistoryParentId: root.id,
      },
      initialPageParam: null as string | null,
      getNextPageParam: () => undefined,
    });

    const unsubscribe = observer.subscribe(() => {});
    unsubscribe();

    const message6 = createMessage("6");

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [message6],
      hasMore: false,
      lastChangeSeq: "6",
    });

    connect();
    await vi.advanceTimersByTimeAsync(0);

    // Устаревший кэш закрытой ветки удалён без HTTP-запроса.
    expect(queryFn).not.toHaveBeenCalled();
    expect(queryClient.getQueryState(threadKey)).toBeUndefined();

    const reply7: Message = {
      ...createMessage("7"),
      parentId: root.id,
    };

    const message8 = createMessage("8");

    serverPage = {
      messages: [
        {
          ...root,
          replyCount: 1,
          lastReplyAt: reply7.createdAt,
          replyParticipantIds: [userId],
        },
        message6,
        message8,
      ],
      hasMore: false,
      lastChangeSeq: "8",
    };

    // Пропускаем ответ 7 и получаем корневое сообщение 8.
    await updateMessageHistory(queryClient, conversationId, [message8]);

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [reply7, message8],
      hasMore: false,
      lastChangeSeq: "8",
    });

    await vi.advanceTimersByTimeAsync(1_500);

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(2, "message:sync", {
      conversationId,
      afterChangeSeq: "6",
    });

    const history =
      queryClient.getQueryData<MessageHistoryData>(historyQueryKey);

    expect(history?.pages[0].messages.map((message) => message.seq)).toEqual([
      "5",
      "6",
      "8",
    ]);

    expect(history?.pages[0].messages[0].replyCount).toBe(1);

    expect(queryFn).not.toHaveBeenCalled();
    expect(queryClient.getQueryState(threadKey)).toBeUndefined();

    // Проверяем, что курсор продвинулся с учётом пропущенного ответа.
    disconnect();
    connect();

    await vi.advanceTimersByTimeAsync(0);

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(3, "message:sync", {
      conversationId,
      afterChangeSeq: "8",
    });
  });
  it.each([true, false])(
    "восстанавливает устаревшую историю ветки (ветка открыта: %s)",
    async (isOpen) => {
      const history = createHistory();

      const root = history.pages[0].messages[0];

      const reply: Message = {
        ...createMessage("6"),
        parentId: root.id,
      };

      history.pages[0] = {
        messages: [
          {
            ...root,
            replyCount: 1,
            lastReplyAt: reply.createdAt,
            replyParticipantIds: [userId],
          },
        ],
        hasMore: false,
        lastChangeSeq: "6",
      };

      openHistory(conversationId, history);

      const threadKey = getThreadHistoryQueryKey(conversationId, root.id);

      queryClient.setQueryData<MessageHistoryData>(threadKey, {
        pages: [
          {
            messages: [],
            hasMore: false,
            lastChangeSeq: "5",
          },
        ],
        pageParams: [null],
      });

      const queryFn = vi.fn(async (): Promise<MessagePage> => ({
        messages: [reply],
        hasMore: false,
        lastChangeSeq: "6",
      }));

      const observerOptions = {
        queryKey: threadKey,
        queryFn,
        meta: {
          threadHistoryConversationId: conversationId,
          threadHistoryParentId: root.id,
        },
        initialPageParam: null as string | null,
        getNextPageParam: () => undefined,
        staleTime: Infinity,
      };

      const observer = new InfiniteQueryObserver(queryClient, observerOptions);

      const unsubscribe = observer.subscribe(() => {});
      let unsubscribeReopened: (() => void) | undefined;

      if (!isOpen) {
        unsubscribe();
      }

      try {
        connect();

        await vi.advanceTimersByTimeAsync(0);

        expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

        expect(socketMock.emitWithAck).toHaveBeenCalledWith("message:sync", {
          conversationId,
          afterChangeSeq: "6",
        });

        if (!isOpen) {
          expect(queryFn).not.toHaveBeenCalled();
          expect(queryClient.getQueryState(threadKey)).toBeUndefined();

          // При повторном открытии получаем актуальную историю с сервера.
          const reopenedObserver = new InfiniteQueryObserver(
            queryClient,
            observerOptions,
          );

          unsubscribeReopened = reopenedObserver.subscribe(() => {});

          await vi.advanceTimersByTimeAsync(0);
        }

        expect(queryFn).toHaveBeenCalledOnce();

        const updatedHistory =
          queryClient.getQueryData<MessageHistoryData>(threadKey);

        expect(updatedHistory?.pages[0].messages).toEqual([reply]);
      } finally {
        if (isOpen) {
          unsubscribe();
        }

        unsubscribeReopened?.();
      }
    },
  );
  it.each([401, 403, 404])(
    "не возобновляет синхронизацию после ошибки доступа HTTP %i",
    async (status) => {
      const request = vi
        .fn<() => Promise<MessagePage>>()
        .mockResolvedValue(createHistory().pages[0]);

      queryClient.setQueryData(historyQueryKey, createHistory());

      observeHistory(conversationId, request);

      connect();

      await vi.advanceTimersByTimeAsync(0);

      expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

      request.mockRejectedValue(new ApiError(status, undefined));

      await queryClient.refetchQueries({
        queryKey: historyQueryKey,
        exact: true,
      });

      expect(queryClient.getQueryState(historyQueryKey)?.error).toMatchObject({
        status,
      });

      disconnect();
      connect();

      await vi.advanceTimersByTimeAsync(0);

      expect(socketMock.emitWithAck).toHaveBeenCalledOnce();
    },
  );

  it.each([true, false])(
    "перепроверяет основную историю после 404 ветки (доступ: %s)",
    async (canReadRoot) => {
      const history = createHistory();
      const root = history.pages[0].messages[0];

      const request = vi
        .fn<() => Promise<MessagePage>>()
        .mockResolvedValueOnce(history.pages[0]);

      if (canReadRoot) {
        request.mockResolvedValue(history.pages[0]);
      } else {
        request.mockRejectedValue(new ApiError(404, undefined));
      }

      await queryClient.fetchInfiniteQuery({
        queryKey: historyQueryKey,
        queryFn: request,
        meta: {
          messageHistoryConversationId: conversationId,
        },
        initialPageParam: null,
        getNextPageParam: () => undefined,
      });

      const threadKey = getThreadHistoryQueryKey(conversationId, root.id);

      await expect(
        queryClient.fetchInfiniteQuery({
          queryKey: threadKey,
          queryFn: () => Promise.reject(new ApiError(404, undefined)),
          meta: {
            threadHistoryConversationId: conversationId,
            threadHistoryParentId: root.id,
          },
          initialPageParam: null,
          getNextPageParam: () => undefined,
        }),
      ).rejects.toMatchObject({ status: 404 });

      await vi.advanceTimersByTimeAsync(0);

      expect(request).toHaveBeenCalledTimes(2);

      if (canReadRoot) {
        expect(queryClient.getQueryState(historyQueryKey)?.status).toBe(
          "success",
        );

        expect(queryClient.getQueryState(threadKey)?.error).toMatchObject({
          status: 404,
        });
      } else {
        expect(queryClient.getQueryState(historyQueryKey)?.error).toMatchObject(
          { status: 404 },
        );

        expect(queryClient.getQueryState(threadKey)).toBeUndefined();
      }
    },
  );
});
