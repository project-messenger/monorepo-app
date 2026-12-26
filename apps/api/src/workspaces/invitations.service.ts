import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PasswordHasher, SignInService } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, isNotNull, sql, type SQL } from 'drizzle-orm';
import type { Env } from '../config/env.schema.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import type { Database, Transaction } from '../database/database.js';
import { invitationEmail } from '../mail/invitation-email.js';
import { describeMailError } from '../mail/mail-error.js';
import { notifications } from '../notifications/notifications.table.js';
import { MailService } from '../mail/mail.service.js';
import { RealtimeRooms } from '../realtime/realtime-rooms.js';
import { UsersService, type PublicUser } from '../users/users.service.js';
import { users } from '../users/users.table.js';
import {
  generateInvitationToken,
  hashInvitationToken,
  invitationLink,
} from './invitation-token.js';
import type {
  CreateInvitationRequest,
  IncomingInvitation,
  InvitationEmailStatus,
  InvitationPreview,
  RegisterByInvitationRequest,
  WorkspaceInvitation,
} from './invitations.schema.js';
import {
  lockMembership,
  lockWorkspace,
  workspaceNotFound,
} from './workspace-locks.js';
import {
  canInviteWithRole,
  canManageInvitations,
} from './workspace-permissions.js';
import type { Workspace } from './workspaces.schema.js';
import {
  workspaceInvitations as invitations,
  workspaceMembers,
  workspaces,
} from './workspaces.table.js';

/** ADR-0015: at least this long between two emails of one invitation. */
export const INVITATION_RESEND_COOLDOWN_SECONDS = 60;

// An invitation as the Owner and Admins see it; never the token hash.
const invitationColumns = {
  id: invitations.id,
  email: invitations.email,
  role: invitations.role,
  emailStatus: invitations.emailStatus,
  createdAt: invitations.createdAt,
};
type InvitationRow = Omit<WorkspaceInvitation, 'createdAt'> & {
  createdAt: Date;
};

/**
 * Invitations to workspaces (KAN-79, docs/permissions.md). Two sides:
 * - the Owner and Admins create, list, re-send and cancel them;
 * - the recipient accepts or declines in the app (by id, signed in) or opens
 *   the link from the email (by token, maybe without an account yet).
 *
 * The table keeps only pending invitations: accept, decline and cancel delete
 * the row. The email goes after the commit, and its result is stored in the
 * invitation (ADR-0015).
 */
@Injectable()
export class InvitationsService {
  private readonly logger = new Logger(InvitationsService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly mail: MailService,
    private readonly config: ConfigService<Env, true>,
    private readonly users: UsersService,
    private readonly passwords: PasswordHasher,
    private readonly signInService: SignInService,
    private readonly conversations: ConversationsService,
    private readonly realtime: RealtimeRooms,
  ) {}

  // The Owner and Admins.

