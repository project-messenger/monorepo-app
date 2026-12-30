import type {
  Message,
  SendMessageAck,
  SendMessagePayload,
  SyncMessagesAck,
  SyncMessagesPayload,
} from "@app/shared";
import {
  InfiniteQueryObserver,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getMessageHistoryQueryKey,
  sendMessage,
  type MessageHistoryData,
} from "@/entities/conversation";
import { sessionQueryKey, type User } from "@/shared/api";
import { disposeSocket, useConnectionStore } from "@/shared/realtime";
import { AuthProvider } from "@/features/auth";

import { RealtimeConnection } from "./realtime-connection";

const socketMock = vi.hoisted(() => ({
  active: false,
  connected: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  timeout: vi.fn(),
  on: vi.fn<(event: string, handler: (...args: unknown[]) => void) => void>(),
  off: vi.fn<(event: string, handler: (...args: unknown[]) => void) => void>(),
  emitWithAck:
    vi.fn<
      (
        event: "message:sync" | "message:send",
        payload: SyncMessagesPayload | SendMessagePayload,
      ) => Promise<SyncMessagesAck | SendMessageAck>
    >(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socketMock,
}));

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const conversationId = "6f1c1c3e-0000-4000-8000-000000000002";
const queryKey = getMessageHistoryQueryKey(conversationId);

function createMessage(seq: string): Message {
  return {
    id: `message-${seq}`,
    conversationId,
    seq,
    changeSeq: seq,
    clientId: crypto.randomUUID(),
    kind: "user",
    userId: "6f1c1c3e-0000-4000-8000-000000000003",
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

async function emitSocketEvent(
  event: "connect" | "disconnect" | "message:new",
  ...args: unknown[]
) {
  const handler = socketMock.on.mock.calls.find(
    ([eventName]) => eventName === event,
  )?.[1];

  expect(handler).toBeDefined();

  await act(async () => {
    if (event === "connect") {
      socketMock.connected = true;
      socketMock.active = true;
    } else if (event === "disconnect") {
      socketMock.connected = false;
    }

    handler?.(...args);
  });
}

describe("RealtimeConnection: синхронизация сообщений", () => {
  afterEach(() => {
    cleanup();
    disposeSocket();

    socketMock.active = false;
    socketMock.connected = false;

    useConnectionStore.setState({ status: "offline" });

    vi.resetAllMocks();
  });

  it("синхронизирует историю при подключении, переподключении и получении ack", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          staleTime: Infinity,
          gcTime: Infinity,
        },
      },
    });

    queryClient.setQueryData(sessionQueryKey, user);

    const latestPage = {
      messages: [createMessage("5")],
      hasMore: false,
      lastChangeSeq: "5",
    };

    queryClient.setQueryData<MessageHistoryData>(queryKey, {
      pages: [latestPage],
      pageParams: [null],
    });

    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey,
      meta: {
        messageHistoryConversationId: conversationId,
      },
      queryFn: () => Promise.resolve(latestPage),
      initialPageParam: null as string | null,
      getNextPageParam: () => undefined,
    });

    const unsubscribe = observer.subscribe(() => {});

    socketMock.timeout.mockReturnValue(socketMock);

    socketMock.emitWithAck
      .mockResolvedValueOnce({
        ok: true,
        messages: [createMessage("6")],
        hasMore: false,
        lastChangeSeq: "6",
      })
      .mockResolvedValueOnce({
        ok: true,
        messages: [createMessage("8")],
        hasMore: false,
        lastChangeSeq: "8",
      });

    function getSequences() {
      return queryClient
        .getQueryData<MessageHistoryData>(queryKey)
        ?.pages[0].messages.map((message) => message.seq);
    }

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <RealtimeConnection />
          </AuthProvider>
        </QueryClientProvider>,
      );

      expect(socketMock.connect).toHaveBeenCalledOnce();

      await emitSocketEvent("connect");

      await waitFor(() => {
        expect(getSequences()).toEqual(["5", "6"]);
      });

      expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(
        1,
        "message:sync",
        {
          conversationId,
          afterChangeSeq: "5",
        },
      );

      await emitSocketEvent("message:new", createMessage("7"));

      expect(getSequences()).toEqual(["5", "6", "7"]);

      await emitSocketEvent("disconnect", "transport close");

      expect(useConnectionStore.getState().status).toBe("reconnecting");

      await emitSocketEvent("connect");

      await waitFor(() => {
        expect(getSequences()).toEqual(["5", "6", "7", "8"]);
      });

      expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(
        2,
        "message:sync",
        {
          conversationId,
          afterChangeSeq: "7",
        },
      );

      expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
      expect(useConnectionStore.getState().status).toBe("connected");
      vi.useFakeTimers();

      const sentMessage: Message = {
        ...createMessage("10"),
        userId: user.id,
      };

      const payload: SendMessagePayload = {
        conversationId,
        clientId: sentMessage.clientId,
        text: sentMessage.text,
      };

      socketMock.emitWithAck
        .mockResolvedValueOnce({
          ok: true,
          message: sentMessage,
        })
        .mockResolvedValueOnce({
          ok: true,
          messages: [createMessage("9"), sentMessage],
          hasMore: false,
          lastChangeSeq: "10",
        });

      const result = await sendMessage(queryClient, payload);

      if (result.status !== "sent") {
        throw new Error("Ожидался успешный результат отправки");
      }

      expect(await result.historyUpdate).toBe(true);

      expect(getSequences()).toEqual(["5", "6", "7", "8", "10"]);

      expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(
        3,
        "message:send",
        payload,
      );

      expect(socketMock.emitWithAck).toHaveBeenCalledTimes(3);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_500);
      });

      expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(
        4,
        "message:sync",
        {
          conversationId,
          afterChangeSeq: "8",
        },
      );

      expect(getSequences()).toEqual(["5", "6", "7", "8", "9", "10"]);
    } finally {
      cleanup();
      unsubscribe();
      queryClient.clear();
      vi.useRealTimers();
    }
  });
});
