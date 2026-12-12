import { DrizzleQueryError } from 'drizzle-orm';
import { describeDatabaseError } from './database-error.js';

describe('describeDatabaseError', () => {
  it('keeps the driver’s message and leaves out the query and its parameters', () => {
    const err = new DrizzleQueryError(
      'insert into "messages" ("text") values ($1)',
      ['a private message'],
      new Error('canceling statement due to statement timeout'),
    );

    const text = describeDatabaseError(err);

    expect(text).toBe(
      'Query failed: canceling statement due to statement timeout',
    );
    expect(text).not.toContain('private');
    expect(text).not.toContain('insert');
  });

  it('says so when the query error has no cause', () => {
    const err = new DrizzleQueryError('select 1', ['secret']);

    expect(describeDatabaseError(err)).toBe('Query failed: unknown cause');
  });

  it('gives the message of any other error', () => {
    expect(describeDatabaseError(new Error('connect ECONNREFUSED'))).toBe(
      'connect ECONNREFUSED',
    );
    expect(describeDatabaseError('down')).toBe('down');
  });
});
