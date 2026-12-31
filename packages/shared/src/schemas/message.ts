import { fromMarkdown } from "mdast-util-from-markdown";
import { z } from "zod";

// Messages over WebSocket, ADR-0011 and ADR-0019 (KAN-96: direct messages).
// The client sends `message:send` and `message:sync`, the server sends
// `message:new`. History pages and the list of conversations are HTTP
// (OpenAPI), not here.

/** The largest PostgreSQL `bigint`: a larger number fails in the database. */
const MAX_BIGINT = BigInt("9223372036854775807");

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
  // The length check keeps huge strings away from BigInt (it would parse the
  // whole number first).
  .refine(
    (value) =>
      !/^[0-9]+$/.test(value) ||
      value.length > 19 ||
      BigInt(value) <= MAX_BIGINT,
    { message: "Too large" },
  );
export type Seq = z.infer<typeof SeqSchema>;

/** Most characters a message may have (UTF-16 units, like `String.length`). */
export const MESSAGE_TEXT_MAX_LENGTH = 4000;

/**
 * User message text: the raw Markdown subset documented in
 * `docs/message-formatting.md` (bold, italic, inline/code block, links,
 * simple lists and `<@userId>` mentions). The server stores it as-is and
 * does not render HTML. 1–4000 characters after `trim()`, including markup
 * and mention tokens. U+0000 is refused: PostgreSQL can't store it.
 */
export const MessageTextSchema = z
  .string()
  .trim()
  .min(1)
  .max(MESSAGE_TEXT_MAX_LENGTH)
  .refine((text) => !text.includes("\u0000"), {
    message: "Must not contain NUL characters",
  });

// A UUID in lower case, as PostgreSQL returns it (see idSchema in apps/api).
const IdSchema = z.uuid().toLowerCase();

// A mention in user text is a literal `<@userId>` token, where `userId` is a
// UUID. Mentions are read only from mdast `text` nodes: inline code, fenced
// code blocks, HTML tags/attributes, link destinations and image alt text are
// not `text` nodes, so tokens there are plain text (docs/message-formatting.md).
const MENTION_UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const MENTION_TOKEN_REGEX = new RegExp(`<@${MENTION_UUID}>`, "g");

/** The CommonMark syntax tree both apps use for user message text. */
export type MessageMarkdownTree = ReturnType<typeof fromMarkdown>;

type MessageMarkdownNode =
  | MessageMarkdownTree
  | MessageMarkdownTree["children"][number];

/**
 * Parses user message text into the shared CommonMark syntax tree. The
 * frontend renderer and mention extraction must use this parser so code
 * spans, blocks, lists and other Markdown boundaries cannot diverge.
 */
export function parseMessageMarkdown(text: string): MessageMarkdownTree {
  return fromMarkdown(text);
}

/**
 * The mention token for a user: `<@userId>`, with the UUID in lower case.
 * The one place that fixes the token format for clients and the server.
 */
export function mentionToken(userId: string): string {
  return `<@${userId.toLowerCase()}>`;
}

function visitTextNodes(
  node: MessageMarkdownNode,
  visit: (value: string) => void,
): void {
  if (node.type === "text") {
    visit(node.value);
    return;
  }
  if ("children" in node) {
    for (const child of node.children) visitTextNodes(child, visit);
  }
}

/**
 * Unique user ids mentioned in `text`, in order of first appearance and in
 * lower case. Duplicate tokens of the same user collapse into one id. Only
 * mdast `text` nodes are scanned: mentions are not recognized in inline code,
 * fenced or indented code blocks, HTML tags/attributes, link destinations or
 * image alt text. A token whose contents are not a UUID is ordinary text.
 */
