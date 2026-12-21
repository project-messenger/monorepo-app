import { z } from 'zod';
import type {
  Message,
  SendMessageAck,
  SendMessagePayload,
  SyncMessagesAck,
  SyncMessagesPayload,
} from './schemas/message.ts';

/**
 * Why the server refused a connection: the client gets it as
 * `connect_error` with `err.message` set to one of these.
 *
 * - `unauthorized`: no live session in the cookie, or the page is on
 *   another origin than the frontend (the cookie is ignored then). Check
 *   `GET /api/auth/me` and send the user to sign in.
 * - `unavailable`: the server could not check the session (the database
 *   is down). Retry later; socket.io does not retry a refused connection by
 *   itself.
 */
export const SocketConnectErrorSchema = z.enum(['unauthorized', 'unavailable']);
export type SocketConnectError = z.infer<typeof SocketConnectErrorSchema>;

/**
 * The `exception` event: the server refused an event before its handler ran,
 * and the ack is **not** called. Today it happens when the session has just
 * ended (`statusCode: 401`); the socket is closed right after, so treat it
 * like `connect_error` `unauthorized`. Give acks a timeout
 * (`socket.timeout(ms).emitWithAck(...)`), as for a lost connection.
 */
export const SocketExceptionSchema = z.object({
  status: z.literal('error'),
  message: z.string(),
  statusCode: z.number().int().optional(),
  errorCode: z.string().optional(),
});
export type SocketException = z.infer<typeof SocketExceptionSchema>;

/**
 * Events the client sends, as socket.io takes them: the key is the event
 * name (`<entity>:<action>`), the value its handler. Payloads are Zod schemas
 * in `src/schemas/<entity>.ts`; the server validates every one of them.
 */
export interface ClientToServerEvents {
  /**
   * Send a message to a conversation. The ack answers with the saved message
   * or an error. The sender's other tabs and the other people in the
   * conversation get `message:new`; the sending socket does not.
   */
  'message:send': (
    payload: SendMessagePayload,
    ack: (answer: SendMessageAck) => void,
  ) => void;
  /** Changes in a conversation since the client's number (ADR-0011). */
  'message:sync': (
    payload: SyncMessagesPayload,
    ack: (answer: SyncMessagesAck) => void,
  ) => void;
}

export const NotificationChangedSchema = z.object({
  kind: z.enum(['created', 'read', 'removed']),
  invitationId: z.uuid(),
});
export type NotificationChanged = z.infer<typeof NotificationChangedSchema>;

/** Events the server sends. */
export interface ServerToClientEvents {
  /**
   * A new message in a conversation the user is in. If its `changeSeq` is
   * greater than the client's number + 1, a change was missed: call
   * `message:sync`. An older or repeated number is not a gap.
   */
  'message:new': (message: Message) => void;
  'notification:changed': (change: NotificationChanged) => void;
  /** See `SocketExceptionSchema`. */
  exception: (error: SocketException) => void;
}
