import type {
  Message,
  Seq,
  SyncMessagesAck,
  SyncMessagesPayload,
} from "@app/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { disposeSocket, getSocket } from "@/shared/realtime";

import { syncConversationMessages } from "./message-sync";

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
const userId = "6f1c1c3e-0000-4000-8000-000000000002";

function createMessage(seq: Seq): Message {
  return {
    id: `message-${seq}`,
    conversationId,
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

function createOptions() {
  return {
    socket: getSocket(),
    conversationId,
    afterChangeSeq: "5",
    isCurrent: vi.fn(() => true),
    applyMessages: vi.fn<
      (messages: readonly Message[]) => boolean | Promise<boolean>
    >(() => true),
  };
}

describe("syncConversationMessages", () => {
  beforeEach(() => {
    socketMock.connected = true;
    socketMock.timeout.mockReturnValue(socketMock);
  });

  afterEach(() => {
    disposeSocket();

    socketMock.connected = false;

    vi.resetAllMocks();
  });

  it("последовательно получает и применяет все порции изменений", async () => {
    const firstPage = [
      createMessage("6"),
      createMessage("7"),
      createMessage("8"),
    ];

    const secondPage = [createMessage("9"), createMessage("10")];

    socketMock.emitWithAck
      .mockResolvedValueOnce({
        ok: true,
        messages: firstPage,
        hasMore: true,
        lastChangeSeq: "10",
      })
      .mockResolvedValueOnce({
        ok: true,
        messages: secondPage,
        hasMore: false,
        lastChangeSeq: "10",
      });

    const options = createOptions();

    const result = await syncConversationMessages(options);

    expect(socketMock.timeout).toHaveBeenCalledTimes(2);
    expect(socketMock.timeout).toHaveBeenCalledWith(10_000);

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(1, "message:sync", {
      conversationId,
      afterChangeSeq: "5",
    });

    expect(socketMock.emitWithAck).toHaveBeenNthCalledWith(2, "message:sync", {
      conversationId,
      afterChangeSeq: "8",
    });

    expect(options.applyMessages).toHaveBeenNthCalledWith(1, firstPage);

    expect(options.applyMessages).toHaveBeenNthCalledWith(2, secondPage);

    expect(result).toEqual({
      status: "synced",
      lastChangeSeq: "10",
    });
  });

  it("успешно завершает синхронизацию при отсутствии изменений", async () => {
    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [],
      hasMore: false,
      lastChangeSeq: "5",
    });

    const result = await syncConversationMessages(createOptions());

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    expect(result).toEqual({
      status: "synced",
      lastChangeSeq: "5",
    });
  });

  it("ожидает применения порции перед следующим запросом", async () => {
    const applying = Promise.withResolvers<boolean>();

    socketMock.emitWithAck
      .mockResolvedValueOnce({
        ok: true,
        messages: [createMessage("6")],
        hasMore: true,
        lastChangeSeq: "7",
      })
      .mockResolvedValueOnce({
        ok: true,
        messages: [createMessage("7")],
        hasMore: false,
        lastChangeSeq: "7",
      });

    const options = createOptions();

    options.applyMessages.mockReturnValueOnce(applying.promise);

    const synchronization = syncConversationMessages(options);

    await vi.waitFor(() => {
      expect(options.applyMessages).toHaveBeenCalledOnce();
    });

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    applying.resolve(true);

    expect(await synchronization).toEqual({
      status: "synced",
      lastChangeSeq: "7",
    });

    expect(socketMock.emitWithAck).toHaveBeenCalledTimes(2);
  });

  it("не отправляет запрос при отключённом WebSocket", async () => {
    socketMock.connected = false;

    const result = await syncConversationMessages(createOptions());

    expect(socketMock.emitWithAck).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "cancelled" });
  });

  it("возвращает состояние повторной попытки при отсутствии ack", async () => {
    socketMock.emitWithAck.mockRejectedValueOnce(
      new Error("operation has timed out"),
    );

    const result = await syncConversationMessages(createOptions());

    expect(result).toEqual({
      status: "retry",
      reason: "ack_failed",
    });
  });

  it("возвращает состояние повторной попытки при недоступности сервера", async () => {
    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: false,
      error: "unavailable",
    });

    const result = await syncConversationMessages(createOptions());

    expect(result).toEqual({
      status: "retry",
      reason: "unavailable",
    });
  });

  it.each(["not_found", "invalid_payload"] as const)(
    "не повторяет автоматически запрос при ошибке %s",
    async (error) => {
      socketMock.emitWithAck.mockResolvedValueOnce({
        ok: false,
        error,
      });

      const options = createOptions();

      const result = await syncConversationMessages(options);

      expect(options.applyMessages).not.toHaveBeenCalled();
      expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

      expect(result).toEqual({
        status: "failed",
        reason: error,
      });
    },
  );

  it("игнорирует ack устаревшей операции", async () => {
    const response = Promise.withResolvers<SyncMessagesAck>();

    socketMock.emitWithAck.mockReturnValueOnce(response.promise);

    const options = createOptions();

    const synchronization = syncConversationMessages(options);

    options.isCurrent.mockReturnValue(false);

    response.resolve({
      ok: true,
      messages: [createMessage("6")],
      hasMore: false,
      lastChangeSeq: "6",
    });

    expect(await synchronization).toEqual({
      status: "cancelled",
    });

    expect(options.applyMessages).not.toHaveBeenCalled();
  });

  it("прекращает синхронизацию, если порция не была применена", async () => {
    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [createMessage("6")],
      hasMore: true,
      lastChangeSeq: "7",
    });

    const options = createOptions();

    options.applyMessages.mockReturnValueOnce(false);

    const result = await syncConversationMessages(options);

    expect(socketMock.emitWithAck).toHaveBeenCalledOnce();

    expect(result).toEqual({
      status: "cancelled",
    });
  });

  it.each([{ messages: [] }, { messages: [createMessage("5")] }])(
    "прекращает синхронизацию при невозможности продвижения курсора: %j",
    async ({ messages }) => {
      socketMock.emitWithAck.mockResolvedValueOnce({
        ok: true,
        messages,
        hasMore: true,
        lastChangeSeq: "10",
      });

      const options = createOptions();

      const result = await syncConversationMessages(options);

      expect(socketMock.emitWithAck).toHaveBeenCalledOnce();
      expect(options.applyMessages).not.toHaveBeenCalled();

      expect(result).toEqual({
        status: "failed",
        reason: "invalid_response",
      });
    },
  );

  it("отклоняет серверный снимок старше начального курсора", async () => {
    socketMock.emitWithAck.mockResolvedValueOnce({
      ok: true,
      messages: [],
      hasMore: false,
      lastChangeSeq: "4",
    });

    const result = await syncConversationMessages(createOptions());

    expect(result).toEqual({
      status: "failed",
      reason: "invalid_response",
    });
  });
});
