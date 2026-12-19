import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import {
  DEADLOCK_RETRIES,
  isDeadlock,
  withDeadlockRetry,
} from './deadlock-retry.js';

function pgError(code: string): DatabaseError {
  const error = new DatabaseError('symbol', 0, 'error');
  error.code = code;
  return error;
}

function queryError(cause?: Error): DrizzleQueryError {
  return new DrizzleQueryError('delete from "workspaces" ...', [], cause);
}

describe('isDeadlock', () => {
  it('detects PostgreSQL deadlock errors', () => {
    expect(isDeadlock(queryError(pgError('40P01')))).toBe(true);
  });

  it('ignores other errors', () => {
    expect(isDeadlock(queryError(pgError('23505')))).toBe(false);
    expect(isDeadlock(queryError())).toBe(false);
    expect(isDeadlock(new Error('deadlock detected'))).toBe(false);
    expect(isDeadlock(undefined)).toBe(false);
  });
});

describe('withDeadlockRetry', () => {
  it('runs the transaction again after a deadlock and returns its result', async () => {
    let attempts = 0;
    const result = await withDeadlockRetry(async () => {
      attempts += 1;
      if (attempts < DEADLOCK_RETRIES) {
        throw queryError(pgError('40P01'));
      }
      return 'saved';
    });

    expect(result).toBe('saved');
    expect(attempts).toBe(DEADLOCK_RETRIES);
  });

  it('throws the deadlock after the attempts are exhausted', async () => {
    const deadlock = queryError(pgError('40P01'));
    let attempts = 0;

    await expect(
      withDeadlockRetry(async () => {
        attempts += 1;
        throw deadlock;
      }),
    ).rejects.toBe(deadlock);
    expect(attempts).toBe(DEADLOCK_RETRIES);
  });

  it('does not retry any other error', async () => {
    const error = queryError(pgError('23505'));
    let attempts = 0;

    await expect(
      withDeadlockRetry(async () => {
        attempts += 1;
        throw error;
      }),
    ).rejects.toBe(error);
    expect(attempts).toBe(1);
  });
});
