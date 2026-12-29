import { z } from 'zod';
import type { ConversationReadState } from './schemas/conversation.ts';
import type { GithubPullRequestsUpdatedPayload } from './schemas/github.ts';
import type {
  Message,
  SendMessageAck,
  SendMessagePayload,
  SyncMessagesAck,
  SyncMessagesPayload,
} from './schemas/message.ts';
import type { NotificationChanged } from './schemas/notification.ts';
import type {
  MessagePinnedPayload,
  MessageUnpinnedPayload,
} from './schemas/pin.ts';
import type {
  BoardColumn,
  TaskCard,
  TaskDeletedPayload,
  TaskMoveResult,
} from './schemas/task.ts';
import type { ThreadStateUpdatedPayload } from './schemas/thread.ts';
import type {
  TypingChangedPayload,
  TypingSetPayload,
} from './schemas/typing.ts';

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
  /**
   * Started or stopped typing in a conversation or in one of its threads
   * (KAN-142, KAN-157), fire-and-forget: no ack, accepted or rejected.
   * Ephemeral: no database write, no counters, not in `message:sync`. The
   * server checks access like `message:send`, checks that `parentId` (when
   * set) is a live root message of the conversation, and sends
   * `typing:changed` to the other sockets in the conversation room.
   */
  'typing:set': (payload: TypingSetPayload) => void;
}

/**
 * Events the server sends. Board and task events go to the project room
 * `project:<projectId>` after a committed HTTP mutation (KAN-121). There are
 * no client-to-server board events.
 */
export interface ServerToClientEvents {
  /**
   * A new message in a conversation the user is in. If its `changeSeq` is
   * greater than the client's number + 1, a change was missed: call
   * `message:sync`. An older or repeated number is not a gap.
   */
  'message:new': (message: Message) => void;
  /**
   * A message changed: edited or soft-deleted (KAN-148, KAN-153). The full
   * current state is sent, with `editedAt` or `deletedAt` set and empty
   * `text` for a deleted message. Sent after the HTTP mutation commits to the
   * conversation room, including the author's other tabs.
   */
  'message:updated': (message: Message) => void;
  /**
   * A message was pinned in a conversation (KAN-152). Sent after the HTTP
   * mutation commits to the conversation room, including the author's other
   * tabs and other backend instances. Clients refetch the pinned list over
   * HTTP; pin metadata is not part of `Message`.
   */
  'message:pinned': (payload: MessagePinnedPayload) => void;
  /**
   * A message was unpinned (KAN-152), including when soft deletion removed
   * its pin. Clients refetch the pinned list over HTTP.
   */
  'message:unpinned': (payload: MessageUnpinnedPayload) => void;
  /**
   * A user started or stopped typing in a conversation's main feed
   * (`parentId: null`) or in one thread (KAN-142, KAN-157).
   */
  'typing:changed': (payload: TypingChangedPayload) => void;
  /**
   * The recipient's read state of a conversation changed (KAN-150). Sent
   * only to the recipient's `user:<userId>` room, so every tab and every
   * backend instance sees the same counters; it is never sent to the other
   * participants.
   */
  'conversation:read_updated': (state: ConversationReadState) => void;
  /**
   * The current user's state of a thread changed (KAN-158): subscribed,
   * unsubscribed, marked read, or its `unreadCount` changed because of a new
   * or deleted reply. Sent only to the user's `user:<userId>` room.
   */
  'thread:state_updated': (payload: ThreadStateUpdatedPayload) => void;
  'notification:changed': (change: NotificationChanged) => void;
  /** A task was created in the project (KAN-121). */
  'task:created': (task: TaskCard) => void;
  /** A task changed: fields, status, assignee, due date, priority or blocking. */
  'task:updated': (task: TaskCard) => void;
  /** A task was archived: hidden from the board until restored. */
  'task:archived': (task: TaskCard) => void;
  /** An archived task was restored to the end of its column. */
  'task:restored': (task: TaskCard) => void;
  /** A task was permanently deleted. */
  'task:deleted': (payload: TaskDeletedPayload) => void;
  /** A task moved to another position and/or column. */
  'task:moved': (payload: TaskMoveResult) => void;
  /** The project's columns in their new order after a column mutation. */
  'board:columns_updated': (columns: BoardColumn[]) => void;
  /**
   * Pull requests linked to tasks changed (ADR-0027). No PR details are in
   * the event: refetch the task's pull requests over HTTP.
   */
  'github:pull_requests_updated': (
    payload: GithubPullRequestsUpdatedPayload,
  ) => void;
  /** See `SocketExceptionSchema`. */
  exception: (error: SocketException) => void;
}
