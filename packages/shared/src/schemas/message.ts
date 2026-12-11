import { z } from 'zod';

// Messages over WebSocket, ADR-0011 and ADR-0019 (KAN-96: direct messages).
// The client sends `message:send` and `message:sync`, the server sends
// `message:new`. History pages and the list of conversations are HTTP
// (OpenAPI), not here.

/** The largest PostgreSQL `bigint`: a larger number fails in the database. */
const MAX_BIGINT = BigInt('9223372036854775807');

/**
 * A number from a conversation's counter (`seq`, `changeSeq`), as a decimal
 * string: it is a PostgreSQL `bigint`, and a JS number is exact only up to
 * 2^53. Compare two of them with `BigInt(a) < BigInt(b)`, never as strings.
 */
export const SeqSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})$/)
  // Zod runs this check even when the regex failed: `BigInt('1.5')` throws,
  // so only digits are converted (the regex already reported anything else).
  .refine((value) => !/^[0-9]+$/.test(value) || BigInt(value) <= MAX_BIGINT, {
    message: 'Too large',
  });
export type Seq = z.infer<typeof SeqSchema>;

/** Most characters a message may have (UTF-16 units, like `String.length`). */
export const MESSAGE_TEXT_MAX_LENGTH = 4000;

/**
 * Plain text, 1–4000 characters after `trim()`. U+0000 is refused: PostgreSQL
 * can't store it.
 */
export const MessageTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(MESSAGE_TEXT_MAX_LENGTH)
  .refine((text) => !text.includes('\u0000'), {
    message: 'Must not contain NUL characters',
  });

// A UUID in lower case, as PostgreSQL returns it (see idSchema in apps/api).
const IdSchema = z.uuid().toLowerCase();

/** A message as both sides see it. */
export const MessageSchema = z.object({
  id: z.string(),
  conversationId: z.uuid(),
  /** Place in the conversation, given once when the message is created. */
  seq: SeqSchema,
  /**
   * Number of the message's last change in the conversation. Every change
   * (now only a new message) takes the next number, without gaps
   * (ADR-0011, "Номер клиента").
   */
  changeSeq: SeqSchema,
  /** The id the sender's client made; match a pending message by it. */
  clientId: z.uuid(),
  /** The author. May be someone who has left the workspace since. */
  userId: z.uuid(),
  text: z.string(),
  createdAt: z.iso.datetime(),
});
export type Message = z.infer<typeof MessageSchema>;

/**
 * Why the server did not do what the client asked:
 *
 * - `invalid_payload`: the payload failed its schema, or the `clientId` was
 *   already used for a message in another conversation. A bug in the client;
 *   don't retry.
 * - `not_found`: no such conversation, or the user is not in it or no longer
 *   in its workspace. One answer for both.
 * - `read_only`: the other person has left the workspace; the conversation
 *   can be read, not written to.
 * - `unavailable`: the server failed (the database is down). Retry with the
 *   same `clientId`: it never makes a duplicate.
 */
export const MessageErrorSchema = z.enum([
  'invalid_payload',
  'not_found',
  'read_only',
  'unavailable',
]);
export type MessageError = z.infer<typeof MessageErrorSchema>;

/** `message:send`: the client makes `clientId` with `crypto.randomUUID()`. */
export const SendMessagePayloadSchema = z.object({
  conversationId: IdSchema,
  clientId: IdSchema,
  text: MessageTextSchema,
});
export type SendMessagePayload = z.infer<typeof SendMessagePayloadSchema>;

/**
 * The answer to `message:send`. On a retry with the same `clientId` it is the
 * message saved the first time.
 */
export const SendMessageAckSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), message: MessageSchema }),
  z.object({ ok: z.literal(false), error: MessageErrorSchema }),
]);
export type SendMessageAck = z.infer<typeof SendMessageAckSchema>;

/**
 * `message:sync`: what changed in the conversation after `afterChangeSeq`
 * (`null`: from the start). Call it on every `connect` for each open
 * conversation, with the number up to which the client has every change.
 */
export const SyncMessagesPayloadSchema = z.object({
  conversationId: IdSchema,
  afterChangeSeq: SeqSchema.nullable(),
});
export type SyncMessagesPayload = z.infer<typeof SyncMessagesPayloadSchema>;

/**
 * The answer to `message:sync`: the current state of the messages changed
 * after the number, oldest change first, at most one page. While `hasMore`,
 * ask again after the last `changeSeq`. After the last page, the client's
 * number becomes `lastChangeSeq`: the conversation's counter, read in the same
 * database snapshot as the messages.
 */
export const SyncMessagesAckSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    messages: z.array(MessageSchema),
    hasMore: z.boolean(),
    lastChangeSeq: SeqSchema,
  }),
  z.object({ ok: z.literal(false), error: MessageErrorSchema }),
]);
export type SyncMessagesAck = z.infer<typeof SyncMessagesAckSchema>;
