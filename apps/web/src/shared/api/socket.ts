import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  SendMessageAck,
  SendMessagePayload,
  ServerToClientEvents,
} from "@app/shared";

import { API_URL } from "@/shared/config";

/** Timeout for an ack so a lost connection never leaves the UI pending. */
const SEND_ACK_TIMEOUT_MS = 10_000;

type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

let sharedSocket: AppSocket | null = null;

/** Одно соединение socket.io на всё приложение (docs/websocket.md). */
function getRealtimeSocket(): AppSocket {
  if (sharedSocket === null) {
    sharedSocket = io(API_URL, {
      withCredentials: true,
      autoConnect: false,
      transports: ["websocket"],
    });
  }
  return sharedSocket;
}

function connectRealtimeSocket(): AppSocket {
  const socket = getRealtimeSocket();
  if (!socket.connected) socket.connect();
  return socket;
}

function disconnectRealtimeSocket(): void {
  sharedSocket?.disconnect();
}

/**
 * Sends `message:send` through the shared WebSocket and waits for its ack.
 * Callers use a fresh `clientId` and retry with the same id after a network
 * error, so the server never creates a duplicate.
 */
function sendChatMessage(payload: SendMessagePayload): Promise<SendMessageAck> {
  const socket = connectRealtimeSocket();
  return socket
    .timeout(SEND_ACK_TIMEOUT_MS)
    .emitWithAck("message:send", payload);
}

export {
  connectRealtimeSocket,
  disconnectRealtimeSocket,
  getRealtimeSocket,
  sendChatMessage,
};
