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
// UUID. Inside inline code and fenced code blocks tokens are plain text and
// are not mentions (docs/message-formatting.md).
const MENTION_UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
const MENTION_UUID_EXACT = new RegExp(`^${MENTION_UUID}$`);

/**
 * The mention token for a user: `<@userId>`, with the UUID in lower case.
 * The one place that fixes the token format for clients and the server.
 */
export function mentionToken(userId: string): string {
  return `<@${userId.toLowerCase()}>`;
}

/**
 * Unique user ids mentioned in `text`, in order of first appearance and in
 * lower case. Duplicate tokens of the same user collapse into one id. Code
 * spans and fenced code blocks are skipped: mentions are not recognized
 * there. A token whose contents are not a UUID is ordinary text.
 */
export function extractMentionUserIds(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "`") {
      // An odd number of backslashes escapes this backtick (CommonMark), so
      // it is plain text. Only this backtick is skipped: after `\`` the next
      // backtick can still start a code span.
      if (isEscapedAt(text, index)) {
        index += 1;
        continue;
      }
      let run = 1;
      while (text[index + run] === "`") run += 1;
      if (isFenceOpening(text, index, run)) {
        const closing = findClosingFence(text, index + run, run);
        // An unclosed fenced block runs to the end of the text.
        if (closing === -1) return ids;
        index = closing;
        continue;
      }
      const closing = findClosingInlineBackticks(text, index + run, run);
      if (closing !== -1) {
        index = closing + run;
        continue;
      }
      // An unclosed inline backtick is ordinary text.
      index += run;
      continue;
    }
    if (char === "<" && text[index + 1] === "@") {
      const end = text.indexOf(">", index + 2);
      if (end !== -1) {
        const candidate = text.slice(index + 2, end);
        if (MENTION_UUID_EXACT.test(candidate)) {
          const id = candidate.toLowerCase();
          if (!seen.has(id)) {
            seen.add(id);
            ids.push(id);
          }
          index = end + 1;
          continue;
        }
      }
    }
    index += 1;
  }
  return ids;
}

/**
 * Whether the character at `index` is escaped by a backslash outside a code
 * span. Only an odd run of backslashes escapes it: two backslashes are one
 * escaped backslash and leave the next character unescaped (CommonMark).
 */
