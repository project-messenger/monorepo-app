import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';
import { userTextSchema } from '../common/user-text.schema.js';

// A role inside one project, see docs/permissions.md, section 2. It does not
// change the user's role in the workspace.
export const ProjectRoleSchema = z
  .enum(['project_admin', 'developer'])
  .meta({ id: 'ProjectRole' });
export type ProjectRole = z.infer<typeof ProjectRoleSchema>;

// A project's human-readable key (KAN-122): 2–10 characters A–Z and 0–9,
// starting with a letter. The input is trimmed and upper-cased, so `abc` and
// ` ABC ` are the same key. Unique in a workspace case-insensitively.
export const ProjectKeySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9]{1,9}$/, {
    message: 'Use 2–10 characters A–Z and 0–9, starting with a letter',
  });
export type ProjectKey = z.infer<typeof ProjectKeySchema>;

// A project as the current user sees it. `role` is their own role in the
// project, so the frontend can show or hide actions without another request.
// It is `null` when a workspace Owner or Admin sees a project they have not
// joined: they see every project of the workspace, but act in it only after
// adding themselves (docs/permissions.md, section 3).
export const ProjectSchema = z
  .object({
    id: z.uuid(),
    key: z.string(),
    name: z.string(),
    // `''` when the project has no description.
    description: z.string(),
    role: ProjectRoleSchema.nullable(),
  })
  .meta({ id: 'Project' });
export type Project = z.infer<typeof ProjectSchema>;

// A member of a project as other project members see them.
export const ProjectMemberSchema = z
  .object({
    userId: z.uuid(),
    name: z.string(),
    email: z.email(),
    role: ProjectRoleSchema,
    // When the user became a member: created the project or was added.
    joinedAt: z.iso.datetime(),
  })
  .meta({ id: 'ProjectMember' });
export type ProjectMember = z.infer<typeof ProjectMemberSchema>;

// Not unique, like a workspace name: one workspace may have two "Backend".
const ProjectNameSchema = userTextSchema({ min: 1, max: 100 });
// Empty is allowed: it clears the description on update.
const ProjectDescriptionSchema = userTextSchema({ min: 0, max: 1000 });

export const AddProjectMemberRequestSchema = z
  .object({
    // A member of the same workspace.
    userId: idSchema,
    role: ProjectRoleSchema,
  })
  .meta({ id: 'AddProjectMemberRequest' });
export type AddProjectMemberRequest = z.infer<
  typeof AddProjectMemberRequestSchema
>;

export const CreateProjectRequestSchema = z
  .object({
    // The project key, e.g. `ABC`; required on create and upper-cased.
    key: ProjectKeySchema,
    name: ProjectNameSchema,
    description: ProjectDescriptionSchema.optional(),
    // Members to add in the same request, besides the creator: the creator
    // always becomes Project Admin and must not be in this list. The same
    // rules as for adding one member apply to each.
    members: z
      .array(AddProjectMemberRequestSchema)
      .max(100)
      .refine(
        (members) =>
          new Set(members.map((member) => member.userId)).size ===
          members.length,
        { message: 'Each user may be listed only once' },
      )
      .optional(),
  })
  .meta({ id: 'CreateProjectRequest' });
export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;

export const UpdateProjectRequestSchema = z
  .object({
    key: ProjectKeySchema.optional(),
    name: ProjectNameSchema.optional(),
    description: ProjectDescriptionSchema.optional(),
  })
  .refine(
    (body) =>
      body.key !== undefined ||
      body.name !== undefined ||
      body.description !== undefined,
    { message: 'Give key, name, description or several of them' },
  )
  .meta({ id: 'UpdateProjectRequest' });
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequestSchema>;

export const UpdateProjectMemberRoleRequestSchema = z
  .object({ role: ProjectRoleSchema })
  .meta({ id: 'UpdateProjectMemberRoleRequest' });
export type UpdateProjectMemberRoleRequest = z.infer<
  typeof UpdateProjectMemberRoleRequestSchema
>;

// Path parameter `/projects/{projectId}`.
export const ProjectIdSchema = idSchema;