export function extractMentionUserIds(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  visitTextNodes(parseMessageMarkdown(text), (value) => {
    for (const match of value.matchAll(MENTION_TOKEN_REGEX)) {
      const id = match[0].slice(2, -1).toLowerCase();
      if (!seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
  });
  return ids;
}

/**
 * A user mentioned in a message, for rendering `<@userId>`: the id and the
 * user's current display name. Only participants with access to the
 * conversation can be mentioned.
 */
export const MessageMentionSchema = z
  .object({
    userId: IdSchema,
    name: z.string(),
  })
  .meta({ id: "MessageMention" });
export type MessageMention = z.infer<typeof MessageMentionSchema>;

/** Messages have a positive bigint `id`, sent as a decimal string. */
export const MessageIdSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  // Only digits reach BigInt: Zod runs refine even when the regex failed.
  // The length check keeps huge strings away from BigInt (it would parse the
  // whole number first).
  .refine(
    (value) =>
      !/^[0-9]+$/.test(value) ||
      value.length > 19 ||
      BigInt(value) <= MAX_BIGINT,
    { message: "Too large" },
  );

/**
 * Who wrote a message: a user through `message:send`, the server
 * (`system`), or a GitHub integration event with no author (ADR-0027).
 */
export const MessageKindSchema = z.enum(["user", "system", "integration"]);
export type MessageKind = z.infer<typeof MessageKindSchema>;

/**
 * The fixed palette of message reactions (KAN-151, ADR-0028). Shared by the
 * API and the frontend: the server accepts no emoji outside this list, and
 * reactions in `Message.reactions` are ordered as here.
 */
export const MESSAGE_REACTION_EMOJIS = [
  "👍",
  "❤️",
  "😂",
  "🎉",
  "👀",
  "✅",
] as const;

export const MessageReactionEmojiSchema = z
  .enum(MESSAGE_REACTION_EMOJIS)
  .meta({ id: "MessageReactionEmoji" });
export type MessageReactionEmoji = z.infer<
  typeof MessageReactionEmojiSchema
>;

/**
 * Reactions of one emoji on a message: who chose it, in a deterministic
 * order — by the reaction's creation time, then by user id. Only emojis with
 * at least one user are present in `Message.reactions`, in palette order.
 * The client computes the count as `userIds.length` and whether the current
 * user reacted by looking for their id in `userIds` (KAN-170, ADR-0034).
 */
export const MessageReactionSchema = z
  .object({
    emoji: MessageReactionEmojiSchema,
    userIds: z
      .array(IdSchema)
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "Must not repeat a user",
      }),
  })
  .meta({ id: "MessageReaction" });
export type MessageReaction = z.infer<typeof MessageReactionSchema>;

/**
 * The original message a saved copy came from (KAN-108). A reference only:
 * it grants no access to the source; the saved text stays readable when the
 * source is no longer accessible.
 */
export const SavedFromSchema = z
  .object({
    conversationId: IdSchema,
    messageId: MessageIdSchema,
  })
  .meta({ id: "SavedFrom" });
export type SavedFrom = z.infer<typeof SavedFromSchema>;

/** A quote can target only a user or an integration message (KAN-168). */
export const ReplyToKindSchema = z.enum(["user", "integration"]);
export type ReplyToKind = z.infer<typeof ReplyToKindSchema>;

/**
 * The quoted message embedded in `Message.replyTo` (KAN-168, ADR-0035). It is
 * the current state of the target: `text` reflects edits, and a soft-deleted
 * target is a tombstone with empty `text` and non-null `deletedAt` (the client
 * shows «сообщение удалено»). `userId` is `null` for an integration message.
 */
export const ReplyToSchema = z
  .object({
    id: MessageIdSchema,
    userId: z.uuid().nullable(),
    kind: ReplyToKindSchema,
    text: z.string(),
    deletedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: "ReplyTo" });
export type ReplyTo = z.infer<typeof ReplyToSchema>;

/**
 * A message as both sides see it. `id` names it in generated schemas
 * (`$ref: Message`), e.g. in the WebSocket reference `docs/websocket.md`.
 */
