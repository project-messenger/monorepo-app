import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';

/** One session, or every session of a user, was deleted. */
export type SessionEnded = { sessionId: string } | { userId: string };

/**
 * Tells the rest of the app that sessions were deleted, so the WebSocket
 * gateway can close the sockets opened with them (ADR-0013, "WebSocket после
 * выхода"). DrizzleSessionStore publishes here after the DELETE, so a
 * subscriber never runs before the session is gone.
 *
 * Why not the package's `sign-out` event: a sign-in that replaces the
 * browser's previous session deletes it without any event, and that socket
 * must be closed too. Every deletion goes through the store.
 */
@Injectable()
export class SessionEndings {
  private readonly subject = new Subject<SessionEnded>();
  readonly ended$ = this.subject.asObservable();

  publish(ended: SessionEnded): void {
    this.subject.next(ended);
  }
}
