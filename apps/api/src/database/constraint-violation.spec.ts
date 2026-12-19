import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import {
  isForeignKeyViolation,
  isUniqueViolation,
} from './constraint-violation.js';

// The same shape `pg` throws: the error code and constraint come from the server.
function pgError(code: string, constraint?: string): DatabaseError {
  const error = new DatabaseError('duplicate key value', 0, 'error');
  error.code = code;
  error.constraint = constraint;
  return error;
}

function queryError(cause?: Error): DrizzleQueryError {
  return new DrizzleQueryError('insert into "users" ...', [], cause);
}

describe('isUniqueViolation', () => {
  it('detects a unique violation with any constraint', () => {
    expect(
      isUniqueViolation(queryError(pgError('23505', 'users_email_unique'))),
    ).toBe(true);
  });

  it('matches the given constraint name', () => {
    const err = queryError(pgError('23505', 'users_email_unique'));

    expect(isUniqueViolation(err, 'users_email_unique')).toBe(true);
    expect(isUniqueViolation(err, 'messages_user_client_unique')).toBe(false);
  });

  it('ignores other database errors', () => {
    // 23503 — foreign_key_violation
    expect(
      isUniqueViolation(queryError(pgError('23503', 'users_email_unique'))),
    ).toBe(false);
  });

  it('ignores errors that did not come from a query', () => {
    expect(isUniqueViolation(pgError('23505'))).toBe(false);
    expect(isUniqueViolation(new Error('23505'))).toBe(false);
    expect(isUniqueViolation(queryError())).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
  });
});

describe('isForeignKeyViolation', () => {
  it('detects a foreign key violation with any constraint', () => {
    expect(
      isForeignKeyViolation(
        queryError(pgError('23503', 'messages_saved_from_fk')),
      ),
    ).toBe(true);
  });

  it('matches the given constraint name', () => {
    const err = queryError(pgError('23503', 'messages_saved_from_fk'));

    expect(isForeignKeyViolation(err, 'messages_saved_from_fk')).toBe(true);
    expect(isForeignKeyViolation(err, 'conversations_workspace_id_fk')).toBe(
      false,
    );
  });

  it('ignores other database errors', () => {
    // 23505 — unique_violation
    expect(
      isForeignKeyViolation(
        queryError(pgError('23505', 'messages_saved_from_fk')),
      ),
    ).toBe(false);
  });

  it('ignores errors that did not come from a query', () => {
    expect(isForeignKeyViolation(pgError('23503'))).toBe(false);
    expect(isForeignKeyViolation(new Error('23503'))).toBe(false);
    expect(isForeignKeyViolation(queryError())).toBe(false);
    expect(isForeignKeyViolation(undefined)).toBe(false);
  });
});
