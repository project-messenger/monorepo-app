import { DrizzleQueryError } from 'drizzle-orm';

/**
 * A failed query, safe for a log. Drizzle's own message has the query's
 * parameters (`Failed query: … params: …`): a message text, an email. So
 * only the driver's message is kept, e.g. `connect ECONNREFUSED` or
 * `canceling statement due to statement timeout`; `pg` keeps the row's
 * values in `detail`, which is left out.
 */
export function describeDatabaseError(err: unknown): string {
  if (err instanceof DrizzleQueryError) {
    const cause: unknown = err.cause;
    return `Query failed: ${cause instanceof Error ? cause.message : 'unknown cause'}`;
  }
  return err instanceof Error ? err.message : String(err);
}
