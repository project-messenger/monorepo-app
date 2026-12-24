import { PROJECT_NOT_FOUND } from '../projects/api-descriptions.js';

// Response descriptions shared by the GitHub controllers (ADR-0027). The
// common texts (CSRF, 400, 401, project not found) come from
// src/workspaces/api-descriptions.ts and src/projects/api-descriptions.ts.

export const GITHUB_PROJECT_NOT_ADMIN =
  'The current user is not a Project Admin of this project: a Developer. A workspace Owner or Admin who has not joined the project gets 404.';

export const GITHUB_TASK_NOT_FOUND = `${PROJECT_NOT_FOUND} Also: no such task in this project.`;

export const GITHUB_NOT_CONFIGURED =
  'The GitHub App is not configured on the server: `errorCode: github_not_configured`.';

export const GITHUB_UNAVAILABLE =
  'GitHub API is unreachable, timed out or rate-limited: `errorCode: github_unavailable`. Retry later.';

export const GITHUB_AUTHORIZATION_REQUIRED =
  'The current user has no linked GitHub account, or its token cannot be refreshed: `errorCode: github_authorization_required`. Connect GitHub and retry.';

export const GITHUB_INSTALLATION_ACCESS_DENIED =
  'GitHub refused the current user’s GitHub account access to this installation: `errorCode: github_installation_access_denied`. Check the GitHub App installation access.';

export const GITHUB_ACCESS_DENIED =
  'The current user’s GitHub account cannot read the private repository: `errorCode: github_repository_access_denied`.';

export const GITHUB_CONNECTION_NOT_FOUND = `${PROJECT_NOT_FOUND} Also: the project has no connected GitHub repository: \`errorCode: github_not_connected\`.`;

export const GITHUB_CONNECTION_CONFLICT =
  'The connection was replaced or its settings changed since the client loaded them (`expectedConnectionId` or `expectedVersion` does not match): `errorCode: github_connection_conflict`. Nothing was changed; reload settings and retry.';
