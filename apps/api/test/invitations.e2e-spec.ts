import { randomUUID } from 'node:crypto';
import { PasswordHasher, SessionService } from '@nestjs/authentication';
import { getDrizzleToken } from '@nestjs/drizzle';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { and, eq, inArray, sql } from 'drizzle-orm';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { inspect } from 'node:util';
import { AppModule } from './../src/app.module.js';
import { setupApp } from './../src/app.setup.js';
import type { Database } from './../src/database/database.js';
import { MailService, type Email } from './../src/mail/mail.service.js';
import { users } from './../src/users/users.table.js';
import type { WorkspaceRole } from './../src/workspaces/workspaces.schema.js';
import {
  workspaceInvitations,
  workspaceMembers,
  workspaces,
} from './../src/workspaces/workspaces.table.js';
import { countMessages, findMessage, findMessages } from './mailpit.js';
import { connectSocket, type TestSocket } from './socket-client.js';

// Contract KAN-74, implementation KAN-79. Most routes need a session (KAN-58),
// so the tests sign in as fresh users; the link preview and registration by
// link work without one. Needs PostgreSQL with migrations applied and Mailpit
// (`pnpm infra:up`). Who may do what — docs/permissions.md.

/** Ids and a token nothing has: for validation and "not found" tests. */
const WORKSPACE_ID = '0b8f3c52-6a1e-4c1d-9f2a-5e7b8c9d0a1b';
const INVITATION_ID = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
const TOKEN = 'q8Zr3vT1xLmN5pW7yB2cD4fG6hJ9kS0a';
const WORKSPACE_INVITATIONS = `/api/workspaces/${WORKSPACE_ID}/invitations`;

interface TestUser {
  id: string;
  name: string;
  email: string;
  /** `name=value` for the Cookie header. */
  cookie: string;
}

/** A new address: Mailpit and the database have nothing for it yet. */
const newEmail = () => `invitee-${randomUUID()}@example.test`;

/** The token from the link in the invitation email (src/mail/invitation-email.ts). */
const tokenIn = (text: string) => {
  const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(text)?.[1];
  if (!token) throw new Error(`No invitation link in: ${text}`);
  return token;
};

