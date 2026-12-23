"use client";

import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@app/shared";

import { API_URL } from "@/shared/config";

type RealtimeSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type ActiveRealtimeConnection = {
  readonly socket: RealtimeSocket;
  readonly isCurrent: () => boolean;
};

let socket: RealtimeSocket | undefined;
let activeConnection: ActiveRealtimeConnection | undefined;

/** Возвращает единственный экземпляр Socket.IO-клиента. */
function getSocket(): RealtimeSocket {
  socket ??= io(API_URL, {
    autoConnect: false,
    transports: ["websocket"],
  });

  return socket;
}

/** Регистрирует активное соединение текущей сессии. */
function registerActiveConnection(
  currentSocket: RealtimeSocket,
  isCurrentSession: () => boolean,
): () => void {
  const connection: ActiveRealtimeConnection = {
    socket: currentSocket,
    isCurrent: () =>
      activeConnection === connection &&
      socket === currentSocket &&
      currentSocket.connected &&
      isCurrentSession(),
  };

  activeConnection = connection;

  return () => {
    if (activeConnection === connection) {
      activeConnection = undefined;
    }
  };
}

/** Возвращает соединение, доступное для отправки событий. */
function getActiveConnection(): ActiveRealtimeConnection | undefined {
  return activeConnection?.isCurrent() ? activeConnection : undefined;
}

/** Отключает соединение и освобождает экземпляр клиента. */
function disposeSocket(): void {
  activeConnection = undefined;
  socket?.disconnect();
  socket = undefined;
}

export {
  getSocket,
  disposeSocket,
  registerActiveConnection,
  getActiveConnection,
};

export type { RealtimeSocket, ActiveRealtimeConnection };
