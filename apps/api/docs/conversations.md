# Conversations, channels, groups, self chats and threads (`src/conversations/`)

[← Backend rules](../AGENTS.md)

Conversations (KAN-96, KAN-106, KAN-107, KAN-108, `src/conversations/`, [ADR-0019](../../../docs/adr/0019-direct-messages.md),
[ADR-0025](../../../docs/adr/0025-project-channels-and-conversation-kinds.md)): one `conversations` table with `kind`
(`dm`, `channel`, `group`, `self`), `conversation_members`, `messages` (`kind` user/system, nullable author for system
messages; nullable `saved_from_conversation_id` and `saved_from_message_id` for a saved copy). Read or write a
conversation only after `findAccessibleConversation()` (`conversation-access.ts`): the
user is still in its workspace and either in `conversation_members` for a dm or group, in the project of an open
channel, both in the project and in `conversation_members` for a closed channel, or its owner (and in
`conversation_members`) for a self chat; otherwise answer
`conversationNotFound()` (404 / `not_found`). Direct-message membership rows stay
after a user leaves; group membership is removed when a user leaves or is removed from their workspace; channel
membership follows project and workspace membership (`ChannelsService`/`GroupsService` hooks called in the same
transaction). Project channels (`ChannelsService`/`ChannelsController`): the default public channel
«Обсуждения» is created with a project; `ChannelsService.backfillDefaultChannels()` runs at API startup (after
`app.init()` attaches the WebSocket server, before listening) for projects and members the previous API created after
the migration, so `GET` stays read-only, and subscribes open sockets of a restored channel's project members. The
startup attempt is bounded by a common budget (statement, lock and transaction timeouts plus a client-side deadline
that drops an unresponsive connection) covering discovery, workspace transactions and the room access checks, so a
held workspace lock or a silent server does not keep the HTTP port closed; workspaces deferred by the budget are tried
first on retry, and failed or deferred workspaces and failed room re-checks are retried in the background with a
pause. The default channel name is reserved: `create()` rejects it with `409 channel_name_taken` until the backfill
has created the open default channel. Channel rooms are joined only after a fresh access check and checked again
after joining (ADR-0020): a delayed join started after a removal does not enter the room, and a removal between the
two checks is caught by the second check (the sockets may be in the room briefly until it runs). Only `project_admin`
creates channels and manages closed-channel members; a Project Admin sees every
channel card but reads/writes a closed channel only after joining. System messages go through
`MessagesService.addSystemMessage(tx, ...)` in the event's transaction and are broadcast after commit with
`RealtimeRooms.emitNewMessage()`.
Groups (`GroupsService`/`GroupsController`, `/api/workspaces/:id/groups`): any workspace member creates one; the
creator becomes `owner_id` and a participant, and `participantIds` (0–99 other members of the same workspace) are
added in the same transaction, so a group has 1–100 participants total. The name is optional (0–100 after trim,
stored NULL when empty), not unique. Only participants read a group; only its owner renames it or adds/removes
participants. Leaving or being removed deletes the `conversation_members` row, so access is revoked in the database
and the sockets leave the group room after commit like channels (the Redis outage caveat of ADR-0011 applies to
groups too), while message rows stay; adding the user back restores the whole history. The owner's departure passes
ownership to the earliest remaining participant (ordered by `conversation_members.created_at` then `user_id`;
participants created together share a timestamp, so the tie is broken by the lower id); the last participant leaving
deletes the conversation. Adding, leaving and removal write system messages
(«X присоединился», «X покинул группу», «X исключён из группы»); creation writes none. Workspace removal/leaving
uses `GroupsService.removeFromWorkspaceGroups()` in the same transaction as the membership deletion: it removes the
user from all groups without system messages, passes ownership on, deletes groups left without participants, and
returns all group ids whose sockets must leave the rooms after commit (`ChannelsService.leaveChannelRooms()`). Group
room joins/leaves use the same post-commit re-checks as channels (`ChannelsService.joinChannelRooms()` /
`leaveChannelRooms()`).
Self chats (`ConversationsService.openSelfChat`, `GET /api/workspaces/:id/self-chat`, KAN-108,
[ADR-0026](../../../docs/adr/0026-self-chat.md)): one personal conversation with oneself per user in a workspace,
created lazily on the first `GET` and idempotently (the partial unique index `conversations_self_unique` keeps one
row per workspace and owner when requests race). The owner is
`owner_id` and the only `conversation_members` row. Only the owner reads and writes it; Workspace and Project roles
give no access to somebody else's self chat. Messages use the same history endpoint and WebSocket events/rooms as
other conversations; `message:send` accepts optional `savedFrom { conversationId, messageId }` only when the target
conversation is the sender's self chat. The server checks source access and reads the source message with one
`findAccessibleMessage()` query against one snapshot (so a message that became visible only after access was lost
cannot be copied), takes the source message's text from the database (not from the client `text` payload) and stores
the two nullable columns (generic, so forwarding can allow other
target kinds later without a migration). A composite FK `(saved_from_conversation_id, saved_from_message_id) →
messages(conversation_id, id)` with `ON DELETE SET NULL` keeps the saved copy's text when the original message or
conversation is deleted; losing access to the source never affects the copy. Clearing the link goes through the
trigger `messages_saved_from_clear`: it takes a new `changeSeq` from the copy conversation's `lastSeq` (same
transaction), so `message:sync` returns the copy with `savedFrom: null`; the partial index
`messages_saved_from_idx` serves the FK's lookup of copies. A copy send locks the source message `FOR KEY SHARE`
before locking the self chat row, so a concurrent source deletion and send do not deadlock. This order does not
cover every deletion path: workspace deletion, project deletion with a channel message saved into another
workspace, and two workspaces with saved copies of each other can still lock saved-from rows, copy conversations and
their counters in another order, so PostgreSQL may abort one transaction
with `40P01`. Those operations (`MessagesService.send`, workspace/project removal, workspace member removal/leaving
and group leaving) wrap the whole transaction in `withDeadlockRetry()` (`src/database/deadlock-retry.ts`), which
retries a deadlock victim up to three times; a rolled-back transaction leaves no changes, so repeated attempts are
safe. Leaving or being removed from the workspace keeps the self chat and its membership row, as for DMs, but
access requires workspace membership, so the self chat disappears while the user is out and returns with the
history when they are invited back. Workspace room hooks (`joinWorkspaceRooms` / `leaveWorkspaceRooms`) cover `dm`
and `self`, so the owner's sockets enter and leave the self chat room with the workspace. `MembersService` reads the
personal room names in the same transaction as the membership deletion (`workspaceRoomNames()`) and passes them to
`leaveWorkspaceRooms()`, which takes local sockets out immediately before the membership re-check, so a failed read
after the commit cannot delay the removal; the re-check restores rooms if the user was invited back meanwhile.
Channel and group room revocation starts alongside that hook and does not wait for personal room reconciliation.
`RealtimeRooms.leave()` removes local sockets synchronously; other instances process the Redis `socketsLeave`
without confirmation and may still receive an in-flight `message:new` until they handle it. The hooks reconcile rooms
against the current membership repeatedly; a failed re-check after joining or exhausted attempts to stabilize the
membership leave the joined rooms at once (fail closed). There is no background retry or delayed pass: a delayed task
could read membership after a return and join after the next removal's leave, leaving an excluded socket in the room
if the process stops before its re-check. A member who is still in the workspace may miss events until reconnecting or
opening the chat (`message:sync` catches up). Two remote orderings are possible:
- A late `socketsLeave` after a join from another instance can leave a DM socket out of `chat:<id>` until the socket
  reconnects or the chat is opened again (`openDirectMessage`/`openSelfChat` reconcile for an active member);
  `message:sync` catches up. In a self chat `message:send` additionally broadcasts `message:new` only for
  `kind = 'self'` to the sender's `user:<id>` room using the conversation kind read with the save (no query after
  commit).