function isEscapedAt(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Whether the backtick run at `index` opens a fenced code block: it starts a
 * line with up to three spaces of indentation, has at least three backticks,
 * and its info string has no backtick (CommonMark fenced code block).
 */
function isFenceOpening(text: string, index: number, run: number): boolean {
  if (run < 3) return false;
  const lineStart = text.lastIndexOf("\n", index - 1) + 1;
  if (!/^ {0,3}$/.test(text.slice(lineStart, index))) return false;
  const lineEnd = text.indexOf("\n", index + run);
  const info = text.slice(
    index + run,
    lineEnd === -1 ? text.length : lineEnd,
  );
  return !info.includes("`");
}

/**
 * The index just after the closing fence run of a fenced block after `from`,
 * or `-1`. The closing fence is its own line: up to three spaces, a run of at
 * least `run` backticks, and only whitespace after it.
 */
function findClosingFence(text: string, from: number, run: number): number {
  let lineStart = text.indexOf("\n", from);
  if (lineStart === -1) return -1;
  lineStart += 1;
  while (lineStart <= text.length) {
    const lineEnd = text.indexOf("\n", lineStart);
    const line = text.slice(
      lineStart,
      lineEnd === -1 ? text.length : lineEnd,
    );
    const match = /^( {0,3})(`+)[ \t\r]*$/.exec(line);
    if (match && match[2] && match[2].length >= run) {
      return lineStart + (match[1]?.length ?? 0) + match[2].length;
    }
    if (lineEnd === -1) break;
    lineStart = lineEnd + 1;
  }
  return -1;
}

/**
 * The index of the closing backtick run after `from`, or `-1`. An inline code
 * span closes with a run of exactly the same length and cannot cross a
 * paragraph break (a blank line), the start of a fenced code block or a list
 * item that can interrupt/continue the current list (CommonMark).
 */
function findClosingInlineBackticks(
  text: string,
  from: number,
  run: number,
): number {
  const listContext = listContextAt(text, from);
  let index = from;
  while (index < text.length) {
    if (text[index] === "\n") {
      const nextLine = index + 1;
      if (
        isBlankLineAt(text, nextLine) ||
        isFenceOpeningAtLine(text, nextLine) ||
        isListItemBoundaryAtLine(text, nextLine, listContext)
      ) {
        return -1;
      }
      index += 1;
      continue;
    }
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    let length = 1;
    while (text[index + length] === "`") length += 1;
    if (length === run) return index;
    index += length;
  }
  return -1;
}

/** Whether the line at `lineStart` is empty or only spaces and tabs. */
function isBlankLineAt(text: string, lineStart: number): boolean {
  let index = lineStart;
  while (
    index < text.length &&
    (text[index] === " " || text[index] === "\t" || text[index] === "\r")
  ) {
    index += 1;
  }
  return index === text.length || text[index] === "\n";
}

/** Whether the line at `lineStart` opens a fenced code block. */
function isFenceOpeningAtLine(text: string, lineStart: number): boolean {
  let index = lineStart;
  while (index - lineStart < 3 && text[index] === " ") index += 1;
  if (text[index] !== "`") return false;
  let run = 1;
  while (text[index + run] === "`") run += 1;
  return isFenceOpening(text, index, run);
}

type ListContext =
  | { kind: "bullet" }
  | { kind: "ordered"; delimiter: "." | ")" };

type ListItemMarker =
  | { kind: "bullet"; hasContent: boolean }
  | {
      kind: "ordered";
      delimiter: "." | ")";
      start: number;
      hasContent: boolean;
    };

/**
 * The Markdown list marker at the line: up to three spaces, a bullet (`-`,
 * `+`, `*`) or an ordered marker (`1.`, `1)`), a space or tab, and content.
 */
function listItemMarkerAtLine(
  text: string,
  lineStart: number,
): ListItemMarker | null {
  let index = lineStart;
  while (index - lineStart < 3 && text[index] === " ") index += 1;
  const marker = text[index];
  let ordered: { delimiter: "." | ")"; start: number } | null = null;
  if (marker === "-" || marker === "+" || marker === "*") {
    index += 1;
  } else if (marker !== undefined && /[0-9]/.test(marker)) {
    let digits = 0;
    while (digits < 9 && /[0-9]/.test(text[index + digits] ?? "")) {
      digits += 1;
    }
    const delimiter = text[index + digits];
    if (delimiter !== "." && delimiter !== ")") return null;
    ordered = {
      delimiter,
      start: Number(text.slice(index, index + digits)),
    };
    index += digits + 1;
  } else {
    return null;
  }
  if (text[index] !== " " && text[index] !== "\t") return null;
  const lineEnd = text.indexOf("\n", index + 1);
  const rest = text.slice(index + 1, lineEnd === -1 ? text.length : lineEnd);
  const hasContent = /[^ \t\r]/.test(rest);
  return ordered
    ? { kind: "ordered", ...ordered, hasContent }
    : { kind: "bullet", hasContent };
}

/**
 * The list context of the block containing `index`: bullets always interrupt a
 * paragraph, `1.`/`1)` starts a new ordered list, and `2.`/`2)` etc. only
 * continues an already open ordered list with the same delimiter.
 */
function listContextAt(text: string, index: number): ListContext | null {
  const targetLineStart = text.lastIndexOf("\n", index - 1) + 1;
  let blockStart = targetLineStart;
  while (blockStart > 0) {
    const previousEnd = blockStart - 1;
    const previousStart = text.lastIndexOf("\n", previousEnd - 1) + 1;
    if (isBlankLineAt(text, previousStart)) break;
    blockStart = previousStart;
  }
  let context: ListContext | null = null;
  let lineStart = blockStart;
  while (lineStart <= targetLineStart) {
    const marker = listItemMarkerAtLine(text, lineStart);
    if (marker?.hasContent) {
      if (marker.kind === "bullet") {
        context = { kind: "bullet" };
      } else if (
        marker.start === 1 ||
        lineStart === blockStart ||
        (context?.kind === "ordered" &&
          context.delimiter === marker.delimiter)
      ) {
        context = { kind: "ordered", delimiter: marker.delimiter };
      }
    }
    if (lineStart === targetLineStart) break;
    const lineEnd = text.indexOf("\n", lineStart);
    if (lineEnd === -1) break;
    lineStart = lineEnd + 1;
  }
  return context;
}

/** Whether the line at `lineStart` starts a list item inside the current code paragraph. */
function isListItemBoundaryAtLine(
  text: string,
  lineStart: number,
  context: ListContext | null,
): boolean {
  const marker = listItemMarkerAtLine(text, lineStart);
  if (!marker || !marker.hasContent) return false;
  if (marker.kind === "bullet" || marker.start === 1) return true;
  return (
    context?.kind === "ordered" && context.delimiter === marker.delimiter
  );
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
 *   conversation), or a `<@userId>` mention names a nonexistent user or a
 *   user without access to this conversation. A bug in the client; don't retry.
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
 * `message:send`: the client makes `clientId` with `crypto.randomUUID()`.
 * `savedFrom` is allowed only in the user's own self chat ("Избранное").
 * `parentId` makes the message a reply in the thread of that root user or
 * integration message; without it the message is a root. `text` is the raw
 * Markdown subset from `docs/message-formatting.md`.
 */
export const SendMessagePayloadSchema = z.object({
  conversationId: IdSchema,
  clientId: IdSchema,
  text: MessageTextSchema,
  savedFrom: SavedFromSchema.optional(),
  parentId: MessageIdSchema.optional(),
});
export type SendMessagePayload = z.infer<typeof SendMessagePayloadSchema>;

/**
 * The answer to `message:send`. On a retry with the same `clientId` it is the
 * message saved the first time.
 */
export const SendMessageAckSchema = z.discriminatedUnion("ok", [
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
