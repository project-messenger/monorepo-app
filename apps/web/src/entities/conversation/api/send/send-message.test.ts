import type {
  Message,
  MessageError,
  SendMessageAck,
  SendMessagePayload,
} from "@app/shared";
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getConversationsControllerFindDirectMessagesQueryKey,
  sessionQueryKey,
  type DirectMessage,
  type MessagePage,
  type User,
} from "@/shared/api";
import {
  disposeSocket,
  getSocket,
  registerActiveConnection,
} from "@/shared/realtime";

import type { MessageHistoryData } from "../history/message-history-cache";
import {
  getMessageHistoryQueryKey,
  getThreadHistoryQueryKey,
} from "../history/message-history-query-key";
import { sendMessage, type SendMessageResult } from "./send-message";

const socketMock = vi.hoisted(() => ({
  connected: false,
  disconnect: vi.fn(),
  timeout: vi.fn(),
  emitWithAck:
    vi.fn<
      (
        event: "message:send",
        payload: SendMessagePayload,
      ) => Promise<SendMessageAck>
    >(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socketMock,
}));

const payload: SendMessagePayload = {
  conversationId: "6f1c1c3e-0000-4000-8000-000000000001",
  clientId: "6f1c1c3e-0000-4000-8000-000000000002",
  text: "Новое сообщение",
};

const message: Message = {
  ...payload,
  id: "1",
  seq: "1",
  changeSeq: "1",
  kind: "user",
  userId: "6f1c1c3e-0000-4000-8000-000000000003",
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
};

const emptyPage: MessagePage = {
  messages: [],
  hasMore: false,
  lastChangeSeq: "0",
};

const queryKey = getMessageHistoryQueryKey(payload.conversationId);

function getSentResult(result: SendMessageResult) {
  if (result.status !== "sent") {
    throw new Error(`Ожидался успешный результат, получен ${result.status}`);
  }

  return result;
}

describe("sendMessage", () => {
  let queryClient: QueryClient;

  function setEmptyHistory() {
    queryClient.setQueryData<MessageHistoryData>(queryKey, {
      pages: [emptyPage],
      pageParams: [null],
    });
  }

  function getMessages() {
    return queryClient.getQueryData<MessageHistoryData>(queryKey)?.pages[0]
      ?.messages;
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    queryClient.setQueryData<User>(sessionQueryKey, {
      id: "6f1c1c3e-0000-4000-8000-000000000003",
      name: "Максим Волков",
      email: "max@example.com",
    });

    socketMock.connected = true;
    socketMock.timeout.mockReturnValue(socketMock);

    registerActiveConnection(getSocket(), () => true);
  });

  afterEach(() => {
    disposeSocket();
    queryClient.clear();

    socketMock.connected = false;

    vi.resetAllMocks();
  });

  it("не отправляет сообщение без активного соединения", async () => {
    disposeSocket();

    expect(await sendMessage(queryClient, payload)).toEqual({
      status: "retry",
      reason: "connection_unavailable",
    });

    expect(socketMock.emitWithAck).not.toHaveBeenCalled();
  });

  it("применяет успешный ack без дублирования при повторной отправке", async () => {
    setEmptyHistory();

    socketMock.emitWithAck.mockResolvedValue({
      ok: true,
      message,
    });

    const first = getSentResult(await sendMessage(queryClient, payload));

    expect(first.message).toEqual(message);
    expect(await first.historyUpdate).toBe(true);

    const second = getSentResult(await sendMessage(queryClient, payload));

    expect(await second.historyUpdate).toBe(true);

    expect(socketMock.timeout).toHaveBeenCalledWith(10_000);

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(
      1,
      "message:send",
      payload,
    );

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(
      2,
      "message:send",
      payload,
    );

    expect(getMessages()).toEqual([message]);
  });

  it("различает временные и постоянные ошибки отправки", async () => {
    socketMock.emitWithAck.mockRejectedValueOnce(new Error("Timeout"));

    expect(await sendMessage(queryClient, payload)).toEqual({
      status: "retry",
      reason: "ack_failed",
    });

    const errors: MessageError[] = [
      "unavailable",
      "invalid_payload",
      "not_found",
      "read_only",
    ];

    for (const error of errors) {
      socketMock.emitWithAck.mockResolvedValueOnce({
        ok: false,
        error,
      });

      expect(await sendMessage(queryClient, payload)).toEqual({
        status: error === "unavailable" ? "retry" : "failed",
        reason: error,
      });
    }

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: false,
      error: "rate_limited",
      retryAfterMs: 500,
    });

    expect(await sendMessage(queryClient, payload)).toEqual({
      status: "retry",
      reason: "rate_limited",
    });
  });

  it.each([
    { name: "получении ack", resolveAck: true },
    { name: "отсутствии ack", resolveAck: false },
  ])(
    "отменяет обработку при $name устаревшего соединения",
    async ({ resolveAck }) => {
      setEmptyHistory();

      const response = Promise.withResolvers<SendMessageAck>();

      socketMock.emitWithAck.mockReturnValueOnce(response.promise);

      const sending = sendMessage(queryClient, payload);

      registerActiveConnection(getSocket(), () => true);

      if (resolveAck) {
        response.resolve({
          ok: true,
          message,
        });
      } else {
        response.reject(new Error("Timeout"));
      }

      expect(await sending).toEqual({
        status: "cancelled",
      });

      expect(getMessages()).toEqual([]);
    },
  );

  it("подтверждает отправку и обновляет список без создания истории", async () => {
    const workspaceId = "6f1c1c3e-0000-4000-8000-000000000005";

    const listQueryKey =
      getConversationsControllerFindDirectMessagesQueryKey(workspaceId);

    const conversation: DirectMessage = {
      id: payload.conversationId,
      workspaceId,
      otherUser: {
        id: "6f1c1c3e-0000-4000-8000-000000000006",
        name: "Максим",
        isMember: true,
      },
      lastChangeSeq: "0",
      lastReadSeq: "0",
      unreadCount: 0,
      mentionCount: 0,
      firstUnreadSeq: null,
      lastMessageAt: null,
      createdAt: "2026-12-20T09:00:00.000Z",
    };

    await queryClient.fetchQuery({
      queryKey: listQueryKey,
      queryFn: () => Promise.resolve([conversation]),
      meta: {
        directMessagesWorkspaceId: workspaceId,
      },
    });

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      message,
    });

    const result = getSentResult(await sendMessage(queryClient, payload));

    expect(result.message).toEqual(message);
    expect(await result.historyUpdate).toBe(false);
    expect(queryClient.getQueryState(queryKey)).toBeUndefined();

    expect(queryClient.getQueryData(listQueryKey)).toEqual([
      {
        ...conversation,
        lastChangeSeq: message.changeSeq,
        lastMessageAt: message.createdAt,
      },
    ]);
  });

  it("применяет только актуальные отложенные обновления истории", async () => {
    const response = Promise.withResolvers<MessagePage>();

    const loading = queryClient.infiniteQuery({
      queryKey,
      queryFn: () => response.promise,
      initialPageParam: null,
      getNextPageParam: () => undefined,
    });

    const nextPayload: SendMessagePayload = {
      ...payload,
      clientId: "6f1c1c3e-0000-4000-8000-000000000004",
    };

    const nextMessage: Message = {
      ...message,
      id: "2",
      seq: "2",
      changeSeq: "2",
      clientId: nextPayload.clientId,
    };

    socketMock.emitWithAck
      .mockResolvedValueOnce({
        ok: true,
        message,
      })
      .mockResolvedValueOnce({
        ok: true,
        message: nextMessage,
      });

    const first = getSentResult(await sendMessage(queryClient, payload));

    expect(getMessages()).toBeUndefined();

    registerActiveConnection(getSocket(), () => true);

    const second = getSentResult(await sendMessage(queryClient, nextPayload));

    expect(getMessages()).toBeUndefined();

    response.resolve(emptyPage);

    await loading;

    expect(await first.historyUpdate).toBe(false);
    expect(await second.historyUpdate).toBe(true);

    expect(getMessages()).toEqual([nextMessage]);
  });

  it.each([true, false])(
    "обрабатывает повторный ack ответа при наличии кэша ветки: %s",
    async (hasThreadHistory) => {
      setEmptyHistory();

      const parentId = "101";

      const threadKey = getThreadHistoryQueryKey(
        payload.conversationId,
        parentId,
      );

      if (hasThreadHistory) {
        queryClient.setQueryData<MessageHistoryData>(threadKey, {
          pages: [emptyPage],
          pageParams: [null],
        });
      }

      const threadPayload: SendMessagePayload = {
        ...payload,
        parentId,
      };

      const reply: Message = {
        ...message,
        parentId,
      };

      socketMock.emitWithAck.mockResolvedValue({
        ok: true,
        message: reply,
      });

      const first = getSentResult(
        await sendMessage(queryClient, threadPayload),
      );

      const second = getSentResult(
        await sendMessage(queryClient, threadPayload),
      );

      expect(await first.historyUpdate).toBe(hasThreadHistory);
      expect(await second.historyUpdate).toBe(hasThreadHistory);

      expect(getMessages()).toEqual([]);

      const threadHistory =
        queryClient.getQueryData<MessageHistoryData>(threadKey);

      expect(threadHistory?.pages[0].messages).toEqual(
        hasThreadHistory ? [reply] : undefined,
      );

      if (!hasThreadHistory) {
        expect(queryClient.getQueryState(threadKey)).toBeUndefined();
      }
    },
  );

  it.each([
    { name: "parentId", changes: { parentId: "102" } },
    { name: "clientId", changes: { clientId: crypto.randomUUID() } },
    {
      name: "conversationId",
      changes: { conversationId: crypto.randomUUID() },
    },
    { name: "userId", changes: { userId: crypto.randomUUID() } },
  ])("не принимает ack при несовпадении $name", async ({ changes }) => {
    setEmptyHistory();

    const threadPayload: SendMessagePayload = {
      ...payload,
      parentId: "101",
    };

    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      message: {
        ...message,
        parentId: "101",
        ...changes,
      },
    });

    expect(await sendMessage(queryClient, threadPayload)).toEqual({
      status: "retry",
      reason: "ack_failed",
    });

    expect(getMessages()).toEqual([]);
  });
});
