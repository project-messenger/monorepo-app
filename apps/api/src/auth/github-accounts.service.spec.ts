import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { fakeDatabase } from '../../test/fake-database.js';
import { GithubAccountsService } from './github-accounts.service.js';

const tokenColumns = {
  accessTokenEncrypted: 'v1.access',
  refreshTokenEncrypted: 'v1.refresh',
  accessTokenExpiresAt: new Date('2027-01-01T00:00:00.000Z'),
  refreshTokenExpiresAt: new Date('2027-06-01T00:00:00.000Z'),
  tokenUpdatedAt: new Date('2026-12-22T00:00:00.000Z'),
};

const identity = {
  githubId: '123456789',
  login: 'ann',
  name: 'Ann',
  email: 'ann@example.com',
};

function uniqueViolation(constraint: string) {
  const cause = new DatabaseError('duplicate key value', 0, 'error');
  cause.code = '23505';
  cause.constraint = constraint;
  return new DrizzleQueryError('insert ...', [], cause);
}

function rejectingInsert(error: Error) {
  const chain: object = new Proxy(
    {},
    {
      get(_target, method) {
        if (method === 'then') {
          return (
            _resolve: (value: unknown) => void,
            reject: (reason: unknown) => void,
          ) => reject(error);
        }
        return () => chain;
      },
    },
  );
  return chain;
}

