import { fakeDatabase } from '../../test/fake-database.js';
import {
  GithubAccountLinkError,
  GithubAccountsService,
} from './github-accounts.service.js';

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

  it('refuses when the matched user already has another GitHub account', async () => {
    const { db } = fakeDatabase([[], [{ id: 'user-a' }], [], [], []]);
    const service = new GithubAccountsService(db);

    await expect(service.findOrCreateLinked(identity)).rejects.toBeInstanceOf(
      GithubAccountLinkError,
    );
  });
});
