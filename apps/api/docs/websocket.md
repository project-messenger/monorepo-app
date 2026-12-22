# WebSocket and project rooms (`src/realtime/`)

[← Backend rules](../AGENTS.md)

socket.io in `src/realtime/` ([ADR-0018](../../../docs/adr/0018-websocket-gateway.md), rules of realtime —
[ADR-0011](../../../docs/adr/0011-realtime-messaging.md)).

- One gateway, `RealtimeGateway`: its handshake middleware lets in only a signed-in user, so `socket.data`
  (`SocketData`) always has `userId` and `sessionId`. Join rooms in `connection`, never in middleware. Room names come
  from `src/realtime/rooms.ts`.
- Event names and payload schemas live in `@app/shared` (`ClientToServerEvents`, `ServerToClientEvents`); check every
  payload the client sends with its schema, as an HTTP body.
- The Redis adapter is connected in `main.ts` (`connectWebSockets()`); e2e tests that need several instances call it
  too (`test/realtime.e2e-spec.ts`, client — `test/socket-client.ts`).
- Delete sessions only through `DrizzleSessionStore`: it tells the gateway (`SessionEndings`), which closes the
  sockets of the session.
- A handler of a client event checks the payload with its `@app/shared` schema, checks access in the database (never
  by the socket's rooms) and returns the ack. Events of one kind (e.g. `message:send`) from one socket are handled
  one at a time (`IO_ADAPTER_OPTIONS` in `redis-io.adapter.ts`); events of different kinds may run in parallel.
- To move sockets in or out of a room after a commit, use `RealtimeRooms` (`src/realtime/realtime-rooms.ts`): it
  moves this instance's sockets directly and the other instances' through the Redis adapter. The adapter publishes
  `socketsJoin`/`socketsLeave` without confirmation and delivery order across publishers is not guaranteed, so a
  clean reconciliation schedules no delayed pass: a late remote leave can leave a DM socket out until reconnect or
  reopening, a late remote join from before a removal can leave an excluded socket in the room until reconnect, and
  a failed re-check after joining fails closed. Never rely on a single room command for a self chat's
  `message:new` (the sender's `user:<id>` room is added to `message:send` broadcasts only for `kind = 'self'` for
  that reason; other kinds use only their conversation room).
- Project rooms `project:<projectId>` (`ProjectRoomsService`, `src/realtime/project-rooms.ts`, KAN-121) carry board
  and task events. A socket joins all its user's project rooms on connection with the same read-join-recheck
  reconciliation as conversations. This join runs independently of chat readiness and the session check, so a slow
  project read does not delay message handlers or session expiry. A failed project read keeps the chat socket
  connected: it leaves the project rooms already joined and retries the join-recheck after a pause (fail closed
  meanwhile; a failed conversation read still closes the socket). `ProjectsService.create()` joins the initial
  members, `ProjectMembersService.add()` joins an added member, and removal/leaving from a project or workspace
  leaves those rooms using the same check-before-and-after join and compensating leave as channel rooms
  (ADR-0020); deleting a project or workspace clears the affected project rooms on every instance. Task and column
  mutations emit after commit through `RealtimeRooms` (Redis adapter, all instances): `task:created`,
  `task:updated`, `task:archived`, `task:restored`, `task:deleted`, `task:moved`, `board:columns_updated`. Payloads
  and registry are in `@app/shared`.
