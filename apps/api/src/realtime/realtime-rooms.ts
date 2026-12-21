import type { Message, NotificationChanged } from '@app/shared';
import { Injectable, Module } from '@nestjs/common';
import { chatRoom, userRoom } from './rooms.js';
import type { AppServer } from './socket.types.js';

/**
 * Moves the sockets of a user into rooms and out of them, on every backend
 * instance: services call it after a commit that changes who may see a
 * conversation (ADR-0019). A separate provider, so a service needs neither
 * the gateway nor socket.io: RealtimeGateway gives it the server when the
 * server starts.
 *
 * The Redis adapter only publishes `socketsJoin()` and `socketsLeave()`,
 * even for this instance's sockets, which move when the message comes back.
 * So the sockets here are moved directly first: while Redis is down, a
 * removal still takes them out of the rooms (the same as for
 * `disconnectSockets()` in the gateway). Moving a socket twice does nothing.
 */
@Injectable()
export class RealtimeRooms {
  private server?: AppServer;

  /** Called by RealtimeGateway in `afterInit`. */
  attach(server: AppServer): void {
    this.server = server;
  }

  /** Every connection of these users joins the rooms. */
  join(userIds: readonly string[], rooms: readonly string[]): void {
    // No server: the app runs without WebSocket (the OpenAPI generator, unit
    // tests). No rooms: nothing to send.
    if (!this.server || userIds.length === 0 || rooms.length === 0) return;
    const from = userIds.map(userRoom);
    this.server.local.in(from).socketsJoin([...rooms]);
    this.server.in(from).socketsJoin([...rooms]);
  }

  /** Every connection of the user leaves the rooms. */
  leave(userId: string, rooms: readonly string[]): void {
    if (!this.server || rooms.length === 0) return;
    const from = userRoom(userId);
    this.server.local.in(from).socketsLeave([...rooms]);
    this.server.in(from).socketsLeave([...rooms]);
  }

  /** Sends a notification change to all the recipient's connections. */
  emitNotificationChanged(userId: string, change: NotificationChanged): void {
    this.server?.to(userRoom(userId)).emit('notification:changed', change);
  }

  /**
   * Sends `message:new` to every socket in the conversation's room, here and
   * on other instances. System messages have no sending socket to exclude, so
   * services broadcast them with this after the commit (KAN-106).
   */
  emitNewMessage(conversationId: string, message: Message): void {
    if (!this.server) return;
    this.server.to(chatRoom(conversationId)).emit('message:new', message);
  }
}

/** No imports, so a domain module can import it without a cycle. */
@Module({
  providers: [RealtimeRooms],
  exports: [RealtimeRooms],
})
export class RealtimeRoomsModule {}
