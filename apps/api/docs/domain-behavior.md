# Backend domain behavior

Read the relevant section before changing a domain. Package-wide rules and verification commands are in [AGENTS.md](../AGENTS.md).

## Workspaces and invitations

Workspaces (`src/workspaces/`): the workspace itself (KAN-75) and its members — list,
role change, removal, leave, ownership transfer (KAN-79) — are implemented. Who may do what is in
`workspace-permissions.ts` (the matrix of [docs/permissions.md](../../../docs/permissions.md)); a stranger gets the same
404 as for a missing workspace; a transaction that changes a workspace or its members starts with `lockMembership()`
(`workspace-locks.ts`, the lock order is explained there), or with `lockWorkspace()` when the user is not a member yet
(accepting an invitation). Invitations (KAN-79, `InvitationsService`): the table keeps only pending ones (accept,
decline and cancel delete the row) and only the SHA-256 of the link token; the email goes after the commit (ADR-0015).

## Projects

Projects (`src/projects/`): projects and their members (contract KAN-71, implementation KAN-93; project key and
default task statuses KAN-122). Who may do what is in `project-permissions.ts`; `findProjectAccess()`
(`project-access.ts`) reads the project with the caller's roles and answers 404 to whoever may not see it;
`findProjectMemberAccess()` additionally refuses workspace Owners/Admins who are not project members (404). Changes
start with `lockMembership()` like the workspace ones. A project's `key` is 2–10 characters A–Z/0–9 starting with a
letter, normalized to upper case by `ProjectKeySchema` and unique per workspace (`projects_workspace_id_key_unique`
plus a format `CHECK`); it is required on create (`POST`), editable through `PATCH` only while the project has no
tasks at all, active or archived (`409 project_key_locked` otherwise; the same normalized key is a true no-op
without a task lookup or `updatedAt` bump), and a conflict answers `409 project_key_taken`. `PATCH` takes the project
row `FOR UPDATE` before checking for tasks; a key change resets `projects.next_task_number` to 1 so the first task
under the new key gets number 1. `POST` inserts the four `DEFAULT_TASK_STATUSES` (`src/tasks/task-statuses.ts`) in the
same transaction. `project_members` points at `workspace_members` with `ON DELETE CASCADE`, so removal from or
leaving a workspace takes the user out of its projects without code in `MembersService`.

## Tasks and board

Tasks (`src/tasks/`, KAN-122; board, columns, move and blocking KAN-121; contract in
`tasks.schema.ts`/`tasks.controller.ts`/`board.controller.ts`): `/api/workspaces/:id/projects/:projectId/tasks`
supports list (short `TaskCard`s with filters, no description/checklist), create, full read, edit, archive, restore,
permanent delete, history and checklist CRUD; the project board is `BoardService`/`BoardController`
(`GET .../board`, column management under `.../board/columns`, and `PATCH .../tasks/{taskId}/move` on
`TasksController`). Only project members see or change tasks or the board (`findProjectMemberAccess()`); workspace
Owner/Admin outside the project gets 404. Every task/checklist/board mutation locks in the order `lockMembership()` →
`findProjectMemberAccess()` → project row `FOR UPDATE` → statuses/tasks/checklist, wrapped in
`withDeadlockRetry()`. Task numbers are allocated atomically by incrementing `projects.next_task_number` inside that
transaction (a rollback returns the number); deleting a task never reuses its number while the key stays the same
(a key change is allowed only with no tasks and resets the counter). Task/checklist `position` values
are bigint decimal strings with step 1024, appended at the maximum of the target status/task. A task key is
`<project.key>-<number>`. `statusId` must be a status of the same project and `assigneeId` a member of the same
project, both checked in the transaction and answered 400; otherwise 404. A `source` is `{ conversationId, messageId }`
of a channel in the same project that the caller may currently read (`requireAccessibleChannelMessage()` follows
closed-channel membership, ignores soft-deleted messages and locks the conversation `FOR KEY SHARE` and then the
source row `FOR SHARE` until the task is inserted, matching the conversation-then-message order of message edits and
deletes, so a concurrent soft delete waits and then clears the new link, or the check answers 404 if the delete
finished first), otherwise the same 404; a later soft delete clears both
source columns in the same transaction (KAN-153; a physical delete also has `ON DELETE SET NULL`) leaving the task,
and project members see the source only as ids even without access to the closed channel. `PATCH` records one `task_history` row per field whose value really changes (no row on no-op;
checklist changes are not in history; author is null for automatic changes), storing status/user `{ id, label }`
labels at the time of change; an actual status change moves the task to the end of the target status. Archiving,
restoring and deleting are Project Admin only (`canArchiveTask()`, `canDeleteTask()`; Developer gets 403 on an
existing task, non-members and a missing task get 404). `tasks.archived_at` is null while active; `POST .../archive`
sets it and records an `archived` history entry (false → true), `POST .../restore` clears it (true → false) and puts
the task at the end of its current column (`COALESCE(MAX(position), 0) + 1024` through `nextTaskPosition()` under the
project row lock; the status, checklist, history and source stay, and only the `archived` history entry is written).
Both are idempotent no-ops without history when repeated. The board (`GET .../board`) returns every column of the
project in `(position, id)` order, including empty ones, with only active cards (`archived_at IS NULL`) ordered by
`(position, id)`; filters `assigneeId` (UUID or `none` for unassigned), `priority`, `dueFrom` and `dueTo` are
combined with AND and never hide columns. Columns are `task_statuses` (KAN-121): `BoardColumnSchema` is
`{ id, name, position }`; only a Project Admin creates (appended), renames, reorders (body `columnIds` must list
every column of the project exactly once, else 400) or deletes them (`canManageBoardColumns()`; Developer 403,
other-project/missing column 404). Names are trimmed 1–100 characters and unique per project without regard to case
(`task_statuses_project_name_unique`, `409 column_name_taken`). Deleting checks `last_column` before
`column_not_empty`; a column with active or archived tasks cannot be deleted and a project always keeps at least one
column. The first column in board order is the default for new tasks. Renaming to the same trimmed name is a no-op.
`PATCH .../tasks/{taskId}/move` takes `{ statusId, beforeTaskId }`: the moved task must be active (missing 404,
archived `409 task_archived`); `statusId` must belong to the project and `beforeTaskId` (or `null` to append) must be
another active task of the target column in the same project, else 400. The move inserts before `beforeTaskId`,
serializes under the project row lock, writes a `status` history entry only when the column changes, and is a no-op
without history or event when the task would stay in its current position. Positions are active-task bigint step
1024; when the resulting neighbors leave no gap (`right - left <= 1`) the target column's active cards are rebalanced
to 1024, 2048, … in the same transaction (the source column is never rebalanced) and the response `{ task, positions }`
lists their new positions, otherwise `positions` is `[]`. A status change through task `PATCH` also moves the task to
the end of the target column. `tasks.blocked_reason` is nullable (CHECK null or length 1–200); the API exposes
`blockedReason` on `Task`/`TaskCard` and changes it through task `PATCH` (trimmed 1–200 or `null` to clear, allowed
to Project Admin and Developer), recording a `blocked` history entry (old/new string or `null`) only on a real change.
It is not in `CreateTaskRequest`, has no board filter yet, and notifications are deferred. Post-commit events go to
`project:<projectId>`: `task:created` (`TaskCard`), `task:updated` (`TaskCard`, including auto-unassign on member
removal/leave), `task:archived` (`TaskCard`), `task:restored` (`TaskCard` with the new end position), `task:deleted`
(`{ taskId }`), `task:moved` (`{ task, positions }`) and `board:columns_updated` (ordered `BoardColumn[]` after
column create/rename/reorder/delete).
`GET /tasks` returns active tasks only by default and archived tasks with `?archived=true`; `GET` by id and history
work for archived tasks, while `PATCH` and checklist mutations answer `409 task_archived` until restored. `DELETE`
hard-deletes the task; checklist and history go by `ON DELETE CASCADE`, and the task number is not reused while the
key stays the same. Removing a member from a project or workspace, or leaving a workspace, calls
`clearAssigneeForExcludedMember()` (`assignee-removal.ts`) in the same transaction, which clears `assignee_id` on
their tasks and inserts an automatic history row. Migration `20261219213844_steady_anthem` adds the tables, backfills
deterministic keys for existing projects and inserts the four default statuses for each; migration
`20261221081806_task_archive` adds `tasks.archived_at` and the `archived` task history field; migration
`20261221140531_familiar_mikhail_rasputin` adds `tasks.blocked_reason` (with its length CHECK), the `blocked`
task history field and the board column position index.

