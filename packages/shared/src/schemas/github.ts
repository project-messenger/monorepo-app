import { z } from "zod";

/**
 * WebSocket event when pull requests linked to tasks changed (ADR-0027).
 * The event carries no PR details: the client refetches the task's PRs over
 * HTTP, where access to a private repository is checked for the current user.
 */
export const GithubPullRequestsUpdatedPayloadSchema = z
  .object({
    taskIds: z.array(z.uuid()).min(1),
  })
  .meta({ id: "GithubPullRequestsUpdatedPayload" });
export type GithubPullRequestsUpdatedPayload = z.infer<
  typeof GithubPullRequestsUpdatedPayloadSchema
>;
