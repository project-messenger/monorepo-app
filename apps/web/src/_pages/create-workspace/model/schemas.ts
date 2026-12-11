import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";

import type { CreateWorkspaceRequest } from "@/shared/api";
import { CreateWorkspaceRequest as CreateWorkspaceRequestSchema } from "@/shared/api/generated/model";
import { workspaceErrorMessage } from "./error-messages";

export const createWorkspaceSchema = CreateWorkspaceRequestSchema.extend({
  name: z.string().trim().pipe(CreateWorkspaceRequestSchema.shape.name),
});

export type CreateWorkspaceFormValues = z.input<typeof createWorkspaceSchema>;

export const createWorkspaceResolver = zodResolver(createWorkspaceSchema, {
  error: workspaceErrorMessage,
});

export type CreateWorkspaceData = CreateWorkspaceRequest;
