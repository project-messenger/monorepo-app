import type { ClientToServerEvents, ServerToClientEvents } from '@app/shared';
import type { Server, Socket } from 'socket.io';

/**
 * What the server keeps on `socket.data`, set by the handshake middleware.
 * Server-only: the client never sees it. With the Redis adapter it also
 * travels between instances (`fetchSockets()`), so plain values only.
 */
export interface SocketData {
  userId: string;
  /** Id of the session the socket was opened with: its room is `session:<id>`. */
  sessionId: string;
}

/** Events between backend instances: none, the Redis adapter carries broadcasts. */
export type InterServerEvents = Record<never, never>;

export type AppServer = Server<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;

export type AppSocket = Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  InterServerEvents,
  SocketData
>;