describe('GithubAccountsService', () => {
  it('signs in an already linked GitHub account by github_id', async () => {
    const { db, queries, transactions } = fakeDatabase([[{ id: 'user-1' }]]);
    const service = new GithubAccountsService(db);

    await expect(service.findOrCreateLinked(identity)).resolves.toEqual({
      id: 'user-1',
    });

    expect(queries.map((query) => query.kind)).toEqual(['select']);
    expect(transactions).toEqual([]);
  });

  it('creates a verified user without a password and links the account', async () => {
    const { db, queries, transactions } = fakeDatabase([
      [],
      [{ id: 'user-1' }],
      [],
      [{ userId: 'user-1' }],
    ]);
    const service = new GithubAccountsService(db);

    await expect(service.findOrCreateLinked(identity)).resolves.toEqual({
      id: 'user-1',
    });

    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'insert',
      'delete',
      'insert',
    ]);
    expect(queries[1].args.values).toMatchObject({
      email: 'ann@example.com',
      name: 'Ann',
      passwordHash: null,
    });
    expect(transactions).toEqual([{}]);
  });

  it('reuses an existing account by email and links the GitHub account', async () => {
    const { db, queries } = fakeDatabase([
      [],
      [{ id: 'existing-user' }],
      [],
      [{ userId: 'existing-user' }],
    ]);
    const service = new GithubAccountsService(db);

    await expect(service.findOrCreateLinked(identity)).resolves.toEqual({
      id: 'existing-user',
    });

    expect(queries[3].args.values).toMatchObject({
      userId: 'existing-user',
      githubId: '123456789',
      login: 'ann',
    });
  });

  it('signs in the winning user when the same GitHub account linked concurrently', async () => {
    const { db, queries } = fakeDatabase([
      [],
      [{ id: 'user-a' }],
      [],
      [],
      [{ id: 'user-a' }],
    ]);
    const service = new GithubAccountsService(db);

    await expect(service.findOrCreateLinked(identity)).resolves.toEqual({
      id: 'user-a',
    });
    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'insert',
      'delete',
      'insert',
      'select',
    ]);
  });

  it('rolls back the losing user changes and signs in the concurrent winner', async () => {
    const { db, queries } = fakeDatabase([
      [],
      [{ id: 'user-b' }],
      [],
      [],
      [{ id: 'user-a' }],
      [{ id: 'user-a' }],
    ]);
    const service = new GithubAccountsService(db);

    await expect(service.findOrCreateLinked(identity)).resolves.toEqual({
      id: 'user-a',
    });
    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'insert',
      'delete',
      'insert',
      'select',
      'select',
    ]);
  });

  it('updates the encrypted tokens when a linked user signs in again', async () => {
    const { db, queries } = fakeDatabase([
      [{ id: 'user-1' }],
      [{ userId: 'user-1' }],
    ]);
    const service = new GithubAccountsService(db);

    await expect(
      service.findOrCreateLinked(identity, tokenColumns),
    ).resolves.toEqual({ id: 'user-1' });

    expect(queries.map((query) => query.kind)).toEqual(['select', 'update']);
    expect(queries[1].args.set).toMatchObject({
      login: 'ann',
      ...tokenColumns,
    });
  });

  it('relinks the account when the stored row changed between the read and the update', async () => {
    const { db, queries } = fakeDatabase([
      [{ id: 'user-1' }],
      [],
      [{ id: 'user-1' }],
      [],
      [{ userId: 'user-1' }],
    ]);
    const service = new GithubAccountsService(db);

    await expect(
      service.findOrCreateLinked(identity, tokenColumns),
    ).resolves.toEqual({ id: 'user-1' });

    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'update',
      'insert',
      'delete',
      'insert',
    ]);
  });

  it('stores encrypted tokens when linking a new GitHub account', async () => {
    const { db, queries } = fakeDatabase([
      [],
      [{ id: 'user-1' }],
      [],
      [{ userId: 'user-1' }],
    ]);
    const service = new GithubAccountsService(db);

    await service.findOrCreateLinked(identity, tokenColumns);

    expect(queries[3].args.values).toMatchObject({
      userId: 'user-1',
      githubId: '123456789',
      ...tokenColumns,
    });
  });

  it('links a GitHub account to an existing user and updates its tokens', async () => {
    const { db, queries } = fakeDatabase([
      [{ githubId: '123456789' }],
      [{ userId: 'user-1' }],
    ]);
    const service = new GithubAccountsService(db);

    await service.linkToUser(
      'user-1',
      { githubId: '123456789', login: 'ann-renamed' },
      tokenColumns,
    );

    expect(queries.map((query) => query.kind)).toEqual(['select', 'update']);
    expect(queries[1].args.set).toMatchObject({
      login: 'ann-renamed',
      ...tokenColumns,
    });
  });

  it('updates tokens when the same pair appeared between the two reads', async () => {
    const { db, queries } = fakeDatabase([
      [],
      [{ userId: 'user-1' }],
      [{ userId: 'user-1' }],
    ]);
    const service = new GithubAccountsService(db);

    await service.linkToUser('user-1', identity, tokenColumns);

    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'select',
      'update',
    ]);
  });

  it('fails when the user link changes before its tokens are updated', async () => {
    const { db } = fakeDatabase([[{ githubId: '123456789' }], []]);
    const service = new GithubAccountsService(db);

    await expect(
      service.linkToUser('user-1', identity, tokenColumns),
    ).rejects.toMatchObject({
      name: 'GithubAccountLinkError',
      reason: 'link_failed',
    });
  });

  it('treats a unique violation from the same pair as already linked', async () => {
    const fake = fakeDatabase([
      [],
      [],
      [{ userId: 'user-1', githubId: '123456789' }],
      [{ userId: 'user-1' }],
    ]);
    Object.assign(fake.db, {
      insert: () =>
        rejectingInsert(uniqueViolation('user_github_accounts_user_id_unique')),
    });
    const service = new GithubAccountsService(fake.db);

    await service.linkToUser('user-1', identity, tokenColumns);

    expect(fake.queries.map((query) => query.kind)).toEqual([
      'select',
      'select',
      'select',
      'update',
    ]);
    expect(fake.queries[3].args.set).toMatchObject({
      login: 'ann',
      ...tokenColumns,
    });
  });

  it('reports the conflict reason when a unique violation comes from a real conflict', async () => {
    const another = fakeDatabase([
      [],
      [],
      [{ userId: 'user-1', githubId: '999' }],
    ]);
    Object.assign(another.db, {
      insert: () =>
        rejectingInsert(uniqueViolation('user_github_accounts_user_id_unique')),
    });
    await expect(
      new GithubAccountsService(another.db).linkToUser(
        'user-1',
        identity,
        tokenColumns,
      ),
    ).rejects.toMatchObject({
      name: 'GithubAccountLinkError',
      reason: 'another_account_linked',
    });

    const elsewhere = fakeDatabase([
      [],
      [],
      [{ userId: 'other-user', githubId: '123456789' }],
    ]);
    Object.assign(elsewhere.db, {
      insert: () =>
        rejectingInsert(
          uniqueViolation('user_github_accounts_github_id_unique'),
        ),
    });
    await expect(
      new GithubAccountsService(elsewhere.db).linkToUser(
        'user-1',
        identity,
        tokenColumns,
      ),
    ).rejects.toMatchObject({
      name: 'GithubAccountLinkError',
      reason: 'account_linked_elsewhere',
    });
  });

  it('refuses to replace a user account with another GitHub account', async () => {
    const { db, queries } = fakeDatabase([[{ githubId: '999' }]]);
    const service = new GithubAccountsService(db);

    await expect(
      service.linkToUser('user-1', identity, tokenColumns),
    ).rejects.toMatchObject({
      name: 'GithubAccountLinkError',
      reason: 'another_account_linked',
    });
    expect(queries.map((query) => query.kind)).toEqual(['select']);
  });

  it('refuses a GitHub account linked to another user', async () => {
    const { db, queries } = fakeDatabase([[], [{ userId: 'other-user' }]]);
    const service = new GithubAccountsService(db);

    await expect(
      service.linkToUser('user-1', identity, tokenColumns),
    ).rejects.toMatchObject({
      name: 'GithubAccountLinkError',
      reason: 'account_linked_elsewhere',
    });
    expect(queries.map((query) => query.kind)).toEqual(['select', 'select']);
  });

  it('removes only the current user GitHub link with its tokens', async () => {
    const { db, queries } = fakeDatabase([[]]);
    const service = new GithubAccountsService(db);

    await service.unlinkFromUser('user-1');

    expect(queries.map((query) => query.kind)).toEqual(['delete']);
  });

  it('inserts a link with encrypted tokens for a user without a GitHub account', async () => {
    const { db, queries } = fakeDatabase([[], [], []]);
    const service = new GithubAccountsService(db);

    await service.linkToUser('user-1', identity, tokenColumns);

    expect(queries.map((query) => query.kind)).toEqual([
      'select',
      'select',
      'insert',
    ]);
    expect(queries[2].args.values).toMatchObject({
      userId: 'user-1',
      githubId: '123456789',
      login: 'ann',
      ...tokenColumns,
    });
  });

  it('refuses when the matched user already has another GitHub account', async () => {
    const { db } = fakeDatabase([[], [{ id: 'user-a' }], [], [], []]);
    const service = new GithubAccountsService(db);

    await expect(service.findOrCreateLinked(identity)).rejects.toMatchObject({
      name: 'GithubAccountLinkError',
      reason: 'another_account_linked',
    });
  });
});
