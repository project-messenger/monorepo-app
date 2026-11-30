// Response descriptions shared by the workspace controllers. The texts for
// CSRF and 400 are the same as in src/auth/auth.controller.ts, see the comments
// there.

export const CROSS_ORIGIN_REFUSED =
  'The request came from an untrusted origin (not CORS_ORIGIN). Not a user error: the frontend address is misconfigured, or it is a CSRF attempt.';

export const BAD_REQUEST =
  'Invalid fields: `ValidationErrorResponse` with `errorCode: validation_failed` and `errors`. A body that is not valid JSON: `ErrorResponse` without `errorCode`.';

export const BAD_ID =
  'An id in the path is not a UUID: `ValidationErrorResponse` with `errorCode: validation_failed`.';

export const NOT_FOUND =
  'No such workspace, or the current user is not a member. One answer for both, so it does not reveal which workspaces exist.';

export const UNAUTHORIZED =
  'No session cookie: `errorCode: missing_credentials`. The session has expired or was ended: no `errorCode`.';