A task has its own discussion conversation (KAN-174, [ADR-0036](../../../docs/adr/0036-task-discussion-thread.md)):
`conversations.kind = 'task'` with nullable `task_id`, unique per task, and composite FK
`(task_id, project_id) → tasks(id, project_id) ON DELETE CASCADE` (target `tasks_id_project_id_unique`); there is no
reverse FK, `discussionConversationId` is joined in `task-rows.ts` and carried by `TaskCard`/`Task` and every `task:*`
event (`task:deleted` stays `{ taskId }`). `CHECK conversations_channel_fields` allows a project with no name or
visibility for `task`, `conversations_task_fields` requires `task_id` only for `task`. Creating a task inserts the
discussion (no system message) and `conversation_members` rows for all current project members in the same
transaction, then joins their sockets to `chat:<discussionId>` after commit. Deleting a task cascades the conversation,
its messages, pins and notifications and clears its room (`ChannelsService.clearConversationRoom()`); archiving and
restoring do not change access or writing to the discussion. Task discussions follow project membership like an open
channel (`accessibilityFilter`) and do not depend on access to the source channel: a task from a closed channel shows
other project members only `source` with ids, not the closed message or its channel. Project/workspace membership hooks
sync `conversation_members` and rooms for `task` conversations; `markRead` lazily creates a missing row for `task` as
for an open channel. Migration `20261230154219_task_discussion_thread` rebuilds `conversation_kind` with `task` (also
changing `tasks.source_conversation_kind` and recreating its CHECK/FK/default) and backfills a discussion and member
rows for every existing task. `ChannelsService.backfillTaskDiscussions()` runs at API startup (after `app.init()`,
before listening, sharing the startup budget with the default-channel backfill) for tasks created and project members
added by the old API between the migration and the switch: it locks the workspace, creates missing task discussions,
inserts missing project members into existing task discussions with `last_read_seq` at the discussion's current
`last_seq`, retries failed or deferred workspaces in the background, and subscribes open sockets of project members
to the rooms of restored discussions without making `GET` write.

## Conversations and channels

Conversations (KAN-96, KAN-106, KAN-107, KAN-108, KAN-174, `src/conversations/`,
[ADR-0019](../../../docs/adr/0019-direct-messages.md),
[ADR-0025](../../../docs/adr/0025-project-channels-and-conversation-kinds.md),
[ADR-0036](../../../docs/adr/0036-task-discussion-thread.md)): one `conversations` table with `kind`
(`dm`, `channel`, `group`, `self`, `task`), `conversation_members`, `messages` (`kind` user/system/integration, nullable
author for system and integration messages; nullable `saved_from_conversation_id` and `saved_from_message_id` for a
saved copy, `edited_at` and `deleted_at` for edits and soft deletes). Read or write a
conversation only after `findAccessibleConversation()` (`conversation-access.ts`): the
user is still in its workspace and either in `conversation_members` for a dm or group, in the project of an open
channel or task discussion, both in the project and in `conversation_members` for a closed channel, or its owner (and
in `conversation_members`) for a self chat; otherwise answer
`conversationNotFound()` (404 / `not_found`). Direct-message membership rows stay
after a user leaves; group membership is removed when a user leaves or is removed from their workspace; channel and
task discussion membership follows project and workspace membership (`ChannelsService`/`GroupsService` hooks called in
the same transaction). Project channels (`ChannelsService`/`ChannelsController`): the default public channel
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

## Groups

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

## Self chats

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
conversation is physically deleted; a soft delete clears the link in the delete transaction (KAN-153), so a new copy
from a deleted source is refused as `not_found`. Losing access to the source never affects the copy. Clearing the link
goes through the trigger `messages_saved_from_clear`: it takes a new `changeSeq` from the copy conversation's
`lastSeq` (same transaction), so `message:sync` returns the copy with `savedFrom: null`; the partial index
`messages_saved_from_idx` serves the lookup of copies. A copy send locks the source message `FOR KEY SHARE`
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

## Threads