export const MessageSchema = z
  .object({
    id: z.string(),
    conversationId: z.uuid(),
    /** Place in the conversation, given once when the message is created. */
    seq: SeqSchema,
    /**
     * Number of the message's last change in the conversation. Every change
     * (a new message, or a cleared `savedFrom` link) takes the next number,
     * without gaps (ADR-0011, "Номер клиента").
     */
    changeSeq: SeqSchema,
    /** The id the sender's client made; match a pending message by it. */
    clientId: z.uuid(),
    /**
     * `user`: written by a person; `system`: generated by the server;
     * `integration`: a GitHub event with no author.
     */
    kind: MessageKindSchema,
    /** The author. `null` for a `system` or `integration` message. */
    userId: z.uuid().nullable(),
    /**
     * Raw user text: the Markdown subset with `<@userId>` mentions described
     * in `docs/message-formatting.md`, or `""` for a tombstone. The server
     * never renders HTML.
     */
    text: z.string(),
    /**
     * Mentioned participants, unique by `userId`, with current display names
     * (KAN-154). Self-mentions are included; system, integration and deleted
     * messages have an empty list. Parse `<@userId>` tokens from `text`.
     */
    mentions: z.array(MessageMentionSchema),
    /**
     * Current reactions of a live user message grouped by emoji, in the
     * fixed palette order (KAN-151, KAN-170). Each reaction lists the ids of
     * users who chose it, ordered by reaction creation time then user id.
     * The list is identical for every viewer; the client derives the count
     * and whether the current user reacted. Empty for a message without
     * reactions, and always `[]` for `system`, `integration` and deleted
     * messages.
     */
    reactions: z.array(MessageReactionSchema),
    /** The source of a saved copy; `null` for an ordinary message. */
    savedFrom: SavedFromSchema.nullable(),
    /** When the message was last edited; `null` if it was never edited. */
    editedAt: z.iso.datetime().nullable(),
    /**
     * When the message was soft-deleted; `null` for a live message. A deleted
     * message keeps its row with empty `text`, the same `seq` and a new
     * `changeSeq`; it is never restored (KAN-153, ADR-0011).
     */
    deletedAt: z.iso.datetime().nullable(),
    /** `id` of the root message this replies to; `null` for a root message. */
    parentId: MessageIdSchema.nullable(),
    /**
     * `id` of the message this message quotes (`reply`); `null` when it is
     * not a reply to a specific message. Independent of `parentId` (KAN-168):
     * a message may be both a thread reply and a quote, and a quote in the
     * main feed never creates a thread.
     */
    replyToMessageId: MessageIdSchema.nullable(),
    /**
     * The quoted message as it is now: current `text`, or a tombstone with
     * empty `text` and non-null `deletedAt` when the target was soft-deleted.
     * `null` when `replyToMessageId` is `null` (or the target no longer
     * exists). The quote is live on every load/sync; editing or deleting the
     * target sends its own `message:updated` and does not change the reply's
     * `changeSeq` (ADR-0035).
     */
    replyTo: ReplyToSchema.nullable(),
    /** Number of replies in the thread; `0` for a reply. */
    replyCount: z.number().int().min(0),
    /**
     * When the latest reply in the thread was created; `null` when there are no
     * replies or this message is a reply.
     */
    lastReplyAt: z.iso.datetime().nullable(),
    /**
     * Distinct authors of the thread's replies, the latest reply's author
     * first; empty for a reply or a root without replies.
     */
    replyParticipantIds: z.array(z.uuid()),
    /**
     * Whether the current user is subscribed to this message's thread
     * (KAN-158). Subscription is manual per root; always `false` for a reply
     * or a system message.
     */
    threadSubscribed: z.boolean(),
    /**
     * Number of live replies in this root's thread written by another user
     * with `seq` above the subscriber's read mark (KAN-158). `0` when the
     * current user is not subscribed or the message is not a root (a reply or
     * a system message); thread replies never count in the conversation's
     * `unreadCount`.
     */
    threadUnreadCount: z.number().int().min(0),
    createdAt: z.iso.datetime(),
  })
  .meta({ id: "Message" });
