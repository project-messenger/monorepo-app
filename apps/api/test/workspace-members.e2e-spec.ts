import { randomUUID } from 'node:crypto';
import { SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { and, eq, inArray } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import type { Database } from './../src/database/database.js';
import { users } from './../src/users/users.table.js';
import type { WorkspaceRole } from './../src/workspaces/workspaces.schema.js';
import {
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';

// Contract KAN-74, implementation KAN-79. Every route needs a session (KAN-58),
// so the tests sign in as fresh users: needs PostgreSQL with migrations
// applied. Who may do what — docs/permissions.md.

/** Ids no workspace and no user have: for validation and "not found" tests. */
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const USER_ID = '6f1d2c3b-4a5e-4f60-8b7c-9d0e1f2a3b4c';
const BASE = `/api/workspaces/${WORKSPACE_ID}`;

interface TestUser {
  id: string;
  name: string;
  email: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

describe('Workspace members (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  // Every user and workspace a test creates, deleted in afterAll.
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  // A new team for every test (team()), so tests don't see each other's changes.
  let owner: TestUser;
  let admin: TestUser;
  let member: TestUser;
  // Not in the workspace.
  let stranger: TestUser;
  let workspaceId: string;

  /** A new user with a live session. */
  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `members-${randomUUID()}@example.test`,
        name,
        passwordHash: 'not-a-real-hash',
      })
      .returning({ id: users.id, name: users.name, email: users.email });
    userIds.push(user.id);
    const issued = await app.get(SessionService).create(user.id);
    // `name=value` for the Cookie header, from the Set-Cookie value.
    return { ...user, cookie: issued.cookie.split(';')[0] };
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());
  });

  // A workspace of a new Owner with an Admin and a Member, added straight in
  // the database (joining by invitation: test/invitations.e2e-spec.ts). The
  // Owner creates it through the API, so it is also the oldest membership.
  beforeEach(async () => {
    [owner, admin, member, stranger] = await Promise.all(
      ['Olga Owner', 'Anton Admin', 'Maria Member', 'Sergey Stranger'].map(
        createUser,
      ),
    );
    const response = await signedIn(owner)
      .post('/api/workspaces')
      .send({ name: 'Dev team' })
      .expect(201);
    workspaceId = response.body.id;
    workspaceIds.push(workspaceId);
    await addMember(admin, 'admin', 1);
    await addMember(member, 'member', 2);
  });

  afterAll(async () => {
    // Members go with their workspace, sessions with their user (CASCADE).
    if (workspaceIds.length > 0) {
      await db.delete(workspaces).where(inArray(workspaces.id, workspaceIds));
    }
    await db.delete(users).where(inArray(users.id, userIds));
    await app.close();
  });

  /** Requests with the session cookie of `user` (the Owner by default). */
  function signedIn(user: TestUser = owner) {
    return request.agent(app.getHttpServer()).set('Cookie', user.cookie);
  }

  /** Joined `minutes` after the Owner, so the list order is known. */
  async function addMember(
    user: TestUser,
    role: WorkspaceRole,
    minutes: number,
  ) {
    const [{ createdAt }] = await db
      .select({ createdAt: workspaceMembers.createdAt })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, owner.id),
        ),
      );
    await db.insert(workspaceMembers).values({
      workspaceId,
      userId: user.id,
      role,
      createdAt: new Date(createdAt.getTime() + minutes * 60_000),
    });
  }

  /** Roles in the database by user id, without the API. */
  async function roles(): Promise<Record<string, WorkspaceRole>> {
    const rows = await db
      .select({ userId: workspaceMembers.userId, role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.workspaceId, workspaceId));
    return Object.fromEntries(rows.map((row) => [row.userId, row.role]));
  }

  function membersPath() {
    return `/api/workspaces/${workspaceId}/members`;
  }

  function memberPath(user: { id: string }) {
    return `${membersPath()}/${user.id}`;
  }

  function userWith(role: WorkspaceRole): TestUser {
    return { owner, admin, member }[role];
  }

  it('answers 401 without a session', async () => {
    await request(app.getHttpServer()).get(membersPath()).expect(401);
  });

  describe('GET /api/workspaces/:id/members', () => {
    it('answers 400 when the id is not a UUID', async () => {
      await signedIn().get('/api/workspaces/dev-team/members').expect(400);
    });

    it.each(['owner', 'admin', 'member'] as const)(
      'shows every member with their role to the %s',
      async (role) => {
        const response = await signedIn(userWith(role))
          .get(membersPath())
          .expect(200);

        expect(response.body).toEqual(
          [
            [owner, 'owner'],
            [admin, 'admin'],
            [member, 'member'],
          ].map(([user, memberRole]) => ({
            userId: (user as TestUser).id,
            name: (user as TestUser).name,
            email: (user as TestUser).email,
            role: memberRole,
            joinedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
          })),
        );
      },
    );

    // One answer for "no such workspace" and "not a member" (docs/permissions.md).
    it('answers the same 404 to a stranger and for a missing workspace', async () => {
      const foreign = await signedIn(stranger).get(membersPath()).expect(404);
      const missing = await signedIn().get(`${BASE}/members`).expect(404);

      expect(foreign.body).toEqual(missing.body);
    });
  });

  describe('PATCH /api/workspaces/:id/members/:userId', () => {
    it('answers 400 for role owner', async () => {
      const response = await signedIn()
        .patch(memberPath(member))
        .send({ role: 'owner' })
        .expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'role', code: 'invalid_value' }],
      });
    });

    it('answers 400 when the user id is not a UUID', async () => {
      await signedIn()
        .patch(`${membersPath()}/ann`)
        .send({ role: 'admin' })
        .expect(400);
    });

    it('lets the Owner make a Member an Admin and back', async () => {
      const promoted = await signedIn()
        .patch(memberPath(member))
        .send({ role: 'admin' })
        .expect(200);

      expect(promoted.body).toMatchObject({
        userId: member.id,
        name: member.name,
        role: 'admin',
      });
      expect((await roles())[member.id]).toBe('admin');

      await signedIn()
        .patch(memberPath(member))
        .send({ role: 'member' })
        .expect(200);
      expect((await roles())[member.id]).toBe('member');
    });

    it.each([
      ['admin', 'member'],
      ['member', 'admin'],
    ] as const)('answers 403 to the %s', async (role, target) => {
      await signedIn(userWith(role))
        .patch(memberPath(userWith(target)))
        .send({ role: 'admin' })
        .expect(403);
      expect((await roles())[userWith(target).id]).toBe(target);
    });

    it('answers 403 when the target is the Owner', async () => {
      await signedIn()
        .patch(memberPath(owner))
        .send({ role: 'admin' })
        .expect(403);
      expect((await roles())[owner.id]).toBe('owner');
    });

    it('answers 404 when the target is not a member', async () => {
      await signedIn()
        .patch(memberPath(stranger))
        .send({ role: 'admin' })
        .expect(404);
    });

    it('answers 404 to a stranger', async () => {
      await signedIn(stranger)
        .patch(memberPath(member))
        .send({ role: 'admin' })
        .expect(404);
    });
  });

  describe('DELETE /api/workspaces/:id/members/:userId', () => {
    it('answers 400 when the user id is not a UUID', async () => {
      await signedIn().delete(`${membersPath()}/ann`).expect(400);
    });

    it.each([
      ['owner', 'admin'],
      ['owner', 'member'],
      ['admin', 'member'],
    ] as const)('lets the %s remove the %s', async (role, target) => {
      const removed = userWith(target);
      await signedIn(userWith(role)).delete(memberPath(removed)).expect(204);

      expect((await roles())[removed.id]).toBeUndefined();
      // The removed user lost access to the workspace.
      await signedIn(removed).get(membersPath()).expect(404);
    });

    // The Owner can't be removed, also not by themselves; to leave, a member
    // uses POST /leave, not DELETE.
    it.each([
      ['owner', 'owner'],
      ['admin', 'owner'],
      ['admin', 'admin'],
      ['member', 'owner'],
      ['member', 'admin'],
      ['member', 'member'],
    ] as const)(
      'answers 403 when the %s removes the %s',
      async (role, target) => {
        await signedIn(userWith(role))
          .delete(memberPath(userWith(target)))
          .expect(403);
        expect((await roles())[userWith(target).id]).toBe(target);
      },
    );

    it('answers 404 when the target is not a member', async () => {
      await signedIn().delete(memberPath(stranger)).expect(404);
      await signedIn().delete(`${membersPath()}/${USER_ID}`).expect(404);
    });

    it('answers 404 to a stranger', async () => {
      await signedIn(stranger).delete(memberPath(member)).expect(404);
      expect((await roles())[member.id]).toBe('member');
    });
  });

  describe('POST /api/workspaces/:id/leave', () => {
    it.each(['admin', 'member'] as const)('lets the %s leave', async (role) => {
      const user = userWith(role);
      await signedIn(user)
        .post(`/api/workspaces/${workspaceId}/leave`)
        .expect(204);

      expect((await roles())[user.id]).toBeUndefined();
      // Leaving again: not a member any more.
      await signedIn(user)
        .post(`/api/workspaces/${workspaceId}/leave`)
        .expect(404);
    });

    it('answers 409 owner_cannot_leave to the Owner', async () => {
      const response = await signedIn()
        .post(`/api/workspaces/${workspaceId}/leave`)
        .expect(409);

      expect(response.body).toMatchObject({ errorCode: 'owner_cannot_leave' });
      expect((await roles())[owner.id]).toBe('owner');
    });

    it('answers 404 to a stranger and for a missing workspace', async () => {
      await signedIn(stranger)
        .post(`/api/workspaces/${workspaceId}/leave`)
        .expect(404);
      await signedIn().post(`${BASE}/leave`).expect(404);
    });
  });

  describe('POST /api/workspaces/:id/transfer-ownership', () => {
    function transfer(from: TestUser, to: { id: string }) {
      return signedIn(from)
        .post(`/api/workspaces/${workspaceId}/transfer-ownership`)
        .send({ userId: to.id });
    }

    it('answers 400 when userId is missing', async () => {
      const response = await signedIn()
        .post(`/api/workspaces/${workspaceId}/transfer-ownership`)
        .send({})
        .expect(400);

      expect(response.body.errors[0]).toMatchObject({ path: 'userId' });
    });

    it('makes the member the Owner and the old Owner a Member', async () => {
      const response = await transfer(owner, admin).expect(200);

      expect(response.body).toEqual({
        id: workspaceId,
        name: 'Dev team',
        role: 'member',
      });
      expect(await roles()).toEqual({
        [owner.id]: 'member',
        [admin.id]: 'owner',
        [member.id]: 'member',
      });
      // The former Owner may now leave, the new one may not.
      await signedIn(owner)
        .post(`/api/workspaces/${workspaceId}/leave`)
        .expect(204);
      await signedIn(admin)
        .post(`/api/workspaces/${workspaceId}/leave`)
        .expect(409);
    });

    it('answers 400 validation_failed for the current user', async () => {
      const response = await transfer(owner, owner).expect(400);

      expect(response.body).toMatchObject({
        errorCode: 'validation_failed',
        errors: [{ path: 'userId', code: 'custom' }],
      });
    });

    // PostgreSQL finds the Owner's own row by an upper-case id; without
    // idSchema the self check missed it and the answer was 200 (PR #46 review).
    it('answers 400 for the current user’s id in upper case', async () => {
      await transfer(owner, { id: owner.id.toUpperCase() }).expect(400);
      expect((await roles())[owner.id]).toBe('owner');
    });

    it.each(['admin', 'member'] as const)(
      'answers 403 to the %s',
      async (role) => {
        // To the other one: to themselves it would be 400.
        const to = role === 'admin' ? member : admin;
        await transfer(userWith(role), to).expect(403);
        expect((await roles())[owner.id]).toBe('owner');
      },
    );

    it('answers 404 when userId is not a member', async () => {
      await transfer(owner, stranger).expect(404);
      expect((await roles())[owner.id]).toBe('owner');
    });

    it('answers 404 to a stranger', async () => {
      await transfer(stranger, member).expect(404);
    });

    // Both requests check "am I the Owner" and write. The workspace row lock
    // (src/workspaces/workspace-locks.ts) makes the second wait for the first;
    // then the caller is a Member already, so it gets 403, and there is still
    // exactly one Owner.
    it('lets only one of two transfers at once through', async () => {
      const statuses = await Promise.all([
        transfer(owner, admin).then((response) => response.status),
        transfer(owner, member).then((response) => response.status),
      ]);

      expect(statuses.sort((a, b) => a - b)).toEqual([200, 403]);
      const owners = await db
        .select({ userId: workspaceMembers.userId })
        .from(workspaceMembers)
        .where(
          and(
            eq(workspaceMembers.workspaceId, workspaceId),
            eq(workspaceMembers.role, 'owner'),
          ),
        );
      expect(owners).toHaveLength(1);
    });
  });

  // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
  it.each([
    ['patch', `${BASE}/members/${USER_ID}`],
    ['delete', `${BASE}/members/${USER_ID}`],
    ['post', `${BASE}/leave`],
    ['post', `${BASE}/transfer-ownership`],
  ] as const)('%s %s rejects a foreign origin', async (method, path) => {
    await signedIn(stranger)
      [method](path)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
  });

  it('describes the endpoints in OpenAPI with named schemas', async () => {
    const { body: doc } = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);

    const json = (response: { content: Record<string, unknown> }) =>
      response.content['application/json'];
    const ref = (name: string) => ({
      schema: { $ref: `#/components/schemas/${name}` },
    });

    const members = doc.paths['/api/workspaces/{id}/members'];
    expect(json(members.get.responses['200'])).toEqual({
      schema: {
        type: 'array',
        items: { $ref: '#/components/schemas/WorkspaceMember' },
      },
    });

    const member = doc.paths['/api/workspaces/{id}/members/{userId}'];
    expect(json(member.patch.requestBody)).toEqual(
      ref('UpdateMemberRoleRequest'),
    );
    expect(json(member.patch.responses['200'])).toEqual(ref('WorkspaceMember'));
    expect(member.delete.responses['204']).toBeDefined();

    const leave = doc.paths['/api/workspaces/{id}/leave'].post;
    expect(leave.responses['204']).toBeDefined();
    expect(leave.responses['409']).toBeDefined();

    const transfer = doc.paths['/api/workspaces/{id}/transfer-ownership'].post;
    expect(json(transfer.requestBody)).toEqual(ref('TransferOwnershipRequest'));
    expect(json(transfer.responses['200'])).toEqual(ref('Workspace'));

    for (const operation of [
      members.get,
      member.patch,
      member.delete,
      leave,
      transfer,
    ]) {
      expect(json(operation.responses['401'])).toEqual(ref('ErrorResponse'));
      expect(operation.responses['404']).toBeDefined();
    }
    expect(doc.components.schemas.AssignableWorkspaceRole.enum).toEqual([
      'admin',
      'member',
    ]);
  });
});