Threads (`MessagesService`, KAN-123): one-level replies. `messages.parent_id` points at a root user or integration
message (`parent_id IS NULL`, `kind IN ('user', 'integration')`) of the same conversation. A composite FK
`(conversation_id, parent_id) → messages(conversation_id, id)` and the check `parent_id <> id` keep it in the
same conversation and not to itself, with no `ON DELETE` action; partial indexes `messages_thread_replies_idx`
and `messages_root_history_idx` serve thread pages and root-only history. A reply is an ordinary message with
`parentId`: same `seq`/`changeSeq` counter, same `chat:<id>` room (a self chat still also goes to the owner's
`user:<id>` room), same access and `clientId` idempotency; there is no separate thread room. Root edits and soft
deletes emit `message:updated` for the root, while replies do not change the root's `changeSeq`. `message:send`
accepts optional `parentId`; it is validated inside the conversation transaction after the retry lookup by
`clientId` and before taking the next `seq`, and a missing/deleted/non-root/system/foreign message returns
`invalid_payload` (a retry returns the saved message with its own `parentId` and current summary). Integration
message roots reject a deleted parent with 404. The root summary (`replyCount`, `lastReplyAt`,
`replyParticipantIds` ordered by each author's latest reply, latest first) is computed in the same snapshot for a
page, `message:sync`, reply creation or retry, never stored, and does not change the root's `changeSeq`; replies
always carry the empty summary. A root with replies can be soft-deleted: the tombstone stays as the thread root,
its existing replies and `/replies` remain readable, and a new reply to it is refused. A deleted reply stays a
tombstone in `/replies` and its parent's summary still counts it. `GET /api/conversations/:id/messages` returns only
roots; `GET /api/conversations/:id/messages/:messageId/replies` pages one root's replies (404 without access or for
a message that is not a root user or integration message of the conversation); `message:sync` returns changed
roots and replies. A `MessagePage.lastChangeSeq` cursor only catches changes after its snapshot — it is not
confirmation that existing replies were loaded, so read a root's thread via `/replies`. System messages are never
replies. Thread subscriptions, reply notifications and per-thread unread state (KAN-158) are described in the next
section; replies-quotes (`replyToMessageId`) are independent of `parentId` and described in
[Message replies and quotes (KAN-168)](#message-replies-and-quotes-kan-168).

## Thread subscriptions and reply notifications (KAN-158)

Manual subscriptions (`MessagesService.subscribeThread` / `unsubscribeThread` / `markThreadRead`,
[ADR-0031](../../../docs/adr/0031-thread-subscriptions.md)) are stored in `thread_subscriptions`: composite primary key
`(root_message_id, user_id)`, `conversation_id` kept equal to the root's conversation by the composite FK
`(conversation_id, root_message_id) → messages(conversation_id, id) ON DELETE CASCADE`, `user_id → users(id) ON DELETE
CASCADE`, `last_read_seq` bigint non-negative default 0, `subscribed_at` default `now()`, index `(user_id,
conversation_id)`. A row exists only for a subscriber and is both the subscription and the high-water mark of read
replies; there is no auto-subscription (the root author, repliers, reacting or mentioned users are not subscribed
implicitly).

- `PUT /api/conversations/:id/messages/:messageId/thread/subscription` locks the conversation row (`FOR UPDATE`,
  `withDeadlockRetry()`) and checks the root like `/replies`: a `user` or `integration` root of the same conversation
  (`parent_id IS NULL`; a deleted root is still allowed, as in `/replies`, and a reply, system or foreign message is
  404). A new row starts with `last_read_seq = conversations.last_seq`, so old replies are read and a concurrent reply
  cannot be lost; repeating an existing subscription keeps `last_read_seq` and reports the current unread count.
  Returns `ThreadState` `{ subscribed, lastReadSeq, unreadCount }`.
- `DELETE .../thread/subscription` removes the row (repeat is idempotent): later replies create no `thread_reply`
  notifications, already created notifications remain, and the answer is `{ subscribed: false, lastReadSeq: null,
  unreadCount: 0 }`.
- `PATCH .../thread/read` with `{ lastReadSeq }` (`MarkThreadReadRequestSchema`, a `SeqSchema` string) clamps the mark
  to the conversation's current `last_seq` and never lowers `last_read_seq`; without a subscription nothing is written
  and the answer is `{ subscribed: false, lastReadSeq: null, unreadCount: 0 }`.
- All three mutations emit `thread:state_updated` (`{ conversationId, rootMessageId, subscribed, lastReadSeq,
  unreadCount }`) to the user's `user:<userId>` room only, after commit and on every instance through the Redis adapter;
  there is no thread room. Reply creation and deletion also emit it to accessible subscribers whose `unreadCount`
  changed (not to the reply author).
- `Message.threadSubscribed` and `Message.threadUnreadCount` are viewer-dependent and filled in every `Message`
  response (history, replies, `message:sync`, send/retry, edit, delete, reactions, pins, etc.). For a root with the
  viewer's subscription, `threadUnreadCount` counts live `user`/`integration` replies of that root by another user
  with `seq > last_read_seq`; for replies, system messages and unsubscribed roots it is `false`/`0`. Thread replies
  never affect the conversation's `unreadCount`, `mentionCount` or `firstUnreadSeq`.

Notifications for replies use the `thread_reply` type: the enum `notification_type` includes `workspace_invitation`,
`mention`, `reply` and `thread_reply`, the CHECK covers `thread_reply` with `conversation_id`, `message_id` (the
reply), `actor_id` (its author), and there is a partial unique index `notifications_thread_reply_unique (recipient_id,
message_id) WHERE type = 'thread_reply'`. When a reply is sent (not on edit or a `clientId` retry), in the same
transaction every accessible subscriber of the root gets a `thread_reply` notification except the author and anyone
already getting a `mention` or `reply` for this reply (priority `mention` > `reply` > `thread_reply`, KAN-168). A
GitHub integration reply has no author (`actor_id = NULL`), so it notifies every accessible subscriber; its
notifications have `data.author: null`. Integration replies create the same `thread_reply` notifications and
`thread:state_updated` events as user replies (the webhook transaction carries them out to `RealtimeRooms` after
commit). `mention` notifications and `notification:changed` carry `rootMessageId` (the reply's `parent_id`, or `null`
for a root message); a mention in a reply never subscribes anyone and never creates a duplicate `thread_reply`.
Editing a reply recalculates `mention` notifications; if an edit adds a `mention` for a recipient who already has
`reply` or `thread_reply` for this message, that lower-priority notification is deleted with `notification:changed`
(`removed`) and replaced by `mention` (one notification per recipient and message). Removing a `mention` does not
restore `reply`/`thread_reply`. Soft-deleting a reply always deletes its `mention`, `reply` and `thread_reply`
notifications by `message_id` and emits `notification:changed` (`removed`) with `rootMessageId`.
`NotificationChanged` is a discriminated union of `workspace_invitation`, `mention`, `reply` and `thread_reply`;
`Notification` likewise has `reply` and `thread_reply` variants with `conversationId`, `messageId`, `rootMessageId`
and `author` (`null` only for `thread_reply` of an integration reply; `reply` always has an author).
`GET /api/notifications` applies the same `accessibilityFilter` to `mention`, `reply` and `thread_reply`.
`PATCH /api/notifications/:id/read` checks only that the notification belongs to the caller (a saved id can still be
marked read after losing access) and returns only `{ id, readAt }`; the root id of the notification's message (for
`mention`, `reply` and `thread_reply`) is carried by the typed `read` `notification:changed` event, emitted only on
the first read.

