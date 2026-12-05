import { NOT_FOUND } from '../workspaces/api-descriptions.js';

// Response descriptions shared by the project controllers. The common texts
// (CSRF, 400, 401, a workspace that is not found) come from
// src/workspaces/api-descriptions.ts.

export const PROJECT_NOT_FOUND = `${NOT_FOUND} Also: no such project in this workspace, or the current user is a workspace Member who is not in the project. One answer for all of them, so it does not reveal which projects exist.`;
