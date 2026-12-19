import { DrizzleQueryError } from 'drizzle-orm';

/** PostgreSQL error code `unique_violation`. */
const UNIQUE_VIOLATION = '23505';
/** PostgreSQL error code `foreign_key_violation`. */
const FOREIGN_KEY_VIOLATION = '23503';

/**
 * True when a query failed with the given PostgreSQL error code and, when the
 * constraint name is passed, that exact constraint. Drizzle wraps driver
 * errors in `DrizzleQueryError`; the `pg` error with `code` and `constraint` is
 * in its `cause` (ADR-0012).
 */
function isConstraintViolation(
  err: unknown,
  code: string,
  constraint?: string,
): boolean {
  if (!(err instanceof DrizzleQueryError)) return false;
  const cause: unknown = err.cause;
  if (typeof cause !== 'object' || cause === null) return false;
  if (!('code' in cause) || cause.code !== code) return false;
  if (constraint === undefined) return true;
  return 'constraint' in cause && cause.constraint === constraint;
}

/**
 * True when a query failed because it broke a UNIQUE constraint, e.g. a second
 * user with the same email. Pass the constraint name to tell one unique
 * constraint from another, so an unexpected duplicate is not swallowed by
 * mistake.
 *
 * ```ts
 * try {
 *   await this.db.insert(users).values(user);
 * } catch (err) {
 *   if (isUniqueViolation(err, 'users_email_unique')) throw new ConflictException(...);
 *   throw err;
 * }
 * ```
 */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  return isConstraintViolation(err, UNIQUE_VIOLATION, constraint);
}

/**
 * True when a query failed because a FOREIGN KEY constraint is missing its
 * target, e.g. a row was deleted between a check and the INSERT. Pass the
 * constraint name to handle only the race that is expected.
 */
export function isForeignKeyViolation(
  err: unknown,
  constraint?: string,
): boolean {
  return isConstraintViolation(err, FOREIGN_KEY_VIOLATION, constraint);
}
