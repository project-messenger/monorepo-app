import type { TypingSetPayload } from "@app/shared";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  disposeSocket,
  getSocket,
  registerActiveConnection,
} from "@/shared/realtime";

import { setTyping } from "./set-typing";

const socketMock = vi.hoisted(() => ({
  connected: false,
  disconnect: vi.fn(),
  emit: vi.fn(),
}));

vi.mock("socket.io-client", () => ({
  io: () => socketMock,
}));

const payload: TypingSetPayload = {
  conversationId: "6f1c1c3e-0000-4000-8000-000000000001",
  parentId: null,
  isTyping: true,
};

function activateConnection() {
  socketMock.connected = true;

  registerActiveConnection(getSocket(), () => true);
}

describe("setTyping", () => {
  afterEach(() => {
    disposeSocket();

    socketMock.connected = false;

    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it("отправляет событие набора в основной переписке без ack", () => {
    activateConnection();

    expect(setTyping(payload)).toBe(true);

    expect(socketMock.emit).toHaveBeenCalledExactlyOnceWith(
      "typing:set",
      payload,
    );
  });

  it("отправляет событие набора в ветке обсуждения", () => {
    activateConnection();

    const threadPayload: TypingSetPayload = {
      ...payload,
      parentId: "123",
    };

    expect(setTyping(threadPayload)).toBe(true);

    expect(socketMock.emit).toHaveBeenCalledExactlyOnceWith(
      "typing:set",
      threadPayload,
    );
  });

  it("отправляет событие завершения набора", () => {
    activateConnection();

    const stopPayload: TypingSetPayload = {
      ...payload,
      isTyping: false,
    };

    expect(setTyping(stopPayload)).toBe(true);

    expect(socketMock.emit).toHaveBeenCalledExactlyOnceWith(
      "typing:set",
      stopPayload,
    );
  });

  it("не отправляет событие без активного соединения", () => {
    expect(setTyping(payload)).toBe(false);

    expect(socketMock.emit).not.toHaveBeenCalled();
  });

  it("не отправляет событие после отключения соединения", () => {
    activateConnection();

    socketMock.connected = false;

    expect(setTyping(payload)).toBe(false);

    expect(socketMock.emit).not.toHaveBeenCalled();
  });

  it("не отправляет событие неактуальной сессии", () => {
    socketMock.connected = true;

    registerActiveConnection(getSocket(), () => false);

    expect(setTyping(payload)).toBe(false);

    expect(socketMock.emit).not.toHaveBeenCalled();
  });

  it("возвращает false при ошибке отправки события", () => {
    activateConnection();

    socketMock.emit.mockImplementation(() => {
      throw new Error("Ошибка соединения");
    });

    expect(setTyping(payload)).toBe(false);
  });

  it("ограничивает отправку true интервалом в две секунды", () => {
    activateConnection();

    const now = vi.spyOn(performance, "now").mockReturnValue(0);

    expect(setTyping(payload)).toBe(true);

    now.mockReturnValue(1_999);

    expect(setTyping(payload)).toBe(false);

    now.mockReturnValue(2_000);

    expect(setTyping(payload)).toBe(true);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
  });

  it("позволяет отправить false сразу после true", () => {
    activateConnection();

    vi.spyOn(performance, "now").mockReturnValue(0);

    expect(setTyping(payload)).toBe(true);

    expect(
      setTyping({
        ...payload,
        isTyping: false,
      }),
    ).toBe(true);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
  });

  it("учитывает общий лимит основной переписки и ветки", () => {
    activateConnection();

    const now = vi.spyOn(performance, "now").mockReturnValue(0);

    expect(setTyping(payload)).toBe(true);

    expect(
      setTyping({
        ...payload,
        isTyping: false,
      }),
    ).toBe(true);

    const threadPayload: TypingSetPayload = {
      ...payload,
      parentId: "123",
    };

    expect(setTyping(threadPayload)).toBe(false);

    now.mockReturnValue(2_000);

    expect(setTyping(threadPayload)).toBe(true);

    expect(
      setTyping({
        ...threadPayload,
        isTyping: false,
      }),
    ).toBe(false);

    expect(socketMock.emit).toHaveBeenCalledTimes(3);
  });

  it("использует независимые лимиты для разных переписок", () => {
    activateConnection();

    vi.spyOn(performance, "now").mockReturnValue(0);

    expect(setTyping(payload)).toBe(true);

    expect(
      setTyping({
        ...payload,
        conversationId: "6f1c1c3e-0000-4000-8000-000000000005",
      }),
    ).toBe(true);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
  });

  it("сбрасывает лимит при регистрации нового соединения", () => {
    activateConnection();

    vi.spyOn(performance, "now").mockReturnValue(0);

    expect(setTyping(payload)).toBe(true);
    expect(setTyping(payload)).toBe(false);

    disposeSocket();
    activateConnection();

    expect(setTyping(payload)).toBe(true);

    expect(socketMock.emit).toHaveBeenCalledTimes(2);
  });
});
