import type { SessionRecord, WsAuthenticator } from '@nestjs/authentication';
import type { SocketConnectError } from '@app/shared';
import type { AppSocket, SocketData } from './socket.types.js';

/** WebSocket close code the package uses when it could not check the session. */
const INTERNAL_ERROR = 1011;

export type HandshakeResult =
  { ok: true; data: SocketData } | { ok: false; error: SocketConnectError };

/**
 * Who opened the socket, from the session cookie of the handshake
 * (ADR-0013): runs the same providers as the HTTP guard.
 *
 * Runs in socket.io middleware, before the connection exists, so the
 * package gets a stand-in client instead of the socket.
 * `authenticateConnection()` closes a refused client itself, and
 * `socket.disconnect()` does nothing yet at this stage. The stand-in records
 * the close code, which tells "no session" (1008) from "could not check"
 * (1011), and the middleware refuses the connection with `next(error)`.
 *
 * A cookie sent from another origin than the frontend is ignored by the
 * package (`session.trustedOrigins`), so such a socket is `unauthorized`.
 */
export async function authenticateHandshake(
  wsAuth: WsAuthenticator,
  socket: Pick<AppSocket, 'handshake'>,
): Promise<HandshakeResult> {
  let closeCode: number | undefined;
  const standIn = {
    handshake: socket.handshake,
    close: (code?: number) => {
      closeCode = code;
    },
  };
  const result = await wsAuth.authenticateConnection(standIn);
  // The package types the result as `unknown`; SessionAuth, the only
  // provider, puts the SessionRecord there.
  const session = result?.session;
  if (isSessionRecord(session)) {
    return {
      ok: true,
      data: { userId: session.userId, sessionId: session.id },
    };
  }
  return {
    ok: false,
    error: closeCode === INTERNAL_ERROR ? 'unavailable' : 'unauthorized',
  };
}

function isSessionRecord(
  value: unknown,
): value is Pick<SessionRecord, 'id' | 'userId'> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'userId' in value &&
    typeof value.userId === 'string'
  );
}
