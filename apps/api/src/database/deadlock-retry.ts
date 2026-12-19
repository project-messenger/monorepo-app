import { DrizzleQueryError } from 'drizzle-orm';

/** PostgreSQL error code `deadlock_detected`. */
const DEADLOCK_DETECTED = '40P01';
/** Attempts for a transaction aborted by PostgreSQL as a deadlock victim. */
export const DEADLOCK_RETRIES = 3;

/**
 * True when PostgreSQL aborted the statement because it found a deadlock.
 * Drizzle wraps the driver error, as for constraint violations (ADR-0012).
 */
export function isDeadlock(err: unknown): boolean {
  if (!(err instanceof DrizzleQueryError)) return false;
  const cause: unknown = err.cause;
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    cause.code === DEADLOCK_DETECTED
  );
}

/**
 * Runs a transaction again when PostgreSQL chose it as a deadlock victim.
 * A deadlock rolls the whole transaction back, so `run` must have no effects
 * outside the database. Saved-from cascades can lock a source message and the
 * conversation of a copy in another workspace in either order; retrying the
 * aborted transaction keeps both operations successful without a global lock
 * order across workspaces.
 */
export async function withDeadlockRetry<T>(
  run: () => Promise<T>,
  attempts = DEADLOCK_RETRIES,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run();
    } catch (err) {
      if (!isDeadlock(err) || attempt >= attempts) throw err;
    }
  }
}
