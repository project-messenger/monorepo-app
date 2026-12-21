import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';
import { RegisterRequestSchema } from '../auth/auth.schema.js';
import { AssignableWorkspaceRoleSchema } from './members.schema.js';

// The same email rule as registration (trim → NFC → lower case): an invitation
// must match the account email exactly, so ` Ann@Example.com ` and
// `ann@example.com` have to be one address.
const email = RegisterRequestSchema.shape.email;

export const CreateInvitationRequestSchema = z
  .object({
    email,
    // Only the Owner may invite with `admin`; an Admin invites with `member` only.
    role: AssignableWorkspaceRoleSchema,
  })
  .meta({ id: 'CreateInvitationRequest' });
export type CreateInvitationRequest = z.infer<
  typeof CreateInvitationRequestSchema
>;

// What happened to the email with the link (ADR-0015). It is separate from the
// invitation's own state: the invitation stays pending whatever the email does.
// `sending`: the attempt has not finished, or the process stopped during it.
// `sent`: the SMTP server accepted the email, which does not prove delivery.
// `failed`: the server was down or refused it; the Owner or an Admin re-sends.
export const InvitationEmailStatusSchema = z
  .enum(['sending', 'sent', 'failed'])
  .meta({ id: 'InvitationEmailStatus' });
export type InvitationEmailStatus = z.infer<typeof InvitationEmailStatusSchema>;

// A pending invitation as the Owner and Admins of the workspace see it. Only
// the email and the role, never the name: the invitation must not reveal whether
// the address already has an account (team decision, KAN-74).
export const WorkspaceInvitationSchema = z
  .object({
    id: z.uuid(),
    email: z.email(),
    role: AssignableWorkspaceRoleSchema,
    emailStatus: InvitationEmailStatusSchema,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'WorkspaceInvitation' });
export type WorkspaceInvitation = z.infer<typeof WorkspaceInvitationSchema>;

// An invitation the current user received: what to show in the banner on the
// create-workspace screen and in the invitations tab of the settings.
export const IncomingInvitationSchema = z
  .object({
    id: z.uuid(),
    workspace: z.object({ id: z.uuid(), name: z.string() }),
    role: AssignableWorkspaceRoleSchema,
    createdAt: z.iso.datetime(),
  })
  .meta({ id: 'IncomingInvitation' });
export type IncomingInvitation = z.infer<typeof IncomingInvitationSchema>;

// What the page behind the email link shows before the person signs in or
// registers. `email` fills the registration form and cannot be changed there.
// `hasAccount` tells the page whether to offer sign-in or registration; it
// reveals nothing new to the token holder, because registering with that email
// would answer `email_taken` anyway.
export const InvitationPreviewSchema = z
  .object({
    email: z.email(),
    role: AssignableWorkspaceRoleSchema,
    workspaceId: z.uuid(),
    workspaceName: z.string(),
    hasAccount: z.boolean(),
  })
  .meta({ id: 'InvitationPreview' });
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;

// Registration from the email link: no email field, it comes from the
// invitation and counts as verified, because only the mailbox owner has the link.
// Name and password follow the same rules as in RegisterRequest.
export const RegisterByInvitationRequestSchema = RegisterRequestSchema.pick({
  name: true,
  password: true,
}).meta({ id: 'RegisterByInvitationRequest' });
export type RegisterByInvitationRequest = z.infer<
  typeof RegisterByInvitationRequestSchema
>;

// Path parameters.
export const InvitationIdSchema = idSchema;
// The token from the email link. The server generates it and stores only its
// hash, like session tokens. Re-sending the email issues a new token, and the
// old link stops working. The format is base64url (RFC 4648, section 5:
// A-Z, a-z, 0-9, `-`, `_`, no `=` padding): the client puts the token into the
// path without encoding it, so `/`, `?` or `#` would change or cut the URL.
// The length has sane bounds, so the implementation can choose it.
export const InvitationTokenSchema = z
  .string()
  .min(16)
  .max(256)
  .regex(/^[A-Za-z0-9_-]+$/, 'The token must be base64url without padding');
