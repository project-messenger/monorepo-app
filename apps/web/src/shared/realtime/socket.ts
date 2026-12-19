"use client";

import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@app/shared";

import { API_URL } from "@/shared/config";

type RealtimeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let socket: RealtimeSocket | undefined;

/** Возвращает единственный экземпляр Socket.IO-клиента. */
function getSocket(): RealtimeSocket {
  socket ??= io(API_URL, {
    autoConnect: false,
    transports: ["websocket"],
  });

  return socket;
}

/** Отключает соединение и освобождает экземпляр клиента. */
function disposeSocket(): void {
  socket?.disconnect();
  socket = undefined;
}

export { getSocket, disposeSocket };
export type { RealtimeSocket };
