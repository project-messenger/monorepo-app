import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/**
 * Type of the database injected with `@InjectDrizzle()`:
 *
 * ```ts
 * constructor(@InjectDrizzle() private readonly db: Database) {}
 * ```
 */
export type Database = NodePgDatabase;

/**
 * The `tx` of `db.transaction(async (tx) => …)`, for a helper that must run
 * inside a caller's transaction.
 */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];
