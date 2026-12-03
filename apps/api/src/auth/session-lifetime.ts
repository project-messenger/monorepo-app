import type { SessionRecord } from '@nestjs/authentication';

const DAY_MS = 24 * 60 * 60 * 1000;

// ADR-0013: one lifetime for everyone, no "remember me". The package defaults
// are shorter ('7d' and '1d'). Milliseconds, so the WebSocket gateway can
// compute when a session runs out from the same numbers.
export const SESSION_ABSOLUTE_TTL_MS = 30 * DAY_MS;
export const SESSION_IDLE_TTL_MS = 7 * DAY_MS;

/**
 * When the session stops being valid unless a request extends it: the
 * earlier of its absolute expiry and the end of its idle timeout. The same
 * rule as `SessionService` in the package (its `isLive` is private).
 */
export function sessionDeadline(
  session: Pick<SessionRecord, 'expiresAt' | 'lastActiveAt'>,
): Date {
  const idleEnd = session.lastActiveAt.getTime() + SESSION_IDLE_TTL_MS;
  return new Date(Math.min(session.expiresAt.getTime(), idleEnd));
}
