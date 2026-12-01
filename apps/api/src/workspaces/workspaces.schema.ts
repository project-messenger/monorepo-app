import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';
import { userTextSchema } from '../common/user-text.schema.js';

// The current user's role in a workspace, see docs/permissions.md. One Owner per
// workspace: the creator, until ownership is transferred (KAN-74).
export const WorkspaceRoleSchema = z
  .enum(['owner', 'admin', 'member'])
  .meta({ id: 'WorkspaceRole' });
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

// A workspace as the current user sees it: `role` is their own role, so the
// frontend can show or hide actions without another request. A workspace is
// identified only by `id`: there is no slug (team decision, docs/permissions.md).
export const WorkspaceSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    role: WorkspaceRoleSchema,
  })
  .meta({ id: 'Workspace' });
export type Workspace = z.infer<typeof WorkspaceSchema>;

// Not unique: two teams may both call their workspace "Dev".
const WorkspaceNameSchema = userTextSchema({ min: 1, max: 100 });

export const CreateWorkspaceRequestSchema = z
  .object({ name: WorkspaceNameSchema })
  .meta({ id: 'CreateWorkspaceRequest' });
export type CreateWorkspaceRequest = z.infer<
  typeof CreateWorkspaceRequestSchema
>;

// The name is the only thing a workspace has to edit, so it is required.
export const UpdateWorkspaceRequestSchema = z
  .object({ name: WorkspaceNameSchema })
  .meta({ id: 'UpdateWorkspaceRequest' });
export type UpdateWorkspaceRequest = z.infer<
  typeof UpdateWorkspaceRequestSchema
>;

// Path parameter `/workspaces/{id}`. A malformed id gets 400, not a database error.
export const WorkspaceIdSchema = idSchema;