  /**
   * 403 for a Member and for an Admin inviting an Admin; 409 when the email is
   * a member's (`already_member`) or has a pending invitation here
   * (`invitation_pending`). A failed email still answers with the invitation,
   * `emailStatus: failed`.
   */
  async create(
    inviter: PublicUser,
    workspaceId: string,
    { email, role }: CreateInvitationRequest,
  ): Promise<WorkspaceInvitation> {
    const token = generateInvitationToken();
    const { invitation, workspaceName, recipient, notificationId } =
      await this.db.transaction(async (tx) => {
        const { workspace, role: inviterRole } = await lockMembership(
          tx,
          inviter.id,
          workspaceId,
        );
        if (!canManageInvitations(inviterRole)) throw memberForbidden();
        if (!canInviteWithRole(inviterRole, role)) {
          throw new ForbiddenException(
            'Only the Owner invites with the Admin role',
          );
        }
        // Members are added only by accepting an invitation, and that waits
        // for the workspace lock we hold: nobody joins between this check and
        // the INSERT.
        const [member] = await tx
          .select({ userId: workspaceMembers.userId })
          .from(workspaceMembers)
          .innerJoin(users, eq(users.id, workspaceMembers.userId))
          .where(
            and(
              eq(workspaceMembers.workspaceId, workspaceId),
              eq(users.email, email),
            ),
          );
        if (member) {
          throw new ConflictException('The email belongs to a member', {
            errorCode: 'already_member',
          });
        }
        // The unique index on (workspace_id, email) decides: a pending
        // invitation makes the INSERT do nothing and return no row.
        const [created] = await tx
          .insert(invitations)
          .values({
            workspaceId,
            email,
            role,
            tokenHash: hashInvitationToken(token),
          })
          .onConflictDoNothing({
            target: [invitations.workspaceId, invitations.email],
          })
          .returning(invitationColumns);
        if (!created) {
          throw new ConflictException(
            'The email has a pending invitation to this workspace',
            { errorCode: 'invitation_pending' },
          );
        }
        const [recipient] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.email, email), isNotNull(users.emailVerifiedAt)));
        let notificationId: string | undefined;
        if (recipient) {
          const [notification] = await tx
            .insert(notifications)
            .values({
              recipientId: recipient.id,
              type: 'workspace_invitation',
              invitationId: created.id,
            })
            .returning({ id: notifications.id });
          notificationId = notification?.id;
        }
        return {
          invitation: created,
          workspaceName: workspace.name,
          recipient,
          notificationId,
        };
      });
    if (recipient && notificationId) {
      this.realtime.emitNotificationChanged(recipient.id, {
        kind: 'created',
        type: 'workspace_invitation',
        notificationId,
        invitationId: invitation.id,
      });
    }
    return this.sendEmail(invitation, token, inviter.name, workspaceName);
  }

  /** Pending invitations, newest first. 403 for a Member. */
  async findAll(
    userId: string,
    workspaceId: string,
  ): Promise<WorkspaceInvitation[]> {
    // Read only, no locks, like MembersService.findAll.
    const [membership] = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.workspaceId, workspaceId),
          eq(workspaceMembers.userId, userId),
        ),
      );
    if (!membership) throw workspaceNotFound();
    if (!canManageInvitations(membership.role)) throw memberForbidden();
    const rows = await this.db
      .select(invitationColumns)
      .from(invitations)
      .where(eq(invitations.workspaceId, workspaceId))
      .orderBy(desc(invitations.createdAt), desc(invitations.id));
    return rows.map(toWorkspaceInvitation);
  }

  /**
   * A new token and the email again, whatever `emailStatus` is. 429 within
   * 60 s of the last attempt, also for a second click while the first one
   * is still sending.
   */
  async resend(
    actor: PublicUser,
    workspaceId: string,
    invitationId: string,
  ): Promise<WorkspaceInvitation> {
    const token = generateInvitationToken();
    const { invitation, workspaceName } = await this.db.transaction(
      async (tx) => {
        const { workspace, role } = await lockMembership(
          tx,
          actor.id,
          workspaceId,
        );
        if (!canManageInvitations(role)) throw memberForbidden();
        const here = inWorkspace(workspaceId, invitationId);
        // The pause is checked in the same statement that takes the attempt
        // (ADR-0015), with the database's clock: two clicks at once can't
        // both pass, and several backend instances share one clock.
        const [updated] = await tx
          .update(invitations)
          .set({
            tokenHash: hashInvitationToken(token),
            emailStatus: 'sending',
            sentAt: sql`now()`,
          })
          .where(
            and(
              here,
              sql`${invitations.sentAt} <= now() - make_interval(secs => ${INVITATION_RESEND_COOLDOWN_SECONDS})`,
            ),
          )
          .returning(invitationColumns);
        if (!updated) {
          // No row: either there is no such invitation, or it is too soon.
          const [pending] = await tx
            .select({ id: invitations.id })
            .from(invitations)
            .where(here);
          throw pending ? tooSoon() : invitationNotFound();
        }
        return { invitation: updated, workspaceName: workspace.name };
      },
    );
    // On purpose the email names who re-sends it, not who invited first: the
    // table doesn't keep the inviter, and the recipient sees who asks now.
    return this.sendEmail(invitation, token, actor.name, workspaceName);
  }

  /** Cancels a pending invitation: its link stops working. */
  async cancel(
    userId: string,
    workspaceId: string,
    invitationId: string,
  ): Promise<void> {
    const recipient = await this.db.transaction(async (tx) => {
      const { role } = await lockMembership(tx, userId, workspaceId);
      if (!canManageInvitations(role)) throw memberForbidden();
      const [notification] = await tx
        .select({
          id: notifications.id,
          recipientId: notifications.recipientId,
        })
        .from(notifications)
        .where(eq(notifications.invitationId, invitationId));
      const [deleted] = await tx
        .delete(invitations)
        .where(inWorkspace(workspaceId, invitationId))
        .returning({ email: invitations.email });
      if (!deleted) throw invitationNotFound();
      if (notification) {
        return {
          recipientId: notification.recipientId,
          notificationId: notification.id,
        };
      }
      // No notification row: the invitation was created before the email was
      // verified. Find the now verified account to refresh its open tabs too.
      const [verified] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(eq(users.email, deleted.email), isNotNull(users.emailVerifiedAt)),
        );
      return verified
        ? { recipientId: verified.id, notificationId: null }
        : undefined;
    });
    if (recipient) {
      this.realtime.emitNotificationChanged(recipient.recipientId, {
        kind: 'removed',
        type: 'workspace_invitation',
        notificationId: recipient.notificationId,
        invitationId,
      });
    }
  }

  // The recipient, by id: a signed-in user and the invitations to their email.

  /** Newest first. */
  async findMine(user: PublicUser): Promise<IncomingInvitation[]> {
    const rows = await this.db
      .select({
        id: invitations.id,
        workspace: { id: workspaces.id, name: workspaces.name },
        role: invitations.role,
        createdAt: invitations.createdAt,
      })
      .from(invitations)
      .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
      .where(eq(invitations.email, user.email))
      .orderBy(desc(invitations.createdAt), desc(invitations.id));
    return rows.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** 404 also for an invitation to another email: it is not the user's. */
  async accept(user: PublicUser, invitationId: string): Promise<Workspace> {
    return this.join(
      user,
      and(eq(invitations.id, invitationId), eq(invitations.email, user.email)),
    );
  }

  async decline(user: PublicUser, invitationId: string): Promise<void> {
    // One statement that locks one row and nothing else, so no lock order
    // to keep: a running re-send or cancel just makes it wait (or miss).
    // The notification id is read first: deleting the invitation cascades it.
    const [notification] = await this.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(
        and(
          eq(notifications.invitationId, invitationId),
          eq(notifications.recipientId, user.id),
        ),
      );
    const [deleted] = await this.db
      .delete(invitations)
      .where(
        and(
          eq(invitations.id, invitationId),
          eq(invitations.email, user.email),
        ),
      )
      .returning({ id: invitations.id });
    if (!deleted) throw invitationNotFound();
    // Always signal the other tabs, even when the invitation was created
    // before the email was verified and has no notification row.
    this.realtime.emitNotificationChanged(user.id, {
      kind: 'removed',
      type: 'workspace_invitation',
      notificationId: notification?.id ?? null,
      invitationId,
    });
  }

  // The recipient, by the token from the email link.

  /** `hasAccount`: whether the email has an account that can sign in. */
  async preview(token: string): Promise<InvitationPreview> {
    const [found] = await this.db
      .select({
        email: invitations.email,
        role: invitations.role,
        workspaceId: workspaces.id,
        workspaceName: workspaces.name,
        hasAccount: sql<boolean>`${users.id} IS NOT NULL`,
      })
      .from(invitations)
      .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
      // Only a verified account counts: an unverified one can't sign in, and
      // registering by the link takes it over (registerByToken).
      .leftJoin(
        users,
        and(
          eq(users.email, invitations.email),
          isNotNull(users.emailVerifiedAt),
        ),
      )
      .where(eq(invitations.tokenHash, hashInvitationToken(token)));
    if (!found) throw invitationNotFound();
    return found;
  }

  /** 403 `invitation_email_mismatch` when the link is for another email. */
  async acceptByToken(user: PublicUser, token: string): Promise<Workspace> {
    return this.join(
      user,
      eq(invitations.tokenHash, hashInvitationToken(token)),
    );
  }

  /**
   * A verified account with the invitation's email, signed in and a member of
   * the workspace, all or nothing. 409 `email_taken` when the email has a
   * verified account: sign in and accept instead.
   */
  async registerByToken(
    token: string,
    { name, password }: RegisterByInvitationRequest,
  ): Promise<PublicUser> {
    // Before the transaction: hashing takes ~100 ms, and no lock should wait
    // for it. The route is public, so a made-up token costs us a hash before
    // its 404; the per-IP rate limit (KAN-124, src/rate-limit/) bounds how
    // many such requests one client can send.
    const passwordHash = await this.passwords.hash(password);
    const user = await this.db.transaction(async (tx) => {
      const invitation = await takeInvitation(
        tx,
        eq(invitations.tokenHash, hashInvitationToken(token)),
      );
      const registered = await this.users.registerVerified(tx, {
        name,
        email: invitation.email,
        passwordHash,
      });
      if (!registered) {
        throw new ConflictException('Email is already taken', {
          errorCode: 'email_taken',
        });
      }
      await addMember(tx, invitation, registered.id);
      return registered;
    });
    // After the commit, like AuthService: a session for an account that a
    // rollback removed would be worse than no session. A known limit, kept
    // simple: if signIn fails, the answer is an error although the account
    // and the membership exist and the link is used up (404). The frontend
    // then sends the user to sign in (the endpoint's description says so).
    await this.signInService.signIn(user.id, { method: 'password' });
    return user;
  }

  /** Accept by id or by token: the invitation is gone, the user is a member. */
  private async join(
    user: PublicUser,
    where: SQL | undefined,
  ): Promise<Workspace> {
    const { workspace, invitationId, notificationId } =
      await this.db.transaction(async (tx) => {
        const invitation = await takeInvitation(tx, where);
        // The throw rolls the DELETE back: the invitation stays for its owner.
        if (invitation.email !== user.email) {
          throw new ForbiddenException('The invitation is for another email', {
            errorCode: 'invitation_email_mismatch',
          });
        }
        await addMember(tx, invitation, user.id);
        return {
          workspace: { ...invitation.workspace, role: invitation.role },
          invitationId: invitation.id,
          notificationId: invitation.notificationId,
        };
      });
    // After the commit: someone removed before and invited again gets the
    // messages of their old direct conversations on open sockets at once,
    // without reconnecting (ADR-0019).
    // Always signal the other tabs, even when the invitation was created
    // before the email was verified and has no notification row.
    this.realtime.emitNotificationChanged(user.id, {
      kind: 'removed',
      type: 'workspace_invitation',
      notificationId: notificationId ?? null,
      invitationId,
    });
    await this.conversations.joinWorkspaceRooms(user.id, workspace.id);
    return workspace;
  }

  /**
   * Sends the email with the link and stores what happened. Never throws on a
   * failed email (ADR-0015): the invitation exists, and the answer says
   * `failed`, so the Owner or an Admin re-sends.
   */
  private async sendEmail(
    invitation: InvitationRow,
    token: string,
    inviterName: string,
    workspaceName: string,
  ): Promise<WorkspaceInvitation> {
    let emailStatus: InvitationEmailStatus = 'sent';
    try {
      await this.mail.send(
        invitationEmail({
          to: invitation.email,
          inviterName,
          workspaceName,
          role: invitation.role,
          link: invitationLink(
            this.config.get('CORS_ORIGIN', { infer: true }),
            token,
          ),
        }),
      );
    } catch (error) {
      emailStatus = 'failed';
      // The id, never the link, token or address (apps/api AGENTS.md).
      this.logger.error(
        `Could not send invitation ${invitation.id}: ${describeMailError(error)}`,
      );
    }
    try {
      // Only while the token is still ours: a re-send that issued a new one
      // meanwhile owns the status now, and ours would overwrite its result.
      await this.db
        .update(invitations)
        .set({ emailStatus })
        .where(
          and(
            eq(invitations.id, invitation.id),
            eq(invitations.tokenHash, hashInvitationToken(token)),
          ),
        );
    } catch {
      // Still the answer with the status (ADR-0015): the invitation exists and
      // the email may be sent already, so a 500 would only make the Admin
      // retry into 409 `invitation_pending`. The row keeps `sending`, and a
      // re-send after the pause fixes it. The id only: a database error may
      // quote the row's values.
      this.logger.error(
        `Could not store the email status of invitation ${invitation.id}`,
      );
    }
    return toWorkspaceInvitation({ ...invitation, emailStatus });
  }
}

