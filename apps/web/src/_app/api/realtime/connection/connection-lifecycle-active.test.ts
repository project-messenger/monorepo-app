import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import { getActiveConnection } from "@/shared/realtime";

import { setupRealtimeConnection } from "./connection-lifecycle";
import { recoverSession } from "./session-recovery";
import { useTypingStore } from "@/entities/conversation";
import { TypingChangedPayload } from "@app/shared";

const socketMock = vi.hoisted(() => ({
  active: false,
  connected: false,
  connect: vi.fn(),
  disconnect: vi.fn(),
  on: vi.fn<(event: string, handler: (...args: unknown[]) => void) => void>(),
  off: vi.fn<(event: string, handler: (...args: unknown[]) => void) => void>(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socketMock,
}));

vi.mock("./session-recovery", () => ({
  recoverSession: vi.fn(),
}));

const recoverSessionMock = vi.mocked(recoverSession);

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const otherUser: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000002",
  name: "Максим Волков",
  email: "maxim@example.com",
};

function emitSocketEvent(
  event: "connect" | "disconnect" | "exception" | "typing:changed",
  ...args: unknown[]
) {
  const handler = socketMock.on.mock.calls.find(
    ([eventName]) => eventName === event,
  )?.[1];

  expect(handler).toBeDefined();

  handler?.(...args);
}

function connectSocket() {
  socketMock.active = true;
  socketMock.connected = true;

  emitSocketEvent("connect");
}

function disconnectSocket() {
  socketMock.connected = false;

  emitSocketEvent("disconnect", "transport close");
}

describe("Жизненный цикл активного WebSocket-соединения", () => {
  let queryClient: QueryClient;
  let disposeConnection: (() => void) | undefined;

  function stopConnection() {
    disposeConnection?.();
    disposeConnection = undefined;
  }

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    });

    queryClient.setQueryData(sessionQueryKey, user);

    socketMock.disconnect.mockImplementation(() => {
      socketMock.active = false;
      socketMock.connected = false;
    });

    disposeConnection = setupRealtimeConnection({
      userId: user.id,
      queryClient,
    });
  });

  afterEach(() => {
    stopConnection();
    queryClient.clear();

    socketMock.active = false;
    socketMock.connected = false;

    vi.resetAllMocks();
  });

  it("регистрирует соединение только после успешного подключения", () => {
    expect(getActiveConnection()).toBeUndefined();

    connectSocket();

    expect(getActiveConnection()?.isCurrent()).toBe(true);
  });

  it("заменяет регистрацию при переподключении", () => {
    connectSocket();

    const previousConnection = getActiveConnection();

    expect(previousConnection?.isCurrent()).toBe(true);

    disconnectSocket();

    expect(getActiveConnection()).toBeUndefined();
    expect(previousConnection?.isCurrent()).toBe(false);

    connectSocket();

    const currentConnection = getActiveConnection();

    expect(currentConnection).not.toBe(previousConnection);
    expect(currentConnection?.isCurrent()).toBe(true);
    expect(previousConnection?.isCurrent()).toBe(false);
  });

  it("запрещает доступ к сокету во время восстановления сессии", async () => {
    const recovery = Promise.withResolvers<"valid">();

    recoverSessionMock.mockReturnValue(recovery.promise);

    connectSocket();

    const connection = getActiveConnection();

    expect(connection?.isCurrent()).toBe(true);

    emitSocketEvent("exception", {
      status: "error",
      message: "Unauthorized",
      statusCode: 401,
    });

    expect(socketMock.connected).toBe(true);
    expect(getActiveConnection()).toBeUndefined();
    expect(connection?.isCurrent()).toBe(false);

    stopConnection();

    recovery.resolve("valid");

    await recovery.promise;
  });

  it.each([
    { name: "завершении сессии", session: null },
    { name: "смене пользователя", session: otherUser },
  ])("запрещает доступ при $name", ({ session }) => {
    connectSocket();

    const connection = getActiveConnection();

    expect(connection?.isCurrent()).toBe(true);

    queryClient.setQueryData<User | null>(sessionQueryKey, session);

    expect(getActiveConnection()).toBeUndefined();
    expect(connection?.isCurrent()).toBe(false);
  });

  it("отменяет регистрацию при завершении жизненного цикла", () => {
    connectSocket();

    const connection = getActiveConnection();

    expect(connection?.isCurrent()).toBe(true);

    stopConnection();

    expect(getActiveConnection()).toBeUndefined();
    expect(connection?.isCurrent()).toBe(false);
  });

  describe("Индикатор набора", () => {
    const conversationId = "6f1c1c3e-0000-4000-8000-000000000003";

    const typingPayload: TypingChangedPayload = {
      conversationId,
      parentId: null,
      userId: otherUser.id,
      isTyping: true,
    };

    let unregisterScope: () => void;

    beforeEach(() => {
      unregisterScope = useTypingStore.getState().registerScope(conversationId);
    });

    afterEach(() => {
      unregisterScope();
    });

    function getTypingUsers() {
      return useTypingStore.getState().typingUsersByScope;
    }

    it("обрабатывает событие набора другого пользователя", () => {
      connectSocket();

      emitSocketEvent("typing:changed", typingPayload);

      expect(getTypingUsers()).toEqual({
        [conversationId]: [otherUser.id],
      });
    });

    it("игнорирует события собственного пользователя", () => {
      connectSocket();

      emitSocketEvent("typing:changed", {
        ...typingPayload,
        userId: user.id,
      });

      expect(getTypingUsers()).toEqual({});
    });

    it("игнорирует события без активного соединения", () => {
      emitSocketEvent("typing:changed", typingPayload);

      expect(getTypingUsers()).toEqual({});
    });

    it("сбрасывает индикатор при отключении соединения", () => {
      connectSocket();

      emitSocketEvent("typing:changed", typingPayload);

      expect(getTypingUsers()[conversationId]).toEqual([otherUser.id]);

      disconnectSocket();

      expect(getTypingUsers()).toEqual({});
    });

    it("не восстанавливает устаревший индикатор при переподключении", () => {
      connectSocket();

      emitSocketEvent("typing:changed", typingPayload);

      disconnectSocket();
      connectSocket();

      expect(getTypingUsers()).toEqual({});

      emitSocketEvent("typing:changed", typingPayload);

      expect(getTypingUsers()[conversationId]).toEqual([otherUser.id]);
    });

    it("игнорирует события неактуальной сессии", () => {
      connectSocket();

      queryClient.setQueryData<User | null>(sessionQueryKey, otherUser);

      emitSocketEvent("typing:changed", typingPayload);

      expect(getTypingUsers()).toEqual({});
    });

    it("очищает индикаторы и удаляет подписку при завершении соединения", () => {
      connectSocket();

      emitSocketEvent("typing:changed", typingPayload);

      const handler = socketMock.on.mock.calls.find(
        ([eventName]) => eventName === "typing:changed",
      )?.[1];

      expect(handler).toBeDefined();

      stopConnection();

      expect(getTypingUsers()).toEqual({});
      expect(socketMock.off).toHaveBeenCalledWith("typing:changed", handler);
    });
  });
});
