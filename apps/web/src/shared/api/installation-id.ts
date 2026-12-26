import { CreateGithubConnectionRequest } from "./generated/model/createGithubConnectionRequest.zod";

/**
 * Trims and validates a GitHub installation id with the same contract check
 * as the connect request before it is used in a URL path or query state.
 */
function normalizeGithubInstallationId(
  value: string | null | undefined,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const result =
    CreateGithubConnectionRequest.shape.installationId.safeParse(trimmed);
  return result.success ? result.data : undefined;
}

export { normalizeGithubInstallationId };
