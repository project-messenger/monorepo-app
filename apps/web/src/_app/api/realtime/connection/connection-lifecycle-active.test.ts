import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import { getActiveConnection } from "@/shared/realtime";

import { setupRealtimeConnection } from "./connection-lifecycle";
import { recoverSession } from "./session-recovery";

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
  event: "connect" | "disconnect" | "exception",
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
      onSessionExpired: vi.fn(),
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
});