export type Message = z.infer<typeof MessageSchema>;

/**
 * Why the server did not do what the client asked:
 *
 * - `invalid_payload`: the payload failed its schema, the `clientId` was
 *   already used for a message in another conversation, `savedFrom` was sent
 *   to a conversation other than the user's own self chat, `parentId` is
 *   not a root user or integration message of the same conversation (a reply
 *   to a reply, a system or deleted message, or a message of another
 *   conversation), `replyToMessageId` is not a live user or integration
 *   message of the same conversation (a deleted, system or foreign message),
 *   or a `<@userId>` mention names a nonexistent user or a user without
 *   access to this conversation. A bug in the client; don't retry.
 * - `not_found`: no such conversation, or the user is not in it or no longer
 *   in its workspace; or `savedFrom` points to a source conversation or
 *   message the user cannot read. One answer for all.
 * - `read_only`: the other person has left the workspace; the conversation
 *   can be read, not written to. Checked before mention validation.
 * - `unavailable`: the server failed (the database is down). Retry with the
 *   same `clientId`: it never makes a duplicate.
 */
export const MessageErrorSchema = z.enum([
  "invalid_payload",
  "not_found",
  "read_only",
  "unavailable",
]);
export type MessageError = z.infer<typeof MessageErrorSchema>;

/**
 * Why `message:send` did not save the message. All `MessageError` codes plus
 * `rate_limited`: the socket exceeded its in-memory token bucket (10 messages
 * in a burst, then 1 per second). The ack then also carries `retryAfterMs`.
 */
export const SendMessageErrorSchema = z.enum([
  "invalid_payload",
  "not_found",
  "read_only",
  "unavailable",
  "rate_limited",
]);
export type SendMessageError = z.infer<typeof SendMessageErrorSchema>;

/**
 * `message:send`: the client makes `clientId` with `crypto.randomUUID()`.
 * `savedFrom` is allowed only in the user's own self chat ("Избранное").
 * `parentId` makes the message a reply in the thread of that root user or
 * integration message; without it the message is a root. `replyToMessageId`
 * quotes a live user or integration message of the same conversation
 * (independent of `parentId`; it never creates a thread). `text` is the raw
 * Markdown subset from `docs/message-formatting.md`.
 */
export const SendMessagePayloadSchema = z.object({
  conversationId: IdSchema,
  clientId: IdSchema,
  text: MessageTextSchema,
  savedFrom: SavedFromSchema.optional(),
  parentId: MessageIdSchema.optional(),
  replyToMessageId: MessageIdSchema.optional(),
});
export type SendMessagePayload = z.infer<typeof SendMessagePayloadSchema>;

const SendMessageFailureSchema = z
  .object({
    ok: z.literal(false),
    error: SendMessageErrorSchema,
    /** How long to wait before retrying; present only for `rate_limited`. */
    retryAfterMs: z.number().int().positive().optional(),
  })
  .refine(
    (value) =>
      value.error === "rate_limited"
        ? value.retryAfterMs !== undefined
        : value.retryAfterMs === undefined,
    { message: "retryAfterMs is required for rate_limited and forbidden otherwise" },
  );

/**
 * The answer to `message:send`. On a retry with the same `clientId` it is the
 * message saved the first time. A `rate_limited` refusal saves nothing and
 * includes `retryAfterMs`: repeat with the same `clientId` after that pause.
 */
export const SendMessageAckSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), message: MessageSchema }),
  SendMessageFailureSchema,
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
export const SyncMessagesAckSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    messages: z.array(MessageSchema),
    hasMore: z.boolean(),
    lastChangeSeq: SeqSchema,
  }),
  z.object({ ok: z.literal(false), error: MessageErrorSchema }),
]);
export type SyncMessagesAck = z.infer<typeof SyncMessagesAckSchema>;
