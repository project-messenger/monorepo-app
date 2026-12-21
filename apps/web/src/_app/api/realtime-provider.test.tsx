import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { API_URL } from "@/shared/config";

const socketMock = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket = {
    connected: false,
    connect: vi.fn(() => {
      socket.connected = true;
    }),
    disconnect: vi.fn(() => {
      socket.connected = false;
    }),
    on: vi.fn((event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, handler);
    }),
    off: vi.fn((event: string) => {
      handlers.delete(event);
    }),
  };
  const io = vi.fn(() => socket);
  return { handlers, socket, io };
});

vi.mock("socket.io-client", () => ({ io: socketMock.io }));

const authRefetch = vi.hoisted(() =>
  vi.fn(async () => ({ data: { id: "user-1" } })),
);
const authMock = vi.hoisted(() => ({
  current: {
    data: { id: "user-1" },
    refetch: authRefetch,
  } as {
    data: { id: string } | null;
    refetch: typeof authRefetch;
  },
}));

vi.mock("@/features/auth", () => ({
  useAuth: () => authMock.current,
}));

import { RealtimeProvider } from "./realtime-provider";

function renderProvider() {
  const queryClient = new QueryClient();
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RealtimeProvider>
        <div>Контент</div>
      </RealtimeProvider>
    </QueryClientProvider>,
  );
  return { queryClient, view };
}

function predicateOf(
  call: unknown[],
): (query: { queryKey: unknown[] }) => boolean {
  return (call[0] as { predicate: (query: { queryKey: unknown[] }) => boolean })
    .predicate;
}

