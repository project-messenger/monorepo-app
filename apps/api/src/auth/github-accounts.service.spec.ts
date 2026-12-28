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
    const { db, queries } = fakeDatabase([[{ id: 'user-1' }], []]);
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
    const { db, queries } = fakeDatabase([[{ githubId: '123456789' }], []]);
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
