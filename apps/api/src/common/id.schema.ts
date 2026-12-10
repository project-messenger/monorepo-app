import { z } from 'zod';

/**
 * A UUID the client sends (path parameter or body field), in lower case.
 *
 * `z.uuid()` accepts upper case, and PostgreSQL compares `uuid` values ignoring
 * it, but JavaScript's `===` does not: `6F1D…` from a request and `6f1d…` from
 * the session are one user to the database and two to a service. Lower case is
 * what PostgreSQL returns, so after this schema every id compares as expected.
 * Response schemas keep plain `z.uuid()`: ids from the database are lower case
 * already.
 */
export const idSchema = z.uuid().toLowerCase();