/**
 * Deletes the invitation that `where` finds and returns it with its locked
 * workspace; 404 when there is none. The workspace is locked before the
 * invitation row (the order of workspace-locks.ts), so it is read once without
 * a lock first, to know which workspace it is. If it was cancelled, re-sent
 * or accepted in another tab in between, the DELETE finds nothing: 404.
 */
async function takeInvitation(tx: Transaction, where: SQL | undefined) {
  const [found] = await tx
    .select({ id: invitations.id, workspaceId: invitations.workspaceId })
    .from(invitations)
    .where(where);
  if (!found) throw invitationNotFound();
  const workspace = await lockWorkspace(tx, found.workspaceId);
  // Deleting the invitation cascades its notification; remember its id for
  // the post-commit `notification:changed` event.
  const [notification] = await tx
    .select({ id: notifications.id })
    .from(notifications)
    .where(eq(notifications.invitationId, found.id));
  const [invitation] = await tx
    .delete(invitations)
    .where(and(where, eq(invitations.workspaceId, found.workspaceId)))
    .returning({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
    });
  // No workspace: it was deleted, and its invitations with it.
  if (!workspace || !invitation) throw invitationNotFound();
  return {
    workspace,
    ...invitation,
    notificationId: notification?.id ?? null,
  };
}

async function addMember(
  tx: Transaction,
  invitation: Awaited<ReturnType<typeof takeInvitation>>,
  userId: string,
) {
  await tx.insert(workspaceMembers).values({
    workspaceId: invitation.workspace.id,
    userId,
    role: invitation.role,
  });
}

function inWorkspace(workspaceId: string, invitationId: string) {
  return and(
    eq(invitations.workspaceId, workspaceId),
    eq(invitations.id, invitationId),
  );
}

// The database gives a Date; the contract has an ISO string.
function toWorkspaceInvitation(row: InvitationRow): WorkspaceInvitation {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

function memberForbidden() {
  return new ForbiddenException('Only the Owner and Admins manage invitations');
}

// One answer for "no such invitation", "not yours" and "not pending any more".
function invitationNotFound() {
  return new NotFoundException('Invitation not found');
}

// Nest has no class for 429; createBody gives the usual
// `{ statusCode, message, error }`.
function tooSoon() {
  return new HttpException(
    HttpException.createBody(
      `Wait ${INVITATION_RESEND_COOLDOWN_SECONDS} seconds between emails`,
      'Too Many Requests',
      HttpStatus.TOO_MANY_REQUESTS,
    ),
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
