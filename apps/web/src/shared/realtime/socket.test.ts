import { afterEach, describe, expect, it, vi } from "vitest";

import { disposeSocket, getSocket } from "./socket";

describe("Socket.IO-клиент", () => {
  afterEach(() => {
    disposeSocket();
    vi.restoreAllMocks();
  });

  it("возвращает один и тот же экземпляр клиента", () => {
    expect(getSocket()).toBe(getSocket());
  });

  it("не подключается автоматически при создании", () => {
    const socket = getSocket();

    expect(socket.connected).toBe(false);
    expect(socket.active).toBe(false);
  });

  it("отключает клиент и позволяет создать новый экземпляр", () => {
    const socket = getSocket();
    const disconnectSpy = vi.spyOn(socket, "disconnect");

    disposeSocket();

    expect(disconnectSpy).toHaveBeenCalledOnce();
    expect(getSocket()).not.toBe(socket);
  });
});