describe("RealtimeProvider", () => {
  beforeEach(() => {
    socketMock.handlers.clear();
    socketMock.io.mockClear();
    socketMock.socket.connect.mockClear();
    socketMock.socket.disconnect.mockClear();
    socketMock.socket.on.mockClear();
    socketMock.socket.off.mockClear();
    socketMock.socket.connected = false;
    authRefetch.mockReset();
    authRefetch.mockImplementation(async () => ({ data: { id: "user-1" } }));
    authMock.current = { data: { id: "user-1" }, refetch: authRefetch };
  });

  it("открывает WebSocket-соединение с cookie и очищает обработчики при размонтировании", () => {
    const { view } = renderProvider();

    expect(socketMock.io).toHaveBeenCalledWith(API_URL, {
      withCredentials: true,
      autoConnect: false,
      transports: ["websocket"],
    });
    expect(socketMock.socket.connect).toHaveBeenCalled();
    view.unmount();
    expect(socketMock.socket.disconnect).toHaveBeenCalled();
    expect(socketMock.socket.off).toHaveBeenCalledWith(
      "message:new",
      expect.any(Function),
    );
    expect(socketMock.handlers.size).toBe(0);
  });

  it("не подключается без сессии", () => {
    authMock.current = { data: null, refetch: authRefetch };
    renderProvider();
    expect(socketMock.socket.connect).not.toHaveBeenCalled();
  });

  it("инвалидирует PR задач по github:pull_requests_updated и сообщения по message:new", async () => {
    const { queryClient } = renderProvider();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    socketMock.handlers.get("github:pull_requests_updated")?.({
      taskIds: ["task-1", "task-2"],
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(2));
    const prPredicate = predicateOf(invalidate.mock.calls[0] as unknown[]);
    expect(
      prPredicate({
        queryKey: ["/api/workspaces/w/projects/p/tasks/task-1/pull-requests"],
      }),
    ).toBe(true);
    expect(
      prPredicate({
        queryKey: ["/api/workspaces/w/projects/p/tasks/task-3/pull-requests"],
      }),
    ).toBe(false);
    const secondPredicate = predicateOf(invalidate.mock.calls[1] as unknown[]);
    expect(
      secondPredicate({
        queryKey: ["/api/workspaces/w/projects/p/tasks/task-2/pull-requests"],
      }),
    ).toBe(true);

    invalidate.mockClear();
    socketMock.handlers.get("message:new")?.({
      id: "m-1",
      conversationId: "conv-1",
      kind: "integration",
      userId: null,
      text: "PR открыт",
      parentId: null,
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
    const messagesPredicate = predicateOf(
      invalidate.mock.calls[0] as unknown[],
    );
    expect(
      messagesPredicate({
        queryKey: ["/api/conversations/conv-1/messages", { limit: 50 }],
      }),
    ).toBe(true);
    expect(
      messagesPredicate({
        queryKey: [
          "/api/conversations/conv-1/messages/m-1/replies",
          { limit: 50 },
        ],
      }),
    ).toBe(true);
    expect(
      messagesPredicate({ queryKey: ["/api/conversations/conv-2/messages"] }),
    ).toBe(false);
  });

  it("инвалидирует только запросы проекта по событиям задач", async () => {
    const { queryClient } = renderProvider();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    socketMock.handlers.get("task:updated")?.({
      id: "task-1",
      projectId: "project-a",
    });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
    const predicate = predicateOf(invalidate.mock.calls[0] as unknown[]);
    expect(
      predicate({
        queryKey: ["/api/workspaces/w/projects/project-a/board"],
      }),
    ).toBe(true);
    expect(
      predicate({
        queryKey: ["/api/workspaces/w/projects/project-a/tasks/task-1"],
      }),
    ).toBe(true);
    expect(
      predicate({
        queryKey: ["/api/workspaces/w/projects/project-b/board"],
      }),
    ).toBe(false);
    expect(
      predicate({
        queryKey: [
          "/api/workspaces/w/projects/project-a/tasks/task-1/pull-requests",
        ],
      }),
    ).toBe(false);

    invalidate.mockClear();
    socketMock.handlers.get("task:deleted")?.({ taskId: "task-1" });
    await waitFor(() => expect(invalidate).toHaveBeenCalledTimes(1));
    const deletedPredicate = predicateOf(invalidate.mock.calls[0] as unknown[]);
    expect(
      deletedPredicate({
        queryKey: ["/api/workspaces/w/projects/project-a/tasks/task-1"],
      }),
    ).toBe(true);
    expect(
      deletedPredicate({
        queryKey: ["/api/workspaces/w/projects/project-a/tasks/task-2"],
      }),
    ).toBe(false);
  });

  it("перечитывает данные после переподключения", async () => {
    const { queryClient } = renderProvider();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    socketMock.handlers.get("connect")?.();
    await waitFor(() => expect(invalidate).toHaveBeenCalled());
  });

  it("проверяет сессию при connect_error unauthorized и переподключается", async () => {
    renderProvider();
    socketMock.socket.connect.mockClear();
    socketMock.socket.connected = false;

    socketMock.handlers.get("connect_error")?.(new Error("unauthorized"));
    await waitFor(() => expect(authRefetch).toHaveBeenCalled());
    await waitFor(() => expect(socketMock.socket.connect).toHaveBeenCalled());
  });

  it("обрабатывает exception 401 и переподключается после проверки сессии", async () => {
    renderProvider();
    socketMock.socket.connect.mockClear();
    socketMock.socket.connected = true;

    await act(async () => {
      socketMock.handlers.get("exception")?.({ statusCode: 401 });
    });
    expect(socketMock.socket.disconnect).toHaveBeenCalled();
    await waitFor(() => expect(authRefetch).toHaveBeenCalled());
    await waitFor(() => expect(socketMock.socket.connect).toHaveBeenCalled());
  });

  it("повторяет подключение после connect_error unavailable", async () => {
    vi.useFakeTimers();
    try {
      renderProvider();
      socketMock.socket.connect.mockClear();
      socketMock.handlers.get("connect_error")?.(new Error("unavailable"));
      await vi.advanceTimersByTimeAsync(5000);
      expect(socketMock.socket.connect).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
