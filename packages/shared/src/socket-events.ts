import { z } from 'zod';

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
 * Events the client sends, as socket.io takes them: the key is the event
 * name (`<entity>:<action>`), the value its handler. Payloads are Zod schemas
 * in `src/schemas/<entity>.ts`; the server validates every one of them.
 * Empty until direct messages (KAN-96) add `message:send` and `message:sync`.
 */
export interface ClientToServerEvents {}

/**
 * Events the server sends. Empty until direct messages (KAN-96) add
 * `message:new`.
 */
export interface ServerToClientEvents {}