describe('Invitations (e2e)', () => {
  let app: INestApplication<App>;
  let db: Database;
  // Every user and workspace a test creates, deleted in afterAll.
  const userIds: string[] = [];
  const workspaceIds: string[] = [];
  // Everything the app logs, for "no tokens in logs".
  const logged: string[] = [];
  // A new team for every test, so tests don't see each other's invitations.
  let owner: TestUser;
  let admin: TestUser;
  let member: TestUser;
  // Not in the workspace.
  let stranger: TestUser;
  let workspaceId: string;
  let invitationsPath: string;

  /** A new user with a live session. */
  async function createUser(name: string): Promise<TestUser> {
    const [user] = await db
      .insert(users)
      .values({
        email: `invitations-${randomUUID()}@example.test`,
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
    })
      // The production cost (logN 17) is ~100 ms per hash; tests don't need it.
      .overrideProvider(PasswordHasher)
      .useValue(new PasswordHasher({ logN: 10 }))
      .compile();
    app = moduleRef.createNestApplication();
    const capture = (...args: unknown[]) => {
      logged.push(args.map((a) => inspect(a, { depth: 5 })).join(' '));
    };
    app.useLogger({
      log: capture,
      error: capture,
      warn: capture,
      debug: capture,
      verbose: capture,
      fatal: capture,
    });
    setupApp(app);
    await app.init();
    db = app.get<Database>(getDrizzleToken());
  });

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
    invitationsPath = `/api/workspaces/${workspaceId}/invitations`;
    // Straight in the database: the members tests check that part.
    await db.insert(workspaceMembers).values([
      { workspaceId, userId: admin.id, role: 'admin' },
      { workspaceId, userId: member.id, role: 'member' },
    ]);
  });

  afterAll(async () => {
    // Members and invitations go with their workspace, sessions with their
    // user (CASCADE).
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

  /** An invitation by the Owner; returns it with the token from the email. */
  async function invite(email: string, role: 'admin' | 'member' = 'member') {
    const { body } = await signedIn()
      .post(invitationsPath)
      .send({ email, role })
      .expect(201);
    const message = await findMessage(email);
    return { id: body.id as string, token: tokenIn(message.Text) };
  }

  /** The role of `userId` in the test workspace, from the database. */
  async function roleOf(userId: string): Promise<WorkspaceRole | undefined> {
    const [row] = await db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );
    return row?.role;
  }

  /** As if the last email went out two minutes ago: past the 60 s pause. */
  async function sentLongAgo(invitationId: string) {
    await db
      .update(workspaceInvitations)
      .set({ sentAt: sql`now() - interval '2 minutes'` })
      .where(eq(workspaceInvitations.id, invitationId));
  }

  it.each([
    ['get', WORKSPACE_INVITATIONS],
    ['get', '/api/invitations'],
    ['post', `/api/invitations/by-token/${TOKEN}/accept`],
  ] as const)('%s %s answers 401 without a session', async (method, path) => {
    await request(app.getHttpServer())[method](path).expect(401);
  });

  describe('POST /api/workspaces/:id/invitations', () => {
    it('answers 400 for an invalid email and role owner', async () => {
      const response = await signedIn()
        .post(WORKSPACE_INVITATIONS)
        .send({ email: 'ann', role: 'owner' })
        .expect(400);

      expect(response.body.errorCode).toBe('validation_failed');
      expect(
        response.body.errors.map((e: { path: string }) => e.path).sort(),
      ).toEqual(['email', 'role']);
    });

    it('creates the invitation and emails the link', async () => {
      const email = newEmail();
      const response = await signedIn()
        .post(invitationsPath)
        .send({ email: `  ${email.toUpperCase()} `, role: 'admin' })
        .expect(201);

      expect(response.body).toEqual({
        id: expect.any(String),
        email,
        role: 'admin',
        emailStatus: 'sent',
        createdAt: expect.any(String),
      });
      const message = await findMessage(email);
      expect(message.Text).toContain('Olga Owner');
      expect(message.Text).toContain('«Dev team»');
      expect(message.Text).toContain('http://localhost:3000/invite/');
      // Only the SHA-256 of the token is stored, not the token itself.
      const [row] = await db
        .select({ tokenHash: workspaceInvitations.tokenHash })
        .from(workspaceInvitations)
        .where(eq(workspaceInvitations.id, response.body.id));
      expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.tokenHash).not.toBe(tokenIn(message.Text));
    });

    it('lets an Admin invite a Member, not an Admin', async () => {
      await signedIn(admin)
        .post(invitationsPath)
        .send({ email: newEmail(), role: 'member' })
        .expect(201);
      await signedIn(admin)
        .post(invitationsPath)
        .send({ email: newEmail(), role: 'admin' })
        .expect(403);
    });

    it('answers 403 to a Member and 404 to a stranger', async () => {
      const body = { email: newEmail(), role: 'member' };
      await signedIn(member).post(invitationsPath).send(body).expect(403);
      await signedIn(stranger).post(invitationsPath).send(body).expect(404);
      await signedIn().post(WORKSPACE_INVITATIONS).send(body).expect(404);
    });

    it('answers 409 already_member for a member’s email', async () => {
      const response = await signedIn()
        .post(invitationsPath)
        .send({ email: member.email.toUpperCase(), role: 'member' })
        .expect(409);

      expect(response.body.errorCode).toBe('already_member');
    });

    it('answers 409 invitation_pending for a second invitation', async () => {
      const email = newEmail();
      await invite(email);
      const response = await signedIn()
        .post(invitationsPath)
        .send({ email, role: 'admin' })
        .expect(409);

      expect(response.body.errorCode).toBe('invitation_pending');
    });

    it('answers 201 with emailStatus failed when SMTP fails, logging no secrets', async () => {
      const email = newEmail();
      const sent: Email[] = [];
      vi.spyOn(app.get(MailService), 'send').mockImplementationOnce(
        async (mail) => {
          sent.push(mail);
          throw new Error(`550 mailbox unavailable: <${email}>`);
        },
      );
      const response = await signedIn()
        .post(invitationsPath)
        .send({ email, role: 'member' })
        .expect(201);

      expect(response.body.emailStatus).toBe('failed');
      const [row] = await db
        .select({ emailStatus: workspaceInvitations.emailStatus })
        .from(workspaceInvitations)
        .where(eq(workspaceInvitations.id, response.body.id));
      expect(row.emailStatus).toBe('failed');
      const logs = logged.join('\n');
      expect(logs).toContain(`Could not send invitation ${response.body.id}`);
      expect(logs).not.toContain(tokenIn(sent[0].text));
      expect(logs).not.toContain(email);
    });
  });

  describe('GET /api/workspaces/:id/invitations', () => {
    it('lists pending invitations newest first, to the Owner and Admins', async () => {
      const first = await invite(newEmail());
      const second = await invite(newEmail());

      for (const user of [owner, admin]) {
        const response = await signedIn(user).get(invitationsPath).expect(200);
        expect(response.body.map((i: { id: string }) => i.id)).toEqual([
          second.id,
          first.id,
        ]);
      }
    });

    it('answers 403 to a Member and 404 to a stranger', async () => {
      await signedIn(member).get(invitationsPath).expect(403);
      await signedIn(stranger).get(invitationsPath).expect(404);
    });
  });

  describe('POST /api/workspaces/:id/invitations/:invitationId/resend', () => {
    it('answers 400 when the invitation id is not a UUID', async () => {
      await signedIn().post(`${WORKSPACE_INVITATIONS}/abc/resend`).expect(400);
    });

    it('answers 429 within 60 seconds of the last email', async () => {
      const email = newEmail();
      const { id } = await invite(email);

      await signedIn().post(`${invitationsPath}/${id}/resend`).expect(429);
      expect(await countMessages(email)).toBe(1);
    });

    it('sends a new link later; the old one stops working', async () => {
      const email = newEmail();
      const { id, token: oldToken } = await invite(email);
      await sentLongAgo(id);

      const response = await signedIn(admin)
        .post(`${invitationsPath}/${id}/resend`)
        .expect(200);

      expect(response.body).toMatchObject({ id, emailStatus: 'sent' });
      // Wait for the second email: findMessage reads the newest one.
      await findMessages(email, 2);
      const message = await findMessage(email);
      expect(message.Text).toContain('Anton Admin');
      const newToken = tokenIn(message.Text);
      expect(newToken).not.toBe(oldToken);
      await request(app.getHttpServer())
        .get(`/api/invitations/by-token/${oldToken}`)
        .expect(404);
      await request(app.getHttpServer())
        .get(`/api/invitations/by-token/${newToken}`)
        .expect(200);
    });

    it('answers 403 to a Member and 404 for an unknown invitation', async () => {
      const { id } = await invite(newEmail());
      await sentLongAgo(id);

      await signedIn(member)
        .post(`${invitationsPath}/${id}/resend`)
        .expect(403);
      await signedIn(stranger)
        .post(`${invitationsPath}/${id}/resend`)
        .expect(404);
      await signedIn()
        .post(`${invitationsPath}/${INVITATION_ID}/resend`)
        .expect(404);
    });
  });

  describe('DELETE /api/workspaces/:id/invitations/:invitationId', () => {
    it('answers 400 when the invitation id is not a UUID', async () => {
      await signedIn().delete(`${WORKSPACE_INVITATIONS}/abc`).expect(400);
    });

    it('cancels: the link stops working, a second cancel is 404', async () => {
      const { id, token } = await invite(newEmail());

      await signedIn(member).delete(`${invitationsPath}/${id}`).expect(403);
      await signedIn(admin).delete(`${invitationsPath}/${id}`).expect(204);
      await signedIn().delete(`${invitationsPath}/${id}`).expect(404);
      await request(app.getHttpServer())
        .get(`/api/invitations/by-token/${token}`)
        .expect(404);
    });
  });

  describe('invite notifications', () => {
    const path = '/api/notifications';
    let invitee: TestUser;

    beforeEach(async () => {
      invitee = await createUser('Notification Recipient');
      await db
        .update(users)
        .set({ emailVerifiedAt: new Date() })
        .where(eq(users.id, invitee.id));
    });

    async function createInvitation(email = invitee.email): Promise<string> {
      const { body } = await signedIn()
        .post(invitationsPath)
        .send({ email, role: 'member' })
        .expect(201);
      return body.id as string;
    }

    it('lists only the recipient’s notification and keeps the first read time', async () => {
      const invitationId = await createInvitation();
      await createInvitation(stranger.email);
      await createInvitation(newEmail());
      await signedIn(stranger).get(path).expect(200, []);
      await signedIn(owner).get(path).expect(200, []);
      const { body } = await signedIn(invitee).get(path).expect(200);
      expect(body).toEqual([
        {
          id: expect.any(String),
          type: 'workspace_invitation',
          data: {
            invitationId,
            workspace: { id: workspaceId, name: 'Dev team' },
          },
          createdAt: expect.any(String),
          readAt: null,
        },
      ]);
      const readPath = `${path}/${body[0].id}/read`;
      await signedIn(stranger).patch(readPath).expect(404);
      const first = await signedIn(invitee).patch(readPath).expect(200);
      expect(first.body).toEqual({
        id: body[0].id,
        readAt: expect.any(String),
      });
      await signedIn(invitee).patch(readPath).expect(200, first.body);
      await signedIn(invitee)
        .get(path)
        .expect(200, [{ ...body[0], readAt: first.body.readAt }]);
    });

    it('sends creation, read and removal to both recipient tabs only', async () => {
      await app.listen(0, '127.0.0.1');
      const port = Number(new URL(await app.getUrl()).port);
      const event = 'notification:changed';
      const sockets: TestSocket[] = [];
      try {
        for (const user of [invitee, invitee, stranger]) {
          const result = await connectSocket(port, {
            cookie: user.cookie,
            origin: 'http://localhost:3000',
          });
          if (!result.connected) throw new Error(result.error);
          sockets.push(result.socket);
        }
        const [first, second, unrelated] = sockets;
        const invitationId = await createInvitation();
        const { body } = await signedIn(invitee).get(path).expect(200);
        const notificationId = body[0].id as string;
        const tabs = [first, second];
        for (const tab of tabs) {
          expect(await tab.waitFor(event)).toEqual({
            kind: 'created',
            type: 'workspace_invitation',
            notificationId,
            invitationId,
          });
        }
        await signedIn(invitee)
          .patch(`${path}/${notificationId}/read`)
          .expect(200);
        for (const tab of tabs) {
          expect(await tab.waitFor(event, 2)).toEqual({
            kind: 'read',
            type: 'workspace_invitation',
            notificationId,
            invitationId,
          });
        }
        await signedIn()
          .delete(`${invitationsPath}/${invitationId}`)
          .expect(204);
        for (const tab of tabs) {
          expect(await tab.waitFor(event, 3)).toEqual({
            kind: 'removed',
            type: 'workspace_invitation',
            notificationId,
            invitationId,
          });
        }
        expect(unrelated.received(event)).toEqual([]);
      } finally {
        for (const socket of sockets) socket.close();
      }
    });

    it.each(['accept', 'decline', 'revoke'] as const)(
      'removes the notification on %s',
      async (action) => {
        const id = await createInvitation();
        if (action === 'revoke') {
          await signedIn().delete(`${invitationsPath}/${id}`).expect(204);
        } else {
          await signedIn(invitee)
            .post(`/api/invitations/${id}/${action}`)
            .expect(action === 'accept' ? 200 : 204);
        }
        await signedIn(invitee).get(path).expect(200, []);
      },
    );

    it('emits removed with a null notification id when cancelling after late verification', async () => {
      const late = await createUser('Late Verifier');
      const created = await signedIn()
        .post(invitationsPath)
        .send({ email: late.email, role: 'member' })
        .expect(201);
      const invitationId = created.body.id as string;
      await db
        .update(users)
        .set({ emailVerifiedAt: new Date() })
        .where(eq(users.id, late.id));
      await signedIn(late).get('/api/invitations').expect(200);
      if (!app.getHttpServer().listening) await app.listen(0, '127.0.0.1');
      const port = Number(new URL(await app.getUrl()).port);
      const result = await connectSocket(port, {
        cookie: late.cookie,
        origin: 'http://localhost:3000',
      });
      if (!result.connected) throw new Error(result.error);
      try {
        await signedIn()
          .delete(`${invitationsPath}/${invitationId}`)
          .expect(204);
        expect(await result.socket.waitFor('notification:changed')).toEqual({
          kind: 'removed',
          type: 'workspace_invitation',
          notificationId: null,
          invitationId,
        });
        await signedIn(late).get(path).expect(200, []);
      } finally {
        result.socket.close();
      }
    });
  });

  describe('the recipient, by id', () => {
    let invitee: TestUser;

    beforeEach(async () => {
      invitee = await createUser('Ivan Invitee');
    });

    it('GET /api/invitations lists invitations to the user’s email', async () => {
      await signedIn().post(invitationsPath).send({
        email: invitee.email,
        role: 'admin',
      });

      const response = await signedIn(invitee)
        .get('/api/invitations')
        .expect(200);

      expect(response.body).toEqual([
        {
          id: expect.any(String),
          workspace: { id: workspaceId, name: 'Dev team' },
          role: 'admin',
          createdAt: expect.any(String),
        },
      ]);
      await signedIn(stranger)
        .get('/api/invitations')
        .expect(200)
        .expect((r) => expect(r.body).toEqual([]));
    });

    it('accept makes the user a member with the role', async () => {
      const { id } = await invite(invitee.email, 'admin');

      // Not the stranger's invitation.
      await signedIn(stranger)
        .post(`/api/invitations/${id}/accept`)
        .expect(404);
      const response = await signedIn(invitee)
        .post(`/api/invitations/${id}/accept`)
        .expect(200);

      expect(response.body).toEqual({
        id: workspaceId,
        name: 'Dev team',
        role: 'admin',
      });
      expect(await roleOf(invitee.id)).toBe('admin');
      await signedIn(invitee).get('/api/invitations').expect(200, []);
    });

    it('two accepts at once: one joins, the other gets 404', async () => {
      const { id } = await invite(invitee.email);

      const statuses = await Promise.all(
        [1, 2].map(() =>
          signedIn(invitee)
            .post(`/api/invitations/${id}/accept`)
            .then((r) => r.status),
        ),
      );

      expect(statuses.sort((a, b) => a - b)).toEqual([200, 404]);
      expect(await roleOf(invitee.id)).toBe('member');
    });

    it('decline removes the invitation; the email can be invited again', async () => {
      const { id } = await invite(invitee.email);

      await signedIn(stranger)
        .post(`/api/invitations/${id}/decline`)
        .expect(404);
      await signedIn(invitee)
        .post(`/api/invitations/${id}/decline`)
        .expect(204);
      await signedIn(invitee).post(`/api/invitations/${id}/accept`).expect(404);
      expect(await roleOf(invitee.id)).toBeUndefined();
      await signedIn()
        .post(invitationsPath)
        .send({ email: invitee.email, role: 'member' })
        .expect(201);
    });

    describe.each(['accept', 'decline'])('POST :invitationId/%s', (action) => {
      it('answers 400 when the id is not a UUID', async () => {
        await signedIn().post(`/api/invitations/abc/${action}`).expect(400);
      });

      it('answers 404 for an unknown id', async () => {
        await signedIn()
          .post(`/api/invitations/${INVITATION_ID}/${action}`)
          .expect(404);
      });
    });
  });

  // Without a session, except accept: the person may have no account yet.
  describe('by token', () => {
    it('answers 400 for a too short token', async () => {
      await request(app.getHttpServer())
        .get('/api/invitations/by-token/abc')
        .expect(400);
    });

    // `%2B` is `+` and `%3D` is `=` after decoding: not base64url.
    it.each(['%2B', '%3D', '~'])(
      'answers 400 for a token with %s',
      async (char) => {
        const response = await request(app.getHttpServer())
          .get(`/api/invitations/by-token/${'a'.repeat(20)}${char}b`)
          .expect(400);

        expect(response.body).toMatchObject({
          errorCode: 'validation_failed',
        });
      },
    );

    it.each([
      ['get', ''],
      ['post', '/accept'],
    ] as const)(
      '%s %s answers 404 for an unknown token',
      async (method, path) => {
        await signedIn()
          [method](`/api/invitations/by-token/${TOKEN}${path}`)
          .expect(404);
      },
    );

    describe('GET preview', () => {
      it('shows the invitation; hasAccount only for a verified account', async () => {
        const verified = newEmail();
        const unverified = newEmail();
        const nobody = newEmail();
        const inserted = await db
          .insert(users)
          .values([
            {
              email: verified,
              name: 'Vera',
              passwordHash: 'x',
              emailVerifiedAt: new Date(),
            },
            { email: unverified, name: 'Una', passwordHash: 'x' },
          ])
          .returning({ id: users.id });
        userIds.push(...inserted.map((u) => u.id));

        for (const [email, hasAccount] of [
          [verified, true],
          [unverified, false],
          [nobody, false],
        ] as const) {
          const { token } = await invite(email);
          const response = await request(app.getHttpServer())
            .get(`/api/invitations/by-token/${token}`)
            .expect(200);
          expect(response.body).toEqual({
            email,
            role: 'member',
            workspaceId,
            workspaceName: 'Dev team',
            hasAccount,
          });
        }
      });
    });

    describe('POST accept', () => {
      it('makes the signed-in user a member', async () => {
        const invitee = await createUser('Ivan Invitee');
        const { token } = await invite(invitee.email, 'admin');

        const response = await signedIn(invitee)
          .post(`/api/invitations/by-token/${token}/accept`)
          .expect(200);

        expect(response.body).toMatchObject({ id: workspaceId, role: 'admin' });
        expect(await roleOf(invitee.id)).toBe('admin');
      });

      it('answers 403 invitation_email_mismatch for another account; the link still works', async () => {
        const { token } = await invite(newEmail());

        const response = await signedIn(stranger)
          .post(`/api/invitations/by-token/${token}/accept`)
          .expect(403);

        expect(response.body.errorCode).toBe('invitation_email_mismatch');
        expect(await roleOf(stranger.id)).toBeUndefined();
        await request(app.getHttpServer())
          .get(`/api/invitations/by-token/${token}`)
          .expect(200);
      });
    });

    describe('POST register', () => {
      const password = 'correct horse battery';

      it('answers 400 for a short password', async () => {
        const response = await request(app.getHttpServer())
          .post(`/api/invitations/by-token/${TOKEN}/register`)
          .send({ name: 'Ann', password: 'short' })
          .expect(400);

        expect(response.body.errors[0]).toMatchObject({ path: 'password' });
      });

      it('answers 404 for an unknown token', async () => {
        await request(app.getHttpServer())
          .post(`/api/invitations/by-token/${TOKEN}/register`)
          .send({ name: 'Ann', password })
          .expect(404);
      });

      it('creates a verified, signed-in member without a code', async () => {
        const email = newEmail();
        const { token } = await invite(email);

        const response = await request(app.getHttpServer())
          .post(`/api/invitations/by-token/${token}/register`)
          .send({ name: 'Nina New', password })
          .expect(201);

        expect(response.body).toEqual({
          id: expect.any(String),
          email,
          name: 'Nina New',
        });
        userIds.push(response.body.id);
        expect(await roleOf(response.body.id)).toBe('member');
        // The session works right away.
        const sid = response.headers['set-cookie'][0].split(';')[0];
        expect(sid).toMatch(/^sid=/);
        await request(app.getHttpServer())
          .get('/api/auth/me')
          .set('Cookie', sid)
          .expect(200);
        // Signing in with the password works too: the email is verified.
        await request(app.getHttpServer())
          .post('/api/auth/login')
          .send({ email, password })
          .expect(200);
        // Only the invitation email: no code was sent.
        expect(await countMessages(email)).toBe(1);
        await request(app.getHttpServer())
          .get(`/api/invitations/by-token/${token}`)
          .expect(404);
      });

      it('takes over an unverified account with the email', async () => {
        const email = newEmail();
        const [unverified] = await db
          .insert(users)
          .values({ email, name: 'Old', passwordHash: 'x' })
          .returning({ id: users.id });
        userIds.push(unverified.id);
        const { token } = await invite(email);

        const response = await request(app.getHttpServer())
          .post(`/api/invitations/by-token/${token}/register`)
          .send({ name: 'Nina New', password })
          .expect(201);

        expect(response.body).toEqual({
          id: unverified.id,
          email,
          name: 'Nina New',
        });
        expect(await roleOf(unverified.id)).toBe('member');
      });

      it('answers 409 email_taken for a verified account; the link still works', async () => {
        const email = newEmail();
        const [verified] = await db
          .insert(users)
          .values({
            email,
            name: 'Vera',
            passwordHash: 'x',
            emailVerifiedAt: new Date(),
          })
          .returning({ id: users.id });
        userIds.push(verified.id);
        const { token } = await invite(email);

        const response = await request(app.getHttpServer())
          .post(`/api/invitations/by-token/${token}/register`)
          .send({ name: 'Mallory', password })
          .expect(409);

        expect(response.body.errorCode).toBe('email_taken');
        expect(response.headers['set-cookie']).toBeUndefined();
        const [user] = await db
          .select({ name: users.name, passwordHash: users.passwordHash })
          .from(users)
          .where(eq(users.id, verified.id));
        expect(user).toEqual({ name: 'Vera', passwordHash: 'x' });
        await request(app.getHttpServer())
          .get(`/api/invitations/by-token/${token}`)
          .expect(200);
      });
    });
  });

  // app.enableCsrfProtection(), see test/auth.e2e-spec.ts.
  it.each([
    ['post', WORKSPACE_INVITATIONS],
    ['post', `${WORKSPACE_INVITATIONS}/${INVITATION_ID}/resend`],
    ['delete', `${WORKSPACE_INVITATIONS}/${INVITATION_ID}`],
    ['post', `/api/invitations/${INVITATION_ID}/accept`],
    ['post', `/api/invitations/${INVITATION_ID}/decline`],
    ['post', `/api/invitations/by-token/${TOKEN}/accept`],
    ['post', `/api/invitations/by-token/${TOKEN}/register`],
  ] as const)('%s %s rejects a foreign origin', async (method, path) => {
    await signedIn()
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
    const arrayOf = (name: string) => ({
      schema: {
        type: 'array',
        items: { $ref: `#/components/schemas/${name}` },
      },
    });

    const workspaceInvitations = doc.paths['/api/workspaces/{id}/invitations'];
    expect(json(workspaceInvitations.post.requestBody)).toEqual(
      ref('CreateInvitationRequest'),
    );
    expect(json(workspaceInvitations.post.responses['201'])).toEqual(
      ref('WorkspaceInvitation'),
    );
    expect(workspaceInvitations.post.responses['409']).toBeDefined();
    expect(json(workspaceInvitations.get.responses['200'])).toEqual(
      arrayOf('WorkspaceInvitation'),
    );
    expect(
      doc.components.schemas.WorkspaceInvitation.properties.emailStatus,
    ).toEqual({ $ref: '#/components/schemas/InvitationEmailStatus' });

    const resend =
      doc.paths['/api/workspaces/{id}/invitations/{invitationId}/resend'].post;
    expect(json(resend.responses['200'])).toEqual(ref('WorkspaceInvitation'));
    expect(json(resend.responses['429'])).toEqual(ref('ErrorResponse'));

    expect(json(doc.paths['/api/invitations'].get.responses['200'])).toEqual(
      arrayOf('IncomingInvitation'),
    );
    expect(
      json(
        doc.paths['/api/invitations/{invitationId}/accept'].post.responses[
          '200'
        ],
      ),
    ).toEqual(ref('Workspace'));

    const preview = doc.paths['/api/invitations/by-token/{token}'].get;
    expect(json(preview.responses['200'])).toEqual(ref('InvitationPreview'));
    // Public: the person may have no account yet.
    expect(preview.responses['401']).toBeUndefined();
    // The client builds the URL from the token, so the format is in the contract.
    expect(preview.parameters[0]).toMatchObject({
      name: 'token',
      in: 'path',
      schema: { pattern: '^[A-Za-z0-9_-]+$' },
    });

    const register =
      doc.paths['/api/invitations/by-token/{token}/register'].post;
    expect(json(register.requestBody)).toEqual(
      ref('RegisterByInvitationRequest'),
    );
    expect(json(register.responses['201'])).toEqual(ref('User'));
    expect(register.responses['409']).toBeDefined();
    expect(register.responses['401']).toBeUndefined();

    const acceptByToken =
      doc.paths['/api/invitations/by-token/{token}/accept'].post;
    expect(doc.components.schemas.ErrorCode.enum).toEqual(
      expect.arrayContaining([
        'already_member',
        'invitation_pending',
        'owner_cannot_leave',
        'invitation_email_mismatch',
      ]),
    );
    expect(json(acceptByToken.responses['401'])).toEqual(ref('ErrorResponse'));
  });
});