- A late `socketsJoin` after a removal's `socketsLeave` can happen while all processes stay alive, not only in
  the short window between a synchronous join and its re-check if the process stops (ADR-0020): the Redis adapter
  publishes `socketsJoin` without confirmation and does not guarantee cross-instance delivery order, so a join
  emitted before the removal can reach the socket's instance after the removal's leave and re-subscribe the
  socket. No background task can repeat a join after a completed removal; this ordering existed for
  `joinWorkspaceRooms()` and `openDirectMessage()` before KAN-108. Once the user is removed,
  `openDirectMessage()`/`openSelfChat()` return 404 before any room reconciliation, so opening the chat does
  not remove that subscription; reconnecting the socket does (the old connection closes and the new one gets
  only current rooms). History, send and `message:sync` still check access in the DB, not in the room.
An already-authorized self-chat send can still reach the owner's other tabs through that user room after a local leave
from `chat:<id>` (the ADR-0020 check-then-act window); it reveals nothing to other users and new requests are refused.
The sender is the only recipient in a self chat, so the owner's open tabs get new messages even if the `chat:<id>`
subscription is lost or delayed, and `message:sync` recovers anything missed; other conversation kinds broadcast
only to `chat:<id>`. Account deletion is not implemented yet
(ADR-0016/KAN-90); when it is, it must delete the self conversation and its messages in the same transaction (the
`owner_id` FK already cascades on a hard user delete, and workspace deletion cascades conversations and messages).

Threads (`MessagesService`, KAN-123): one-level replies. `messages.parent_id` points at a root user message
(`parent_id IS NULL`, `kind = 'user'`) of the same conversation. A composite FK
`(conversation_id, parent_id) → messages(conversation_id, id)` and the check `parent_id <> id` keep it in the
same conversation and not to itself, with no `ON DELETE` action; partial indexes `messages_thread_replies_idx`
and `messages_root_history_idx` serve thread pages and root-only history. A reply is an ordinary message with
`parentId`: same `seq`/`changeSeq` counter, same `chat:<id>` room (a self chat still also goes to the owner's
`user:<id>` room), same access and `clientId` idempotency; there is no separate thread room and no
`message:updated` for the root. `message:send` accepts optional `parentId`; it is validated inside the
conversation transaction after the retry lookup by `clientId` and before taking the next `seq`, and a
missing/non-root/system/foreign message returns `invalid_payload` (a retry returns the saved message with its own
`parentId` and current summary). The root summary (`replyCount`, `lastReplyAt`, `replyParticipantIds` ordered by
each author's latest reply, latest first) is computed in the same snapshot for a page, `message:sync` or retry,
never stored, and does not change the root's `changeSeq`; replies always carry the empty summary.
`GET /api/conversations/:id/messages` returns only roots; `GET /api/conversations/:id/messages/:messageId/replies`
pages one root's replies (404 without access or for a message that is not a root user message of the
conversation); `message:sync` returns changed roots and replies. A `MessagePage.lastChangeSeq` cursor only catches
changes after its snapshot — it is not confirmation that existing replies were loaded, so read a root's thread via
`/replies`. System messages are never replies.
