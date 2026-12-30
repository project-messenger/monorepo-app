import type {
  Message,
  SyncMessagesAck,
  SyncMessagesPayload,
} from "@app/shared";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getMessageHistoryQueryKey,
  updateMessageHistory,
  type MessageHistoryData,
} from "@/entities/conversation";
import type { MessagePage } from "@/shared/api";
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

    manager = createMessageSyncManager({
      queryClient,
      socket: getSocket(),
      isCurrentSession: () => true,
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

  it("не применяет устаревший ack к заново открытой переписке", async () => {
    const response = Promise.withResolvers<SyncMessagesAck>();

    socketMock.emitWithAck.mockReturnValueOnce(response.promise);

    const closeHistory = openHistory();

    connect();

    closeHistory();

    queryClient.removeQueries({
      queryKey: historyQueryKey,
      exact: true,
    });

    openHistory();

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
});
