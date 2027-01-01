import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { sessionQueryKey, type User } from "@/shared/api";
import {
  disposeSocket,
  getSocket,
  registerActiveConnection,
  useConnectionStore,
} from "@/shared/realtime";

import { setTyping } from "../../api/typing/set-typing";
import { useTyping } from "./use-typing";

const socketMock = vi.hoisted(() => ({
  connected: false,
  disconnect: vi.fn(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socketMock,
}));

vi.mock("../../api/typing/set-typing", () => ({
  setTyping: vi.fn(),
}));

const setTypingMock = vi.mocked(setTyping);

const user: User = {
  id: "6f1c1c3e-0000-4000-8000-000000000001",
  name: "Анна Смирнова",
  email: "anna@example.com",
};

const conversationId = "6f1c1c3e-0000-4000-8000-000000000002";

const defaultOptions = {
  userId: user.id,
  conversationId,
  parentId: null,
  enabled: true,
};

const payload = {
  conversationId,
  parentId: null,
  isTyping: true,
};

type TypingOptions = Parameters<typeof useTyping>[0];

describe("useTyping", () => {
  let queryClient: QueryClient;

  function activateConnection() {
    socketMock.connected = true;

    registerActiveConnection(getSocket(), () => true);

    useConnectionStore.getState().setStatus("connected");
  }

  function renderTyping(options: Partial<TypingOptions> = {}) {
    function Wrapper(props: { children: ReactNode }) {
      return (
        <QueryClientProvider client={queryClient}>
          {props.children}
        </QueryClientProvider>
      );
    }

    const initialProps: TypingOptions = {
      ...defaultOptions,
      ...options,
    };

    return renderHook((props) => useTyping(props), {
      initialProps,
      wrapper: Wrapper,
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();

    queryClient = new QueryClient();

    queryClient.setQueryData(sessionQueryKey, user);

    setTypingMock.mockReturnValue(true);

    activateConnection();
  });

  afterEach(() => {
    cleanup();
    disposeSocket();

    queryClient.clear();

    socketMock.connected = false;

    useConnectionStore.getState().setStatus("offline");

    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it("начинает набор только при вводе текста и завершает его при очистке поля", () => {
    const { result } = renderTyping();

    expect(setTypingMock).not.toHaveBeenCalled();

    act(() => {
      result.current.handleTypingInput("   ");
    });

    expect(setTypingMock).not.toHaveBeenCalled();

    act(() => {
      result.current.handleTypingInput("Привет");
    });

    expect(setTypingMock).toHaveBeenLastCalledWith(payload);

    act(() => {
      result.current.handleTypingInput("");
    });

    expect(setTypingMock).toHaveBeenLastCalledWith({
      ...payload,
      isTyping: false,
    });
  });

  it("передаёт идентификатор корневого сообщения при наборе в ветке", () => {
    const { result } = renderTyping({
      parentId: "123",
    });

    act(() => {
      result.current.handleTypingInput("Ответ");
    });

    expect(setTypingMock).toHaveBeenLastCalledWith({
      ...payload,
      parentId: "123",
    });
  });

  it("обновляет таймер бездействия даже при ограничении отправки события", () => {
    const { result } = renderTyping();

    act(() => {
      result.current.handleTypingInput("Привет");

      vi.advanceTimersByTime(2_500);
    });

    setTypingMock.mockReturnValueOnce(false);

    act(() => {
      result.current.handleTypingInput("Привет!");
      vi.advanceTimersByTime(2_999);
    });

    expect(setTypingMock).toHaveBeenCalledTimes(2);

    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(setTypingMock).toHaveBeenCalledTimes(3);

    expect(setTypingMock).toHaveBeenLastCalledWith({
      ...payload,
      isTyping: false,
    });
  });

  it("завершает активный набор без повторной отправки false", () => {
    const { result } = renderTyping();

    act(() => {
      result.current.handleTypingInput("Привет");

      result.current.stopTyping();
      result.current.stopTyping();

      vi.advanceTimersByTime(3_000);
    });

    expect(setTypingMock).toHaveBeenCalledTimes(2);

    expect(setTypingMock).toHaveBeenLastCalledWith({
      ...payload,
      isTyping: false,
    });
  });

  it("завершает набор при размонтировании", () => {
    const { result, unmount } = renderTyping();

    act(() => {
      result.current.handleTypingInput("Привет");
    });

    unmount();

    expect(setTypingMock).toHaveBeenCalledTimes(2);

    expect(setTypingMock).toHaveBeenLastCalledWith({
      ...payload,
      isTyping: false,
    });
  });

  it("завершает набор в предыдущей области при переключении в ветку", () => {
    const { result, rerender } = renderTyping();

    act(() => {
      result.current.handleTypingInput("Привет");
    });

    rerender({
      ...defaultOptions,
      parentId: "123",
    });

    expect(setTypingMock).toHaveBeenLastCalledWith({
      ...payload,
      isTyping: false,
    });

    act(() => {
      result.current.handleTypingInput("Ответ");
    });

    expect(setTypingMock).toHaveBeenLastCalledWith({
      ...payload,
      parentId: "123",
    });
  });

  it("не отправляет события при отсутствии права писать", () => {
    const { result, rerender } = renderTyping({
      enabled: false,
    });

    act(() => {
      result.current.handleTypingInput("Привет");
    });

    expect(setTypingMock).not.toHaveBeenCalled();

    rerender(defaultOptions);

    act(() => {
      result.current.handleTypingInput("Привет");
    });

    expect(setTypingMock).toHaveBeenCalledTimes(1);

    rerender({
      ...defaultOptions,
      enabled: false,
    });

    act(() => {
      vi.advanceTimersByTime(3_000);

      result.current.handleTypingInput("Ещё текст");
    });

    expect(setTypingMock).toHaveBeenCalledTimes(1);
  });

  it("не переносит старое состояние набора на новое соединение", () => {
    const { result } = renderTyping();

    act(() => {
      result.current.handleTypingInput("Привет");
    });

    act(() => {
      disposeSocket();

      socketMock.connected = false;

      useConnectionStore.getState().setStatus("offline");
    });

    act(() => {
      activateConnection();

      vi.advanceTimersByTime(3_000);
    });

    expect(setTypingMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.handleTypingInput("Новый текст");
    });

    expect(setTypingMock).toHaveBeenCalledTimes(2);

    expect(setTypingMock).toHaveBeenLastCalledWith(payload);
  });

  it("не отправляет события неактуальной сессии", () => {
    const { result } = renderTyping();

    queryClient.setQueryData(sessionQueryKey, {
      ...user,
      id: "6f1c1c3e-0000-4000-8000-000000000003",
    });

    act(() => {
      result.current.handleTypingInput("Привет");
    });

    expect(setTypingMock).not.toHaveBeenCalled();
  });

  it("не отправляет false, если начало набора не было отправлено", () => {
    const { result } = renderTyping();

    setTypingMock.mockReturnValueOnce(false);

    act(() => {
      result.current.handleTypingInput("Привет");
      result.current.stopTyping();

      vi.advanceTimersByTime(3_000);
    });

    expect(setTypingMock).toHaveBeenCalledTimes(1);

    expect(setTypingMock).toHaveBeenCalledWith(payload);
  });
});