When `message:new` or `message:updated` carries a root with thread subscribers, `RealtimeRooms` personalizes
`threadSubscribed`/`threadUnreadCount` per socket using the subscribers' states loaded in the transaction; a retried
`message:send` also passes those states. Without subscribers the plain room broadcast stays. Reactions carry the same
`userIds` for every recipient and never trigger per-socket delivery.

## Message replies and quotes (KAN-168)

Replies-quotes ([ADR-0035](../../../docs/adr/0035-message-replies.md)) are separate from threads: `messages.reply_to_message_id`
is a nullable bigint pointing at any live (`deleted_at IS NULL`) `user` or `integration` message of the same
conversation — a root or a thread reply. A message may be both a thread reply (`parentId`) and a quote
(`replyToMessageId`), and a quote in the main feed never creates a thread. The composite FK `(conversation_id,
reply_to_message_id) → messages(conversation_id, id) ON DELETE SET NULL (reply_to_message_id)` (PostgreSQL 15+
column list keeps `NOT NULL` `conversation_id` intact), CHECK `messages_reply_to_not_self`
(`reply_to_message_id IS NULL OR reply_to_message_id <> id`) and partial index `messages_reply_to_idx
(conversation_id, reply_to_message_id) WHERE reply_to_message_id IS NOT NULL` keep it consistent; physical deletion
clears the link through the FK, soft deletion keeps the row.

`message:send` accepts optional `replyToMessageId` in `SendMessagePayload`. Inside the send transaction, after
`parentId` validation and before the `read_only` check (like the structural `parentId` check), the target must be a
live `user` or `integration` message of the same conversation; a deleted, system, missing or foreign target returns
`invalid_payload` without taking a `seq` or bumping the counter. A retry with the same `clientId` returns the stored
message with its own `replyToMessageId` and current quote, even if the retry passes different fields. A message in a
read-only DM with a valid target still answers `read_only`.

`Message` gains `replyToMessageId` and `replyTo` (`ReplyTo`: `{ id, userId, kind, text, deletedAt } | null`,
`userId` null for integration). The quote is live in every serialization place (history, `/replies`, `message:sync`,
`message:send` ack and retry, edit/delete/reaction/pin responses, `message:new`, `message:updated`): `text` is the
target's current text (edits included), and a soft-deleted target is a tombstone with `text: ""` and non-null
`deletedAt`. `withMessageDetails()` loads target rows for a page in one batched query (`loadReplyTargets`), no query
when the page has no quotes; a physically deleted target has already been cleared by the FK, so `replyTo` is `null`.
There is no separate event or fan-out when a target is edited/deleted: the target's usual `message:updated` arrives
with its new `text`/`deletedAt`, clients may refresh cached quotes with `replyTo.id === message.id`, and fresh loads,
`/replies`, `message:sync` and retries contain the current quote; the reply's `changeSeq` does not change.

A `reply` notification is created in the send transaction (not on edit or retry) for the target's author when it has
`userId` (not an integration), is not the sender, still has access to the conversation, and does not already receive a
`mention` for this message; priority is `mention` > `reply` > `thread_reply`. Its fields are `recipient_id` (target
author), `conversation_id`, `message_id` (the new reply), `actor_id` (reply author, non-null), CHECK
`notifications_type_fields` covers the type, and partial unique index `notifications_reply_unique (recipient_id,
message_id) WHERE type = 'reply'`. `Notification` in `GET /api/notifications` carries `conversationId`, `messageId`
(the new reply), `rootMessageId` (the reply's thread root or `null` for the main feed) and `author { id, name }` (the
reply author, never `null` for `reply`). `notification:changed` carries only `conversationId`, `messageId` and
`rootMessageId` (no `author`): clients take the author from the refreshed `GET /api/notifications` list. Editing a
message keeps its `reply` notification while the recipient is not mentioned; if the edit
adds a `mention` for that recipient, `reply`/`thread_reply` is removed (`notification:changed` `removed`) and only
`mention` remains (one notification per recipient and message, priority `mention` > `reply` > `thread_reply`);
removing a `mention` does not restore `reply`/`thread_reply`. Soft-deleting the reply always deletes its `mention`,
`reply` and `thread_reply` notifications and emits `notification:changed` (`removed`) with the same `rootMessageId`.

## Typing indicator in threads (KAN-142, KAN-157)

