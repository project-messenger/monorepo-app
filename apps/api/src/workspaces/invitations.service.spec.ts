import { HttpException, Logger } from '@nestjs/common';
import { PasswordHasher, SignInService } from '@nestjs/authentication';
import type { ConfigService } from '@nestjs/config';
import { fakeDatabase, type FakeQuery } from '../../test/fake-database.js';
import type { Env } from '../config/env.schema.js';
import type { ConversationsService } from '../conversations/conversations.service.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import type { MailService } from '../mail/mail.service.js';
import type { UsersService } from '../users/users.service.js';
import { hashInvitationToken } from './invitation-token.js';
import { InvitationsService } from './invitations.service.js';
import type { WorkspaceRole } from './workspaces.schema.js';

// The database is fake (test/fake-database.ts): what the queries find, lock and
// refuse (60 s pause, unique indexes) is checked against real PostgreSQL in
// test/invitations.e2e-spec.ts. Here — the answer the service picks from the
// rows it gets, what it writes, what it emails and what it logs.
describe('InvitationsService', () => {
  const frontend = 'http://localhost:3000';
  const inviter = {
    id: 'user-inviter',
    name: 'Ann',
    email: 'ann@example.test',
    emailVerifiedAt: new Date(),
  };
  const workspace = { id: 'ws-1', name: 'Dev team' };
  const invitation = {
    id: 'inv-1',
    email: 'bob@example.test',
    role: 'member' as const,
    emailStatus: 'sending' as const,
    createdAt: new Date('2026-11-30T10:00:00Z'),
  };
  // The answers of lockMembership(): the workspace row, then the caller's role.
  const signedInAs = (role: WorkspaceRole) => [[workspace], [{ role }]];

  const mail = { send: vi.fn() };
  const users = { registerVerified: vi.fn() };
  const signInService = { signIn: vi.fn() };
  const conversations = { joinWorkspaceRooms: vi.fn() };
  const config = { get: () => frontend };
  const passwords = new PasswordHasher({ logN: 10 });
  let queries: FakeQuery[];
  let realtime: RealtimeRooms;
  let logError: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.resetAllMocks();
    logError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    conversations.joinWorkspaceRooms.mockResolvedValue(undefined);
  });

  function service(answers: unknown[][]) {
    const fake = fakeDatabase(answers);
    queries = fake.queries;
    realtime = new RealtimeRooms();
    return new InvitationsService(
      fake.db,
      mail as unknown as MailService,
      config as unknown as ConfigService<Env, true>,
      users as unknown as UsersService,
      passwords,
      signInService as unknown as SignInService,
      conversations as unknown as ConversationsService,
      realtime,
    );
  }
  const writes = (kind: string) =>
    queries.filter((query) => query.kind === kind);

  async function errorOf(promise: Promise<unknown>) {
    const error: unknown = await promise.then(
      () => undefined,
      (err: unknown) => err,
    );
    if (!(error instanceof HttpException)) throw new Error('No HttpException');
    return { status: error.getStatus(), body: error.getResponse() };
  }

  // The token of the link in the one email sent.
  function sentToken(): string {
    expect(mail.send).toHaveBeenCalledOnce();
    const { text } = mail.send.mock.calls[0][0];
    const token = /\/invite\/([A-Za-z0-9_-]+)/.exec(text)?.[1];
    if (!token) throw new Error('No link in the email');
    return token;
  }

  describe('create', () => {
    const body = { email: invitation.email, role: 'member' as const };

    it.each([
      ['a Member', 'member', 'member'],
      ['an Admin inviting an Admin', 'admin', 'admin'],
    ] as const)('answers 403 to %s', async (_, actor, role) => {
      const invitations = service(signedInAs(actor));

      const error = await errorOf(
        invitations.create(inviter, workspace.id, { ...body, role }),
      );

      expect(error.status).toBe(403);
      expect(writes('insert')).toEqual([]);
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('answers 409 already_member when the email is a member’s', async () => {
      const invitations = service([
        ...signedInAs('owner'),
        [{ userId: 'user-bob' }],
      ]);

      expect(
        await errorOf(invitations.create(inviter, workspace.id, body)),
      ).toMatchObject({ status: 409, body: { errorCode: 'already_member' } });
      expect(writes('insert')).toEqual([]);
    });

    it('answers 409 invitation_pending when the INSERT added no row', async () => {
      const invitations = service([...signedInAs('owner'), [], []]);

      expect(
        await errorOf(invitations.create(inviter, workspace.id, body)),
      ).toMatchObject({
        status: 409,
        body: { errorCode: 'invitation_pending' },
      });
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('stores the hash of the token it emails, and status sent', async () => {
      const invitations = service([
        ...signedInAs('admin'),
        [],
        [invitation],
        [],
      ]);

      const created = await invitations.create(inviter, workspace.id, body);

      const token = sentToken();
      expect(mail.send.mock.calls[0][0].text).toContain(
        `${frontend}/invite/${token}`,
      );
      const [insert] = writes('insert');
      expect(insert.args.values).toMatchObject({
        tokenHash: hashInvitationToken(token),
      });
      expect(JSON.stringify(insert.args.values)).not.toContain(token);
      expect(writes('update').map((query) => query.args.set)).toEqual([
        { emailStatus: 'sent' },
      ]);
      expect(created).toEqual({
        ...invitation,
        emailStatus: 'sent',
        createdAt: '2026-11-30T10:00:00.000Z',
      });
    });

    it('stores a notification for the verified recipient', async () => {
      const invitations = service([
        ...signedInAs('owner'),
        [],
        [invitation],
        [{ id: 'user-bob' }],
        [],
        [],
      ]);

      await invitations.create(inviter, workspace.id, body);

      expect(writes('insert')[1].args.values).toEqual({
        recipientId: 'user-bob',
        type: 'workspace_invitation',
        invitationId: invitation.id,
      });
    });

    it('answers failed when the email fails, and logs no token or address', async () => {
      mail.send.mockRejectedValue(
        new Error(`550 rejected: ${invitation.email}`),
      );
      const invitations = service([
        ...signedInAs('owner'),
        [],
        [invitation],
        [],
        [],
      ]);

      const created = await invitations.create(inviter, workspace.id, body);

      expect(created.emailStatus).toBe('failed');
      expect(writes('update').map((query) => query.args.set)).toEqual([
        { emailStatus: 'failed' },
      ]);
      expect(logError).toHaveBeenCalledOnce();
      const logged = String(logError.mock.calls[0][0]);
      expect(logged).toContain(invitation.id);
      expect(logged).not.toContain(sentToken());
      expect(logged).not.toContain(invitation.email);
    });

    it('still answers with the status when storing it fails', async () => {
      // No answer left for the status UPDATE: fakeDatabase rejects it.
      const invitations = service([
        ...signedInAs('owner'),
        [],
        [invitation],
        [],
      ]);

      const created = await invitations.create(inviter, workspace.id, body);

      expect(created.emailStatus).toBe('sent');
      expect(writes('update')).toHaveLength(1);
      expect(logError).toHaveBeenCalledOnce();
      const logged = String(logError.mock.calls[0][0]);
      expect(logged).toContain(invitation.id);
      expect(logged).not.toContain(invitation.email);
    });
  });

  describe('findAll', () => {
    it('answers 404 to a non-member and 403 to a Member', async () => {
      expect(
        await errorOf(service([[]]).findAll(inviter.id, workspace.id)),
      ).toMatchObject({ status: 404 });
      expect(
        await errorOf(
          service([[{ role: 'member' }]]).findAll(inviter.id, workspace.id),
        ),
      ).toMatchObject({ status: 403 });
    });
  });

  describe('resend', () => {
    // The UPDATE found no row: the pause, or no such invitation.
    it.each([
      [429, 'the invitation exists', [{ id: invitation.id }]],
      [404, 'there is no such invitation', []],
    ])('answers %i when %s', async (status, _, pending) => {
      const invitations = service([...signedInAs('admin'), [], pending]);

      expect(
        await errorOf(invitations.resend(inviter, workspace.id, invitation.id)),
      ).toMatchObject({ status });
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('replaces the token with the one it emails', async () => {
      const invitations = service([...signedInAs('owner'), [invitation], []]);

      await invitations.resend(inviter, workspace.id, invitation.id);

      expect(writes('update')[0].args.set).toMatchObject({
        tokenHash: hashInvitationToken(sentToken()),
        emailStatus: 'sending',
      });
    });
  });

  it('cancel answers 404 when nothing was deleted', async () => {
    const invitations = service([...signedInAs('owner'), [], []]);

    expect(
      await errorOf(invitations.cancel(inviter.id, workspace.id, 'inv-x')),
    ).toMatchObject({ status: 404 });
  });

  it('cancel emits removed with the notification id when there was a row', async () => {
    const invitations = service([
      ...signedInAs('owner'),
      [{ id: 'notification-1', recipientId: 'user-bob' }],
      [{ email: invitation.email }],
    ]);
    const emit = vi.spyOn(realtime, 'emitNotificationChanged');

    await invitations.cancel(inviter.id, workspace.id, invitation.id);

    expect(emit).toHaveBeenCalledExactlyOnceWith('user-bob', {
      kind: 'removed',
      type: 'workspace_invitation',
      notificationId: 'notification-1',
      invitationId: invitation.id,
    });
  });

  it('cancel emits removed with a null notification id to a verified recipient without a row', async () => {
    const invitations = service([
      ...signedInAs('owner'),
      [],
      [{ email: invitation.email }],
      [{ id: 'user-bob' }],
    ]);
    const emit = vi.spyOn(realtime, 'emitNotificationChanged');

    await invitations.cancel(inviter.id, workspace.id, invitation.id);

    expect(emit).toHaveBeenCalledExactlyOnceWith('user-bob', {
      kind: 'removed',
      type: 'workspace_invitation',
      notificationId: null,
      invitationId: invitation.id,
    });
  });

  it('cancel does not emit when there is no notification row and no verified account', async () => {
    const invitations = service([
      ...signedInAs('owner'),
      [],
      [{ email: invitation.email }],
      [],
    ]);
    const emit = vi.spyOn(realtime, 'emitNotificationChanged');

    await invitations.cancel(inviter.id, workspace.id, invitation.id);

    expect(emit).not.toHaveBeenCalled();
  });

  describe('accept', () => {
    // takeInvitation(): the invitation's workspace, the locked workspace row,
    // its notification, the deleted invitation.
    const taken = (email: string, lockedWorkspace = [workspace]) => [
      [{ workspaceId: workspace.id }],
      lockedWorkspace,
      [],
      [{ id: invitation.id, email, role: 'admin' }],
    ];

    it('adds the user with the invitation’s role', async () => {
      const invitations = service([...taken(inviter.email), []]);

      expect(await invitations.accept(inviter, invitation.id)).toEqual({
        ...workspace,
        role: 'admin',
      });
      expect(writes('insert')[0].args.values).toEqual({
        workspaceId: workspace.id,
        userId: inviter.id,
        role: 'admin',
      });
    });

    it('puts the sockets back into the rooms of old direct conversations', async () => {
      const invitations = service([...taken(inviter.email), []]);

      await invitations.accept(inviter, invitation.id);

      expect(conversations.joinWorkspaceRooms).toHaveBeenCalledWith(
        inviter.id,
        workspace.id,
      );
    });

    it('emits removed with the notification id when the invitation had one', async () => {
      const invitations = service([
        [{ workspaceId: workspace.id }],
        [workspace],
        [{ id: 'notification-1' }],
        [{ id: invitation.id, email: inviter.email, role: 'admin' }],
        [],
      ]);
      const emit = vi.spyOn(realtime, 'emitNotificationChanged');

      await invitations.accept(inviter, invitation.id);

      expect(emit).toHaveBeenCalledExactlyOnceWith(inviter.id, {
        kind: 'removed',
        type: 'workspace_invitation',
        notificationId: 'notification-1',
        invitationId: invitation.id,
      });
    });

    it('emits removed with a null notification id when there was no row', async () => {
      const invitations = service([...taken(inviter.email), []]);
      const emit = vi.spyOn(realtime, 'emitNotificationChanged');

      await invitations.accept(inviter, invitation.id);

      expect(emit).toHaveBeenCalledExactlyOnceWith(inviter.id, {
        kind: 'removed',
        type: 'workspace_invitation',
        notificationId: null,
        invitationId: invitation.id,
      });
    });

    it('answers 403 invitation_email_mismatch for another email', async () => {
      const invitations = service(taken('someone@example.test'));

      expect(
        await errorOf(invitations.acceptByToken(inviter, 'token')),
      ).toMatchObject({
        status: 403,
        body: { errorCode: 'invitation_email_mismatch' },
      });
      expect(writes('insert')).toEqual([]);
      expect(conversations.joinWorkspaceRooms).not.toHaveBeenCalled();
    });

    it('answers 404 when the workspace was deleted meanwhile', async () => {
      const invitations = service(taken(inviter.email, []));

      expect(
        await errorOf(invitations.accept(inviter, invitation.id)),
      ).toMatchObject({ status: 404 });
      expect(writes('insert')).toEqual([]);
      expect(conversations.joinWorkspaceRooms).not.toHaveBeenCalled();
    });
  });

  describe('decline', () => {
    it('emits removed with notificationId null when there was no notification row', async () => {
      const invitations = service([[], [{ id: invitation.id }]]);
      const emit = vi.spyOn(realtime, 'emitNotificationChanged');

      await invitations.decline(inviter, invitation.id);

      expect(emit).toHaveBeenCalledExactlyOnceWith(inviter.id, {
        kind: 'removed',
        type: 'workspace_invitation',
        notificationId: null,
        invitationId: invitation.id,
      });
    });

    it('emits removed with the notification id when there was a row', async () => {
      const invitations = service([
        [{ id: 'notification-1' }],
        [{ id: invitation.id }],
      ]);
      const emit = vi.spyOn(realtime, 'emitNotificationChanged');

      await invitations.decline(inviter, invitation.id);

      expect(emit).toHaveBeenCalledExactlyOnceWith(inviter.id, {
        kind: 'removed',
        type: 'workspace_invitation',
        notificationId: 'notification-1',
        invitationId: invitation.id,
      });
    });
  });

  describe('registerByToken', () => {
    const body = { name: 'Bob', password: 'secret-123' };
    const taken = [
      [{ workspaceId: workspace.id }],
      [workspace],
      [],
      [{ email: invitation.email, role: 'member' }],
    ];

    it('registers with the invitation’s email, then signs in', async () => {
      users.registerVerified.mockResolvedValue({ id: 'user-bob' });
      const invitations = service([...taken, []]);

      await invitations.registerByToken('token', body);

      const data = users.registerVerified.mock.calls[0][1];
      expect(data).toMatchObject({ name: 'Bob', email: invitation.email });
      expect(await passwords.verify(body.password, data.passwordHash)).toBe(
        true,
      );
      expect(writes('insert')[0].args.values).toMatchObject({
        userId: 'user-bob',
      });
      expect(signInService.signIn).toHaveBeenCalledWith('user-bob', {
        method: 'password',
      });
    });

    it('answers 409 email_taken for a verified account, without a session', async () => {
      users.registerVerified.mockResolvedValue(undefined);
      const invitations = service(taken);

      expect(
        await errorOf(invitations.registerByToken('token', body)),
      ).toMatchObject({ status: 409, body: { errorCode: 'email_taken' } });
      expect(writes('insert')).toEqual([]);
      expect(signInService.signIn).not.toHaveBeenCalled();
    });
  });
});
