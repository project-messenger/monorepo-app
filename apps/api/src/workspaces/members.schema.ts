import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';
import { WorkspaceRoleSchema } from './workspaces.schema.js';

// A member of a workspace as other members see them: "Просмотр профилей
// участников" is allowed to every role (docs/permissions.md), so the list is
// the same for Owner, Admin and Member.
export const WorkspaceMemberSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    email: z.email(),
    role: WorkspaceRoleSchema,
    // When the user became a member: created the workspace or accepted an invitation.
    joinedAt: z.iso.datetime(),
  })
  .meta({ id: 'WorkspaceMember' });
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

// The roles that can be given to someone. `owner` is not here: there is one
// Owner, and the role moves only by transferring ownership.
export const AssignableWorkspaceRoleSchema = z
  .enum(['admin', 'member'])
  .meta({ id: 'AssignableWorkspaceRole' });
export type AssignableWorkspaceRole = z.infer<
  typeof AssignableWorkspaceRoleSchema
>;

export const UpdateMemberRoleRequestSchema = z
  .object({ role: AssignableWorkspaceRoleSchema })
  .meta({ id: 'UpdateMemberRoleRequest' });
export type UpdateMemberRoleRequest = z.infer<
  typeof UpdateMemberRoleRequestSchema
>;

export const TransferOwnershipRequestSchema = z
  .object({
    // The member who becomes the Owner. The current Owner becomes a Member.
    userId: idSchema,
  })
  .meta({ id: 'TransferOwnershipRequest' });
export type TransferOwnershipRequest = z.infer<
  typeof TransferOwnershipRequestSchema
>;

// Path parameter `/members/{userId}`.
export const UserIdSchema = idSchema;
