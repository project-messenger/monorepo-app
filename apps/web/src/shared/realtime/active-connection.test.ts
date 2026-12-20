import { afterEach, describe, expect, it, vi } from "vitest";

import {
  disposeSocket,
  getSocket,
  getActiveConnection,
  registerActiveConnection,
} from "./socket";

const { socketMock, ioMock } = vi.hoisted(() => {
  const socketMock = {
    connected: false,
    disconnect: vi.fn(),
  };

  return {
    socketMock,
    ioMock: vi.fn(() => socketMock),
  };
});

vi.mock("socket.io-client", () => ({
  io: ioMock,
}));

describe("Активное WebSocket-соединение", () => {
  afterEach(() => {
    disposeSocket();

    socketMock.connected = false;

    vi.clearAllMocks();
  });

  it("не создаёт сокет при запросе активного соединения", () => {
    expect(getActiveConnection()).toBeUndefined();
    expect(ioMock).not.toHaveBeenCalled();
  });

  it("возвращает зарегистрированное активное соединение", () => {
    const socket = getSocket();

    socketMock.connected = true;

    registerActiveConnection(socket, () => true);

    const connection = getActiveConnection();

    expect(connection?.socket).toBe(socket);
    expect(connection?.isCurrent()).toBe(true);
    expect(ioMock).toHaveBeenCalledOnce();
  });

  it("не возвращает отключённое соединение", () => {
    const socket = getSocket();

    socketMock.connected = true;

    registerActiveConnection(socket, () => true);

    const connection = getActiveConnection();

    expect(connection?.isCurrent()).toBe(true);

    socketMock.connected = false;

    expect(getActiveConnection()).toBeUndefined();
    expect(connection?.isCurrent()).toBe(false);
  });

  it("не возвращает соединение неактуальной сессии", () => {
    const socket = getSocket();
    const isCurrentSession = vi.fn(() => true);

    socketMock.connected = true;

    registerActiveConnection(socket, isCurrentSession);

    const connection = getActiveConnection();

    expect(connection?.isCurrent()).toBe(true);

    isCurrentSession.mockReturnValue(false);

    expect(getActiveConnection()).toBeUndefined();
    expect(connection?.isCurrent()).toBe(false);
  });

  it("отменяет регистрацию активного соединения", () => {
    const socket = getSocket();

    socketMock.connected = true;

    const unregister = registerActiveConnection(socket, () => true);

    const connection = getActiveConnection();

    expect(connection?.isCurrent()).toBe(true);

    unregister();

    expect(getActiveConnection()).toBeUndefined();
    expect(connection?.isCurrent()).toBe(false);
  });

  it("не позволяет старой регистрации влиять на новое соединение", () => {
    const socket = getSocket();

    socketMock.connected = true;

    const unregisterPrevious = registerActiveConnection(socket, () => true);

    const previousConnection = getActiveConnection();

    registerActiveConnection(socket, () => true);

    const currentConnection = getActiveConnection();

    expect(previousConnection?.isCurrent()).toBe(false);
    expect(currentConnection?.isCurrent()).toBe(true);

    unregisterPrevious();

    expect(getActiveConnection()).toBe(currentConnection);
  });

  it("делает соединение неактуальным при освобождении сокета", () => {
    const socket = getSocket();

    socketMock.connected = true;

    registerActiveConnection(socket, () => true);

    const connection = getActiveConnection();

    expect(connection?.isCurrent()).toBe(true);

    disposeSocket();

    expect(getActiveConnection()).toBeUndefined();
    expect(connection?.isCurrent()).toBe(false);
    expect(socketMock.disconnect).toHaveBeenCalledOnce();
  });
});