The typing indicator is ephemeral: `typing:set` is fire-and-forget (no ack) and writes nothing to the database, does
not move `seq`/`changeSeq` and never appears in `message:sync`. Access is checked in
`MessagesService.checkTypingAccess` with the same rules as `message:send` (membership and workspace, and a DM with a
member who left the workspace is read-only). `parentId` is optional: `null` or omitted means the main feed, a root
message id means that thread; when set, it must be a live root `user`/`integration` message of the same conversation
(`parent_id IS NULL`, `deleted_at IS NULL`). A reply, system, deleted, foreign or missing message makes the event
silently ignored, like no access. `typing:changed` is broadcast to `chat:<conversationId>` with the same `parentId` —
`null` for the main feed or the root id for a thread — and there is no separate thread room (ADR-0011, ADR-0030);
clients filter by `parentId`. The sender's own socket does not receive it, the sender's other tabs do with the
sender's `userId`. The server throttles `typing:set` per socket and conversation (2 in a burst, then 1 per 2 s,
excess events silently dropped before the global guard and access check — see [WebSocket event throttling](#websocket-event-throttling-kan-172));
the local indicator timeout still lives on the frontend.

## Message edits and soft deletes

Message mutations (`MessagesService.edit` / `remove`, KAN-148, KAN-153,
[ADR-0011](../../../docs/adr/0011-realtime-messaging.md)): `PATCH /api/conversations/:id/messages/:messageId` with
`{ text }` edits and `DELETE` soft-deletes a live message; both return the updated `Message` and are not retried over
WebSocket. Access is checked first (a missing conversation, an outsider or a non-member gets 404; a read-only DM and
a closed channel still allow the author to change their own messages). The conversation row is locked `FOR UPDATE`
and the mutation runs inside `withDeadlockRetry()`, so concurrent edits and deletes get consecutive `changeSeq`
numbers without gaps; `seq`, `createdAt`, `userId`, `parentId`, `replyToMessageId`, `savedFrom` and the thread
summary stay (editing changes only text and keeps the quoted target), while
`lastMessageAt` is not changed. Only the author of a live `user` message may edit or delete: another member gets
`403 message_not_author`; system and integration messages cannot be edited (`409 message_not_editable`) or deleted
(`409 message_not_deletable`); a deleted message cannot be edited (`409 message_not_editable`). `text` obeys the
same `MessageTextSchema` rules as sending (trimmed 1–4000 characters including markup, no NUL). Editing sets
`editedAt = clock_timestamp()` and the next `changeSeq`. Deleting is soft and irreversible: the row stays with
`deleted_at` set, `text = ''`, the same `seq` and a new `changeSeq`; tombstone rows are returned by history, replies
and `message:sync` and never expose the old text. Deleting also clears `savedFrom` on saved copies in the same
transaction (the existing trigger bumps their `changeSeq` and counter) and clears `tasks.sourceConversationId` /
`sourceMessageId`; deleted messages are excluded from saved-copy sources, task sources, new replies, reactions and
pins (reaction and pin rows are cleared in the delete transaction); mention rows and
`mention`/`reply`/`thread_reply` notifications are handled as described below, quotes of a soft-deleted target
become tombstones in fresh loads, and unread counters and other later features must exclude and clear deleted
messages as well (extension points are noted in `MessagesService.edit`/`remove`).
Repeating a delete by the author returns the same tombstone without a counter
bump and re-emits `message:updated` with the same state (like a repeated send, so a retry can recover a missed
broadcast; clients ignore an equal `changeSeq`). After commit, `RealtimeRooms.emitUpdatedMessage()` broadcasts
`message:updated` with the whole current `Message` to `chat:<conversationId>` (and `user:<ownerId>` for self chats),
so other instances and the author's other tabs receive it; it is not emitted for a refused mutation.

## Message reactions (KAN-151, KAN-170)

Reactions (`MessagesService.addReaction`/`removeReaction`,
[ADR-0028](../../../docs/adr/0028-message-reactions.md), [ADR-0034](../../../docs/adr/0034-message-reaction-user-ids.md))
use a fixed palette from `@app/shared`: `MESSAGE_REACTION_EMOJIS` (`👍`, `❤️`, `😂`, `🎉`, `👀`, `✅`), mirrored by
the PostgreSQL enum `message_reaction_emoji`. `message_reactions` stores one row per `(message_id, user_id, emoji)` as
its primary key, with `conversation_id` kept equal to the message's conversation by the composite FK
`(conversation_id, message_id) → messages(conversation_id, id) ON DELETE CASCADE`, `user_id → users(id) ON DELETE
CASCADE`, index `(user_id, conversation_id)`, and `created_at`. `Message.reactions` is a required array of
`{ emoji, userIds }` without repeated emojis, in palette order and only for emojis with at least one user. Each
`userIds` list contains unique user ids in deterministic order: by reaction creation time (`created_at`), then by
`user_id`; it is identical for every viewer, and the client derives the count (`userIds.length`) and whether the
current user reacted by looking for their id. It is loaded in one batched query per page (`loadReactionRows()`,
ordered by `created_at` then `user_id`), together with history, replies, `message:sync`, send/retry, edit and
reaction responses; it is `[]` for `system`, `integration` and deleted messages.
Leaving a workspace or soft-deleting an account keeps the user row and reaction rows, so the id stays in `userIds`;
the frontend resolves the name from users it knows or shows a placeholder for an unknown id. Hard deletion of a user
row cascades and removes their reactions. The palette is fixed in code and `@app/shared`.

The HTTP API adds and removes a reaction with `PUT /api/conversations/:id/messages/:messageId/reactions` and
`DELETE /api/conversations/:id/messages/:messageId/reactions`, both taking `{ emoji }` and returning the updated
`Message` (body instead of an emoji path parameter: the generated Orval client does not encode path parameters).
Access is checked like reading the conversation under the conversation row lock (`FOR UPDATE`,
`withDeadlockRetry()`): a missing conversation, an outsider, a non-member of a closed channel or a foreign
conversation gets 404; a missing message in it also 404; only a live `user` message can have reactions, otherwise 409
`message_not_reactable`. Reactions are also allowed in a read-only DM (the other person has left the workspace), like
editing or deleting the author's own messages: the user still reads the conversation and can change only their own
reactions; sending new messages there is still `read_only`. Insert uses `ON CONFLICT DO NOTHING` on the primary key, delete matches only the caller's
`(message_id, user_id, emoji)` row, so a user can set each palette emoji once and can remove only their own reaction
(another user's reaction can never be deleted). An actual change increments `conversations.last_seq` and writes the
new `changeSeq` to the message in the same transaction; `seq`, `text`, `editedAt` and `createdAt` stay. Repeating an
existing add or removing an absent reaction is idempotent: no writes, no new `changeSeq`, the current message is
returned and `message:updated` is emitted again. Editing a message preserves its reactions; soft-deleting clears its
reaction rows in the delete transaction (the tombstone has `reactions: []`).

After commit, `RealtimeRooms.emitUpdatedMessage()` sends `message:updated` to `chat:<conversationId>` (and
`user:<ownerId>` for self chats). The message, including `reactions` with `userIds`, is the same for every recipient,
so reactions never trigger per-socket delivery: it is a plain room broadcast like an edit without subscribers (a
root with thread subscribers still personalizes only `threadSubscribed`/`threadUnreadCount` per socket via
`fetchSockets()`, KAN-158). A repeated `message:send` with the same `clientId` returns the saved message through
`retryAnswer()`, and its `message:new` on retry is broadcast with the same reaction `userIds` for everyone (the
sending socket is excluded and gets only the ack). `message:sync` and HTTP responses return the same `userIds`
regardless of the caller.

## Pinned messages (KAN-152)

Pins (`MessagesService.findPinned`/`pin`/`unpin`, [ADR-0029](../../../docs/adr/0029-message-pins.md)) are stored in
`message_pins`: primary key `(conversation_id, message_id)`, `pinned_by → users(id) ON DELETE CASCADE`, composite FK
`(conversation_id, message_id) → messages(conversation_id, id) ON DELETE CASCADE`, `pinned_at` defaulting to
`clock_timestamp()`, index `(conversation_id, pinned_at, message_id)` for the list and an index on `pinned_by` for the
cascade. Pins are available in open and closed channels, DMs and groups; a self chat answers `409 pins_not_supported`
for all three endpoints. Any participant with current access may pin or unpin, not only the author, including in a
read-only DM. Access is checked under the conversation row lock (`FOR UPDATE`, `withDeadlockRetry()`) like reactions:
a missing conversation, an outsider, a non-member of a closed channel or a foreign conversation gets 404; a missing
message in the conversation also 404; only a live `user` or `integration` message can be pinned or unpinned, otherwise
409 `message_not_pinnable` (system and deleted messages are refused). After the conversation lock is acquired access
is checked again in a fresh statement: while the locking query waited, membership could be revoked and another
participant could pin a message, and the waiting request must not act on the stale check or unpin a new pin (ADR-0020).

`GET /api/conversations/:id/pins` returns `PinnedMessage[]` (`{ message, pinnedBy, pinnedAt }`), newest pin first
(`pinned_at DESC, message_id DESC`), joining the current `messages` rows and filtering `deleted_at IS NULL` and
`kind IN ('user', 'integration')`; every returned `Message` has the current thread summary, mentions and reactions.
`PUT` and `DELETE /api/conversations/:id/messages/:messageId/pin` return the current `Message`; `MESSAGE_PIN_LIMIT`
(`@app/shared`) is 100 live pins per conversation, and a new pin over the limit answers `409 message_pin_limit`.
A real pin inserts the row with the caller's id and `clock_timestamp()`; a real unpin deletes it (only by
`(conversation_id, message_id)`). An actual change increments `conversations.last_seq` and writes the next `changeSeq`
to the message in the same transaction, so `message:sync` returns the changed message even though `Message` carries no
pin fields. Repeating an existing pin keeps the original `pinnedBy`, `pinnedAt` and `changeSeq` and does not check the
limit; removing an absent pin also leaves `changeSeq` alone. Both idempotent repeats return the current message and
re-emit their event.

Soft-deleting a message deletes its pin in the same transaction as the tombstone, and after commit `message:unpinned`
is emitted after `message:updated` only when a pin existed; repeating the delete emits no second unpin event.
Physical deletion of the message, conversation or pinner removes pins through the foreign-key cascades. After commit
`RealtimeRooms.emitMessagePinned()` sends `message:pinned` (`{ conversationId, messageId, pinnedBy, pinnedAt }`) and
`emitMessageUnpinned()` sends `message:unpinned` (`{ conversationId, messageId }`) to `chat:<conversationId>` (all
tabs and instances via the Redis adapter; no `user:<ownerId>` room because self chats are refused). Clients use the
events as a signal to refetch `GET /api/conversations/:id/pins` over HTTP, also on opening the conversation and after
reconnecting.

## Mentions and mention notifications (KAN-154)

Mentions are `<@uuid>` tokens in user message text (`extractMentionUserIds()` in `@app/shared`, see
[`docs/message-formatting.md`](../../../docs/message-formatting.md)); tokens inside inline/fenced code are ordinary
text. `message_mentions` stores the current mentions of a message: `(message_id, user_id)` primary key,
`conversation_id` kept equal to the message's conversation by a composite FK `(conversation_id, message_id) →
messages(conversation_id, id) ON DELETE CASCADE`, `user_id → users(id) ON DELETE CASCADE`, indexes
`message_mentions_user_id_idx (user_id, conversation_id)` and `message_mentions_conversation_id_idx
(conversation_id, user_id)`, plus `created_at`. `Message.mentions` is a required array of unique `{ userId, name }`
with the user's current display name, ordered by tokens in the text; it is loaded in one batched query per page
(`loadMentions()`), and is `[]` for `system`, `integration` and soft-deleted messages.

On `message:send` and `edit`, mentioned users are validated inside the message transaction by
`findAccessibleUsers()` (`conversation-access.ts`), which applies the same `accessibilityFilter` as reading the
conversation to all mentioned ids in one query. An unknown id or a user without current access rejects the send with
`invalid_payload` and an edit with `400 validation_failed` (path `text`); in a read-only DM send checks `read_only`
before mention validation. Duplicate tokens of one user collapse into
one mention; self-mention is stored but creates no notification. A saved copy in a self chat uses its copied source
text instead of the client text and copies the source message's stored `message_mentions` rows, not tokens re-parsed
from its text: a legacy source without rows yields a copy with `mentions: []`. Mention names are read from `users`
without re-checking access to the self chat; neither saving nor editing a saved copy creates mention notifications.
Editing a saved copy keeps its stored mentions (including after the source is deleted and `savedFrom` is cleared,
when the stored rows remain) without re-checking access, but new tokens must pass the normal access check. A token
already present in the edited message without a stored row is resolved normally: if its user is accessible (including
the owner in a self chat), edit creates a `message_mentions` row (self-mention creates no notification); if the user is
unknown or inaccessible, the token stays literal text without a row, name or notification; another occurrence of the
same UUID is allowed and stays literal text too. A newly added inaccessible token — a UUID absent from the recognized
mentions of the previous text — still rejects the edit. Legacy messages with tokens but no stored rows get rows created
on edit when the user is accessible, by diffing against `message_mentions` rather than the old text.

`notifications` (KAN-79, KAN-154, KAN-158, KAN-168) has enum `notification_type` values `workspace_invitation`,
`mention`, `reply` and `thread_reply` (the migration rebuilds the enum because Drizzle applies all migrations in one
transaction); `invitation_id` is nullable and `mention`/`reply`/`thread_reply` rows use `conversation_id`,
`message_id`, `actor_id` (message author) with a CHECK `notifications_type_fields` enforcing exactly the fields of
each type, a composite FK `(conversation_id, message_id) → messages(conversation_id, id) ON DELETE CASCADE`, partial
unique indexes `notifications_mention_unique`, `notifications_reply_unique` and
`notifications_thread_reply_unique` on `(recipient_id, message_id)` per type for idempotency, and
`notifications_message_id_idx` for cleanup. `mention` and `reply` require `actor_id`; `thread_reply` allows
`actor_id = NULL` for an integration reply. `reply` creation and priority are described in
[Message replies and quotes (KAN-168)](#message-replies-and-quotes-kan-168); `thread_reply` creation and cleanup are
described in the thread subscriptions section above. Mention notifications are inserted in the same transaction as the
new message or the edited mention set, only for recipients other than the author; `edit` diffs the old and new
mention ids (against stored `message_mentions` rows, the source of truth; legacy rows missing for old tokens are
inserted on edit), deletes mention rows/notifications for gone users and inserts ones for added users; `remove`
deletes all message mentions and `mention`, `reply` and `thread_reply` notifications of the message always by `message_id` (even if the current text
and `parent_id`/`reply_to_message_id` are empty, e.g. after a physical deletion cleared the quote link); an edit that
adds `mention` for a recipient with an existing `reply`/`thread_reply` removes the lower-priority notification and
replaces it with `mention`, while removing a `mention` does not restore them. No duplicate notification is created.
After commit, recipients get `notification:changed` (`kind: created|removed`, `type:
mention|reply|thread_reply`, `notificationId`, `conversationId`, `messageId`, and `rootMessageId`: the reply's root or
`null` for a root message) via `RealtimeRooms.emitNotificationChanged()`; a `removed` event is skipped for a recipient
who no longer has access to the conversation (their notification is already hidden from `GET`).

`NotificationSchema` is a discriminated union by `type`: `workspace_invitation` carries `data.invitationId` and
`data.workspace`, `mention` carries `data.conversationId`, `data.messageId`, `data.rootMessageId` (nullable) and
`data.author { id, name }`, `reply` carries the same with a nullable `data.rootMessageId`, `thread_reply` carries the
same with non-null `data.rootMessageId`; `NotificationReadSchema` stays `{ id, readAt }`. `GET /api/notifications`
lists invitation notifications for the recipient and `mention`/`reply`/`thread_reply` notifications only while
`accessibilityFilter(recipientId)` still allows reading that conversation (losing access to a closed channel or
workspace hides it; the notification itself never grants access). `PATCH /api/notifications/:id/read` checks
ownership, returns the first read time and emits the type-specific `read` event only on the first read (a repeated
PATCH returns the original `readAt` without another event); `mention`, `reply` and `thread_reply` read events include
`rootMessageId` from the message; invitation
create/cancel/decline/accept/revoke events also carry `type: workspace_invitation` and the notification id. Accept and
decline always emit `removed` for the user's other tabs; cancel emits it to the verified account with the invitation's
email, including when the invitation was created before verification and has no notification row. `notificationId` is
`null` when the invitation had no notification row.

## Read marks and unread counters (KAN-150)

The read model is one high-water mark per member: `conversation_members.last_read_seq` (bigint, non-negative,
default 0). There are no per-message read receipts and no delivery/read checkmarks. The migration that adds the
column backfills every existing member with `conversations.last_seq`, so old history is not unread; a member added
later (group participant, closed-channel member, new project member in every open channel) is inserted with the
conversation's current `last_seq` in the same statement. The trigger `conversation_members_set_last_read_seq` also
fills a new row whose mark is the default 0, so the old API running during a rolling deploy cannot leave a member
with the whole history unread. A new conversation starts at 0. The counter for a user is
always computed from the database rows in one batched query per conversation list (no N+1) and returned in
`DirectMessage`, `SelfChat`, `Channel` and `Group` as `lastReadSeq`, `unreadCount`, `mentionCount` and
`firstUnreadSeq`.

Unread messages are live root messages (`parent_id IS NULL`, `deleted_at IS NULL`) of kind `user` or `integration`
with `seq > last_read_seq` that the user did not write (`messages.user_id IS DISTINCT FROM member.user_id`). System
messages are excluded entirely; integration messages have no author and are counted; own messages, thread replies
and soft-deleted messages are excluded. Edits keep `seq`, so they do not change the unread set; deleting an unread
message removes it from the count and advances `firstUnreadSeq` to the next unread root. `mentionCount` counts the
unread messages that have a `message_mentions` row for the user (self-mentions are on own messages and are therefore
not unread). `firstUnreadSeq` is the smallest unread `seq` under the same rules, or `null` when `unreadCount` is 0
(it is also the "has unread" flag). A Project Admin who only sees the card of a closed channel they have not joined
gets `lastReadSeq: "0"`, zero counters and `firstUnreadSeq: null`.

`PATCH /api/conversations/:id/read` with `{ lastReadSeq }` (a decimal bigint string validated by `SeqSchema`) marks
the conversation read up to that value and returns `ConversationReadState` (`conversationId`, `lastReadSeq`,
`unreadCount`, `mentionCount`, `firstUnreadSeq`). Access is checked like reading the conversation: a missing
conversation, an outsider and a non-member all get 404. The value is clamped to the conversation's current `lastSeq`
and the update is monotonic (`GREATEST`), so repeating the same or a smaller value is idempotent and returns the
current state without lowering the mark. Open channels follow project membership; if an open-channel member has no
`conversation_members` row yet (a member added by the old API after the migration; the startup backfill creates the
row with `last_seq`), reads treat them as having read everything up to the conversation's current `last_seq`, so old
history is not unread. `markRead` persists that implicit mark in a new row with the conversation's current `last_seq`
(not the requested value) and emits no event because the mark did not grow; later marks update the row normally.
`markRead` locks the member's row (`FOR UPDATE`) so concurrent requests of the same user are serialized and only the
request that actually moves the mark emits. Creating a missing open-channel row locks the user's workspace and
project membership rows shared, so a concurrent removal waits for the commit and then deletes the new row (or the
lock finds no row and the request answers 404). After commit the read state is computed again from the database, so a
message that arrived meanwhile is reflected; if that fresh read fails, the state read inside the transaction is used
as a fallback so the event is still sent. The state query itself includes `accessibilityFilter()`, so a user who lost
access before the fresh read answers 404 and gets no event. Only when the mark actually grew,
`RealtimeRooms.emitConversationReadUpdated()` sends `conversation:read_updated` with the same
`ConversationReadState` payload to the user's `user:<userId>` room on every instance, so all their tabs know to
refresh; other participants receive nothing. A repeated or smaller mark emits no event. The event is a signal to
refetch the conversation over HTTP, not a sole state replacement: delivery order across instances is not guaranteed,
and `lastReadSeq` does not distinguish two counter snapshots with the same mark. Direct-message, group and channel
list, card and open reads run in a read-only `REPEATABLE READ` snapshot, so `lastReadSeq` and the counters match the
returned `lastChangeSeq`. The contract lives in `@app/shared` (`ConversationReadStateSchema`,
`ServerToClientEvents['conversation:read_updated']`, regenerated in `docs/websocket.md`). Counters are read-only
derived data; marking read never changes `conversations.last_seq` or `change_seq`, and edits/deletes of messages
update the counters on the next read.

## Rate limiting

Public auth routes are rate-limited (KAN-124) in [`src/rate-limit/`](../src/rate-limit/) on `@nestjs/throttler` with our
Redis `ThrottlerStorage` (`RedisThrottlerStorage`, an atomic fixed window in one Lua script: `INCR`, `PEXPIRE` only
on the first hit or when the TTL is missing, returns count and PTTL; a later request never extends the window). Keys
are `ratelimit:<namespace>:<policy>:<ip|email>:<sha256(tracker)>`; the IP counter hashes the normalized IP and the
IP-and-email counter hashes the normalized IP + normalized email (trim → NFC → lower case, the same rule as
registration, `src/common/email.schema.ts`) joined with NUL — no address or email in Redis, keys or logs. One Redis
holds the counters for every API instance.

- Policies live in `rate-limit.policies.ts`: `login` IP 30/15 min + email 10/15 min; `register` IP 20/h + email 3/h;
  `verify-email` IP 20/10 min + email 10/10 min; `verify-email-resend` IP 10/h + email 3/h; `forgot-password`
  IP 10/h + email 3/h; `reset-password` IP 10/15 min; `invitation-register`
  (`POST /api/invitations/by-token/{token}/register`) IP 10/h. Mark a handler with `@RateLimit('policy')` and
  describe the 429 with `@ApiTooManyRequestsResponse({ standardSchema: ErrorResponseSchema, description: RATE_LIMITED })`.
- `RateLimitGuard` is a global `APP_GUARD` that acts only on `@RateLimit` routes. Every request increments the IP
  counter and, if the body has a valid email, the IP-and-email counter too (both even when one is blocked; a missing
  or invalid email counts only IP). The email counter is keyed by the IP + email pair, so the same email from another
  IP has its own quota; IPv6 addresses are normalized by `/64` subnet (IPv4-mapped IPv6 becomes IPv4), so different
  addresses in one `/64` share that counter. Over either limit it answers 429 `ErrorResponse` with `errorCode: rate_limited`
  before validation, the handler, hashing or mail; `Retry-After` (whole seconds, at least 1) and `X-RateLimit-Limit`,
  `X-RateLimit-Remaining`, `X-RateLimit-Reset` describe the blocking counter (the longest wait when both block).
  Successful responses carry the headers of the counter closest to its limit. A 429 sets no cookie. Existing
  60 s cooldowns stay in their services: `verify-email/resend` and `forgot-password` answer 204 without sending a new
  email within 60 s (no business 429 there); resending an invitation
  (`POST /api/workspaces/{id}/invitations/{invitationId}/resend`, not rate-limited by KAN-124) still answers a
  business 429 without `errorCode`.
- Redis failures and timeouts fail open (allow the request, no headers) and warn at most once per minute with the
  error name only — no key, IP or email. If either counter of a request fails (fail-open record, `totalHits` 0), the
  whole request passes without headers. The node-redis client has an `error` listener, `reconnectStrategy: false`,
  `disableOfflineQueue: true`, bounded connect/command timeouts; failed or timed-out clients are force-destroyed with
  `destroy()` (not `close()`, which waits for a hung command), `onApplicationShutdown` closes with a bounded wait and
  destroys on timeout; it is created lazily on the first increment, so building `AppModule`, `setupApp()` and the
  OpenAPI generator never connect to Redis.
- `RATE_LIMIT_ENABLED=false` turns the guard off completely (no Redis call, no headers). `TRUST_PROXY` is passed to
  Express `trust proxy` in `app.setup.ts`: `0` (default) ignores `X-Forwarded-For`, `1` trusts the nearest proxy
  (the dev Nginx, `deploy/dev/compose.yml`); never trust more hops than there are proxies. `enableCors` exposes the
  rate-limit headers (`RATE_LIMIT_EXPOSED_HEADERS`). The general e2e config sets `RATE_LIMIT_ENABLED=false`;
  `test/rate-limit.e2e-spec.ts` turns limiting on by overriding `RATE_LIMIT_SETTINGS` with a unique Redis namespace
  per run/test (never `FLUSHDB`).

## WebSocket event throttling (KAN-172)

`RealtimeGateway` throttles two client events with an in-memory token bucket per socket on each API instance
([ADR-0033](../../../docs/adr/0033-socket-rate-limit.md); the bucket is `src/realtime/socket-rate-limit.ts`, lazy
refill in whole milliseconds by monotonic `performance.now()`, no timers or Redis; system clock changes do not
affect the limits). The state is not shared between instances and is cleared on
`socket.disconnect` (a reconnect or another tab starts with a full bucket; separate sockets of one user count
separately). The limit is checked in per-socket Socket.IO middleware installed in `handleConnection` before Nest
binds the event handlers, so an over-limit event is refused before the global `AuthenticationGuard` reads the
session and user and before any conversation query. Allowed events still go through that guard and handler as
before; an invalid payload spends no tokens and goes to the handler, which answers `invalid_payload` or ignores it as
before. Both handlers check `socket.connected` and whether the gateway is shutting down after waiting for chat
readiness, so a socket that disconnected while its rooms were being joined returns `unavailable` (`message:send`) or
stops (`typing:set`) without creating buckets; the middleware also refuses events while the gateway is shutting
down and for a disconnected socket (Socket.IO still runs it for an EVENT packet after DISCONNECT), so a removed
bucket is not recreated. Events refused by the middleware are still counted in `websocket_events_total`
(`rejected`, or `error` for `unavailable`).

- **`message:send`:** per socket, shared by all conversations: capacity 10, then 1 token per 1000 ms. Checked before
  the global guard, `MessagesService.sendWithKind` and any database read; over the limit the gateway answers
  `{ ok: false, error: 'rate_limited', retryAfterMs }`
  without saving or broadcasting. `retryAfterMs` is a positive whole number of milliseconds until the next token.
  `SendMessageAck` gains `SendMessageError` (`MessageError` codes + `rate_limited`) and the optional `retryAfterMs`
  field (required by the schema only for `rate_limited`); `message:sync` keeps `MessageError`. Repeating the same
  `clientId` after `retryAfterMs` goes through the usual idempotency and returns the saved message or saves once.
- **`typing:set`:** per socket and conversation (main feed and threads share one bucket), capacity 2, then 1 token
  per 2000 ms. Checked before the global guard and `MessagesService.checkTypingAccess`; over the limit the event is
  dropped silently (no ack, no `typing:changed`, no database query). A socket keeps at most
  `MAX_TYPING_BUCKETS_PER_SOCKET` (100)
  conversation buckets: at the cap, buckets whose credit has fully refilled are evicted first; if all buckets are
  still active, events for a new conversation are dropped silently, while existing buckets keep their limits.
