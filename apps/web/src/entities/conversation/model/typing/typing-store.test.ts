import type { TypingChangedPayload } from "@app/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useTypingStore } from "./typing-store";

const CONVERSATION_ID = "6f1c1c3e-0000-4000-8000-000000000001";
const OTHER_CONVERSATION_ID = "6f1c1c3e-0000-4000-8000-000000000002";

const USER_ID = "6f1c1c3e-0000-4000-8000-000000000003";
const OTHER_USER_ID = "6f1c1c3e-0000-4000-8000-000000000004";

const THREAD_ID = "123";

const payload: TypingChangedPayload = {
  conversationId: CONVERSATION_ID,
  parentId: null,
  userId: USER_ID,
  isTyping: true,
};

describe("useTypingStore", () => {
  const unregisterCallbacks: Array<() => void> = [];

  function openScope(
    conversationId = CONVERSATION_ID,
    parentId: string | null = null,
  ) {
    const unregister = useTypingStore
      .getState()
      .registerScope(conversationId, parentId);

    unregisterCallbacks.push(unregister);

    return unregister;
  }

  function applyEvent(overrides: Partial<TypingChangedPayload> = {}) {
    useTypingStore.getState().applyTypingEvent({
      ...payload,
      ...overrides,
    });
  }

  function getTypingUsers() {
    return useTypingStore.getState().typingUsersByScope;
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    for (const unregister of unregisterCallbacks) {
      unregister();
    }

    unregisterCallbacks.length = 0;

    useTypingStore.getState().clearAll();

    vi.useRealTimers();
  });

  it("добавляет пользователя в список печатающих", () => {
    openScope();

    applyEvent();

    expect(getTypingUsers()).toEqual({
      [CONVERSATION_ID]: [USER_ID],
    });
  });

  it("удаляет пользователя при получении false", () => {
    openScope();

    applyEvent();
    applyEvent({ isTyping: false });

    expect(getTypingUsers()).toEqual({});
  });

  it("игнорирует события закрытой переписки", () => {
    applyEvent();

    expect(getTypingUsers()).toEqual({});
  });

  it("игнорирует события закрытой ветки", () => {
    openScope();

    applyEvent({ parentId: THREAD_ID });

    expect(getTypingUsers()).toEqual({});
  });

  it("удаляет индикатор по таймауту", () => {
    openScope();

    applyEvent();

    vi.advanceTimersByTime(5_999);

    expect(getTypingUsers()[CONVERSATION_ID]).toEqual([USER_ID]);

    vi.advanceTimersByTime(1);

    expect(getTypingUsers()).toEqual({});
  });

  it("повторное событие true обновляет таймер без дублирования пользователя", () => {
    openScope();

    applyEvent();

    vi.advanceTimersByTime(4_000);

    applyEvent();

    vi.advanceTimersByTime(2_000);

    expect(getTypingUsers()[CONVERSATION_ID]).toEqual([USER_ID]);

    vi.advanceTimersByTime(4_000);

    expect(getTypingUsers()).toEqual({});
  });

  it("хранит независимые состояния основной переписки и ветки", () => {
    openScope();
    openScope(CONVERSATION_ID, THREAD_ID);

    applyEvent();
    applyEvent({ parentId: THREAD_ID });

    expect(getTypingUsers()).toEqual({
      [CONVERSATION_ID]: [USER_ID],
      [`${CONVERSATION_ID}:${THREAD_ID}`]: [USER_ID],
    });

    applyEvent({ isTyping: false });

    expect(getTypingUsers()).toEqual({
      [`${CONVERSATION_ID}:${THREAD_ID}`]: [USER_ID],
    });
  });

  it("разделяет состояния разных переписок", () => {
    openScope();
    openScope(OTHER_CONVERSATION_ID);

    applyEvent();
    applyEvent({ conversationId: OTHER_CONVERSATION_ID });

    applyEvent({ isTyping: false });

    expect(getTypingUsers()).toEqual({
      [OTHER_CONVERSATION_ID]: [USER_ID],
    });
  });

  it("поддерживает одновременный набор нескольких пользователей", () => {
    openScope();

    applyEvent();
    applyEvent({ userId: OTHER_USER_ID });

    expect(getTypingUsers()[CONVERSATION_ID]).toEqual([USER_ID, OTHER_USER_ID]);

    applyEvent({ isTyping: false });

    expect(getTypingUsers()[CONVERSATION_ID]).toEqual([OTHER_USER_ID]);
  });

  it("сбрасывает индикаторы пользователей по независимым таймерам", () => {
    openScope();

    applyEvent();

    vi.advanceTimersByTime(2_000);

    applyEvent({ userId: OTHER_USER_ID });

    vi.advanceTimersByTime(4_000);

    expect(getTypingUsers()[CONVERSATION_ID]).toEqual([OTHER_USER_ID]);

    vi.advanceTimersByTime(2_000);

    expect(getTypingUsers()).toEqual({});
  });

  it("очищает состояние при закрытии ветки", () => {
    openScope();

    const closeThread = openScope(CONVERSATION_ID, THREAD_ID);

    applyEvent();
    applyEvent({ parentId: THREAD_ID });

    closeThread();

    expect(getTypingUsers()).toEqual({
      [CONVERSATION_ID]: [USER_ID],
    });

    applyEvent({ parentId: THREAD_ID });

    expect(getTypingUsers()).toEqual({
      [CONVERSATION_ID]: [USER_ID],
    });
  });

  it("не восстанавливает устаревший индикатор при повторном открытии области", () => {
    const closeScope = openScope();

    applyEvent();

    vi.advanceTimersByTime(4_000);

    closeScope();

    openScope();

    expect(getTypingUsers()).toEqual({});

    applyEvent();

    vi.advanceTimersByTime(2_000);

    expect(getTypingUsers()[CONVERSATION_ID]).toEqual([USER_ID]);
  });

  it("сохраняет область до отключения последнего потребителя", () => {
    const closeFirst = openScope();
    const closeSecond = openScope();

    applyEvent();

    closeFirst();

    expect(getTypingUsers()[CONVERSATION_ID]).toEqual([USER_ID]);

    closeSecond();

    expect(getTypingUsers()).toEqual({});
  });

  it("очищает все индикаторы и сохраняет регистрацию открытых областей", () => {
    openScope();
    openScope(CONVERSATION_ID, THREAD_ID);

    applyEvent();
    applyEvent({ parentId: THREAD_ID });

    vi.advanceTimersByTime(4_000);

    useTypingStore.getState().clearAll();

    expect(getTypingUsers()).toEqual({});

    applyEvent();

    vi.advanceTimersByTime(2_000);

    expect(getTypingUsers()).toEqual({
      [CONVERSATION_ID]: [USER_ID],
    });
  });
});
