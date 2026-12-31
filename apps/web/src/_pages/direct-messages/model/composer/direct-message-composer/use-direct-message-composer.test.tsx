import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MESSAGE_TEXT_MAX_LENGTH } from "@app/shared";
import { useDirectMessageDraftStore } from "@/entities/conversation";
import { useDirectMessageComposer } from "./use-direct-message-composer";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useConnectionStore } from "@/shared/realtime";
import type { MessagePage } from "@/shared/api";

const USER_ID = "user-1";
const OTHER_USER_ID = "user-2";
const CONVERSATION_ID = "conversation-1";
const emptyHistory: MessagePage[] = [
  {
    messages: [],
    hasMore: false,
    lastChangeSeq: "0",
  },
];

function resetStore() {
  useDirectMessageDraftStore.setState({
    userId: null,
    drafts: {},
    pendingMessages: {},
    sendStates: {},
    isInitialized: false,
  });

  useDirectMessageDraftStore.persist.clearStorage();
}

function renderComposer(userId = USER_ID, hasLoadedHistory = true) {
  const queryClient = new QueryClient();

  return renderHook(
    ({ pages }: { pages?: readonly MessagePage[] }) =>
      useDirectMessageComposer(userId, CONVERSATION_ID, true, pages),
    {
      initialProps: {
        pages: hasLoadedHistory ? emptyHistory : undefined,
      },
      wrapper: ({ children }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  );
}

describe("useDirectMessageComposer", () => {
  beforeEach(() => {
    resetStore();
    useDirectMessageDraftStore.getState().setUser(USER_ID);
    useConnectionStore.getState().setStatus("connected");
  });

  afterEach(() => {
    cleanup();
    resetStore();
    useConnectionStore.getState().setStatus("offline");
  });

  it("не разрешает отправку пустого сообщения", () => {
    const { result } = renderComposer();

    expect(result.current.draft).toBe("");
    expect(result.current.canSend).toBe(false);
    expect(result.current.validationError).toBeUndefined();
  });

  it("не разрешает отправку сообщения из одних пробелов", () => {
    const { result } = renderComposer();

    act(() => {
      result.current.handleDraftChange("   ");
    });

    expect(result.current.canSend).toBe(false);
    expect(result.current.validationError).toBeUndefined();
  });

  it("сохраняет введённый текст и разрешает отправку валидного сообщения", () => {
    const { result } = renderComposer();

    const text = "  Привет!\nКак дела?  ";

    act(() => {
      result.current.handleDraftChange(text);
    });

    expect(result.current.draft).toBe(text);
    expect(result.current.canSend).toBe(true);
    expect(result.current.validationError).toBeUndefined();

    expect(useDirectMessageDraftStore.getState().drafts[CONVERSATION_ID]).toBe(
      text,
    );
  });

  it("проверяет максимальную длину сообщения после удаления крайних пробелов", () => {
    const { result } = renderComposer();

    const text = "а".repeat(MESSAGE_TEXT_MAX_LENGTH);

    act(() => {
      result.current.handleDraftChange(` ${text} `);
    });

    expect(result.current.canSend).toBe(true);
    expect(result.current.validationError).toBeUndefined();

    act(() => {
      result.current.handleDraftChange(`${text}а`);
    });

    expect(result.current.canSend).toBe(false);
    expect(result.current.validationError).toBe(
      `Максимальная длина сообщения — ${MESSAGE_TEXT_MAX_LENGTH} символов`,
    );
  });

  it("отклоняет сообщение с символом NUL", () => {
    const { result } = renderComposer();

    act(() => {
      result.current.handleDraftChange("Привет\u0000");
    });

    expect(result.current.canSend).toBe(false);
    expect(result.current.validationError).toBe(
      "Сообщение содержит недопустимые символы",
    );
  });

  it("сбрасывает ошибку валидации после исправления текста", () => {
    const { result } = renderComposer();

    act(() => {
      result.current.handleDraftChange("а".repeat(MESSAGE_TEXT_MAX_LENGTH + 1));
    });

    expect(result.current.validationError).toBeDefined();

    act(() => {
      result.current.handleDraftChange("Исправленный текст");
    });

    expect(result.current.canSend).toBe(true);
    expect(result.current.validationError).toBeUndefined();
  });

  it("не разрешает изменение черновика до инициализации хранилища", () => {
    resetStore();

    const { result } = renderComposer();

    expect(result.current.isReady).toBe(false);

    act(() => {
      result.current.handleDraftChange("Черновик");
    });

    expect(result.current.draft).toBe("");
    expect(result.current.canSend).toBe(false);
  });

  it("не отображает черновик другого пользователя", () => {
    useDirectMessageDraftStore
      .getState()
      .setDraft(USER_ID, CONVERSATION_ID, "Мой черновик");

    const { result } = renderComposer(OTHER_USER_ID);

    expect(result.current.isReady).toBe(false);
    expect(result.current.draft).toBe("");
    expect(result.current.canSend).toBe(false);
  });
  it("разрешает ввод текста, но блокирует отправку до загрузки истории", () => {
    const { result, rerender } = renderComposer(USER_ID, false);

    act(() => {
      result.current.handleDraftChange("Новое сообщение");
    });

    expect(result.current.draft).toBe("Новое сообщение");
    expect(result.current.canSend).toBe(false);

    rerender({ pages: emptyHistory });

    expect(result.current.draft).toBe("Новое сообщение");
    expect(result.current.canSend).toBe(true);
  });
});
