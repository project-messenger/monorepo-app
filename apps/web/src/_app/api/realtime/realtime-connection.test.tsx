import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ROUTES } from "@/shared/config";
import { recoverSession } from "./session-recovery";

import { sessionQueryKey, type User } from "@/shared/api";
import { disposeSocket, useConnectionStore } from "@/shared/realtime";

import { RealtimeConnection } from "./realtime-connection";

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

const router = vi.hoisted(() => ({
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => router,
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

function renderConnection(currentUser: User | null) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  queryClient.setQueryData(sessionQueryKey, currentUser);

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RealtimeConnection />
      </QueryClientProvider>,
    ),
  };
}

function emitSocketEvent(
  event: "connect" | "disconnect" | "connect_error" | "exception",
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

    unmount();

    expect(socket.off).toHaveBeenCalledWith("connect", expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith("disconnect", expect.any(Function));
    expect(socket.off).toHaveBeenCalledWith(
      "connect_error",
      expect.any(Function),
    );
    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(socket.off).toHaveBeenCalledWith("exception", expect.any(Function));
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
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it("не дублирует проверку сессии при exception и disconnect", async () => {
    vi.useFakeTimers();
    recoverSessionMock.mockResolvedValue("valid");

    renderConnection(user);

    emitSocketEvent("connect");

    emitSocketEvent("exception", {
      status: "error",
      message: "Unauthorized",
      statusCode: 401,
    });

    emitSocketEvent("disconnect", "io server disconnect");

    expect(recoverSessionMock).toHaveBeenCalledOnce();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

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
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(socket.connect).toHaveBeenCalledOnce();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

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
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(recoverSessionMock).toHaveBeenCalledTimes(2);
    expect(socket.connect).toHaveBeenCalledOnce();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    expect(socket.connect).toHaveBeenCalledTimes(2);
  });

  it("перенаправляет на страницу входа при завершении сессии", async () => {
    recoverSessionMock.mockImplementation(async (queryClient) => {
      queryClient.setQueryData(sessionQueryKey, null);

      return "expired";
    });

    renderConnection(user);

    emitSocketEvent("connect_error", new Error("unauthorized"));

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith(ROUTES.LOGIN);
      expect(useConnectionStore.getState().status).toBe("offline");
    });

    expect(socket.connect).toHaveBeenCalledOnce();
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
});
