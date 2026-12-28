import { z } from 'zod';

/**
 * Machine-readable reasons for an error. The frontend decides by the code what
 * to show and keeps the user-facing (Russian) texts itself; `message` is for
 * developers and logs. Nest 12 puts the code in the body as `errorCode`:
 * `throw new ConflictException('Email is already taken', { errorCode: 'email_taken' })`.
 * A new code goes here, so it reaches the OpenAPI document and the Orval types.
 */
export const ErrorCodeSchema = z
  .enum([
    // 400: the body failed validation; details in `errors`.
    'validation_failed',
    // 409 on registering by an invitation link (KAN-79): the email has an
    // account already. Form registration never answers it (ADR-0017).
    'email_taken',
    // 401 on login and verify-email: wrong email or password (one code for both).
    'invalid_credentials',
    // 403 on login: the password is right, but the email code was never
    // entered. A new code is on its way (ADR-0017).
    'email_not_verified',
    // 400 on verify-email: wrong code, attempts remain.
    'invalid_code',
    // 400 on verify-email: no live code (expired or out of attempts); ask for a new one.
    'code_expired',
    // 401 from @nestjs/authentication: no live session. No cookie, or one that
    // is unknown, expired or ended: the package doesn't tell them apart.
    'missing_credentials',
    // 409 on invite: the email belongs to a member of the workspace already.
    'already_member',
    // 409 on invite: this email already has a pending invitation to the workspace.
    'invitation_pending',
    // 409 on leave: the Owner must transfer ownership or delete the workspace first.
    'owner_cannot_leave',
    // 403 on accepting by the email link: the invitation is for another email
    // than the signed-in account's.
    'invitation_email_mismatch',
    // 409 on adding a project member: the user is in the project already.
    'already_project_member',
    // 409 on creating or renaming a project: another project of the workspace
    // has this key (KAN-122).
    'project_key_taken',
    // 409 on renaming a project: the project has tasks already, so its key is
    // immutable (KAN-122).
    'project_key_locked',
    // 409 on editing an archived task or its checklist: restore it first.
    'task_archived',
    // 409 on creating or renaming a board column: another column of the
    // project has this name (in any case) (KAN-121).
    'column_name_taken',
    // 409 on deleting a board column: it still has tasks, active or archived
    // (KAN-121).
    'column_not_empty',
    // 409 on deleting a board column: a project always keeps at least one
    // column (KAN-121). Checked before `column_not_empty`.
    'last_column',
    // 409 on creating a channel: a channel with this name (in any case) is
    // already in the project, public or private.
    'channel_name_taken',
    // 409 on adding a channel member: the user is in the channel already.
    'already_channel_member',
    // 409 on adding a group member: the user is in the group already.
    'already_group_member',
    // 409 on adding a group member: the group already has 100 participants.
    'group_member_limit',
    // 400 on reset-password: the link does not work. It is unknown, used,
    // expired, replaced by a newer one, or the password changed since it was
    // sent. The package doesn't tell these apart. Ask for a new link.
    'invalid_reset_token',
    // 429 on a rate-limited public auth route (KAN-124): too many requests
    // from this IP or for this IP and email in the current fixed window.
    // Retry after `Retry-After` seconds; the X-RateLimit-* headers describe
    // the counter that ran out.
    'rate_limited',
    // 503 on GitHub integration endpoints: the GitHub App server settings are
    // missing, so the action cannot call GitHub (ADR-0027).
    'github_not_configured',
    // 503 on GitHub integration endpoints: GitHub API is unreachable, timed
    // out or rate-limited; retry later (ADR-0027).
    'github_unavailable',
    // 403 on actions that need the user's GitHub account (listing installation
    // repositories, connecting a repository, manual PR actions on a private
    // repository): no linked GitHub account or its token cannot be refreshed
    // (ADR-0027). Connect GitHub and retry.
    'github_authorization_required',
    // 403 on manual PR actions for a private repository: the user's GitHub
    // token cannot read this repository (ADR-0027). Task PR details answer 200
    // with `access: repository_access_denied` instead.
    'github_repository_access_denied',
    // 404 on changing/disconnecting the GitHub connection: the project has no
    // connected repository (ADR-0027).
    'github_not_connected',
    // 409 on connecting a repository: this project already has one
    // (ADR-0027).
    'github_already_connected',
    // 409 on connecting a repository: it is connected to another project;
    // one repository may be connected to only one project (ADR-0027).
    'github_repository_taken',
    // 409 on changing/disconnecting the GitHub connection: the expected
    // connection id or version no longer matches, so the connection was
    // replaced or its settings changed (KAN-145, ADR-0027). Nothing is
    // changed; reload settings and retry.
    'github_connection_conflict',
    // 404 on listing installation repositories: no such installation, or it
    // is not accessible to the current user through their GitHub token
    // (ADR-0027).
    'github_installation_not_found',
    // 403 on listing installation repositories or connecting a repository:
    // GitHub refused the current user's GitHub account access to this
    // installation (ADR-0027). An ordinary 403 is not an outage or a rate
    // limit; those stay 503 `github_unavailable`.
    'github_installation_access_denied',
    // 404 on connecting a repository: it is not in the installation or not
    // accessible to the current user (ADR-0027).
    'github_repository_not_found',
    // 404 on manually linking a pull request: GitHub has no such PR in the
    // connected repository (ADR-0027).
    'github_pull_request_not_found',
    // 400 on manually linking a PR: the value is not a GitHub pull request
    // URL of the connected repository (ADR-0027).
    'github_pull_request_url_invalid',
    // 409 on manually linking a PR: it is already linked to this task
    // (ADR-0027).
    'github_pull_request_already_linked',
    // 403 on editing or soft-deleting a message: only its author may do it
    // (KAN-148, KAN-153).
    'message_not_author',
    // 409 on editing a message: it is deleted, system or integration; only a
    // live user message can be edited (KAN-148).
    'message_not_editable',
    // 409 on soft-deleting a message: system and integration messages cannot
    // be deleted through the API (KAN-153). Deleting an already deleted
    // message by its author is an idempotent success.
    'message_not_deletable',
    // 409 on adding or removing a reaction: only a live user message can have
    // reactions; system, integration and deleted messages cannot (KAN-151).
    'message_not_reactable',
    // 409 on listing, pinning or unpinning messages in a self chat: pins are
    // supported in channels, DMs and groups only (KAN-152).
    'pins_not_supported',
    // 409 on pinning or unpinning a message: only a live user or integration
    // message can be pinned; system and deleted messages cannot (KAN-152).
    'message_not_pinnable',
    // 409 on pinning: the conversation already has 100 pinned messages
    // (KAN-152). Repeating a pin that already exists is an idempotent success.
    'message_pin_limit',
  ])
  .meta({ id: 'ErrorCode' });
export type ErrorCode = z.infer<typeof ErrorCodeSchema>;

/**
 * The body of every error response. It is Nest's own shape, so a plain
 * `throw new ConflictException(...)` already answers with it, and so do the
 * errors of `@nestjs/authentication`. `errorCode` is optional: some errors carry
 * none (403 for an untrusted origin, 5xx); the client
 * handles those by `statusCode`.
 */
export const ErrorResponseSchema = z
  .object({
    statusCode: z.number(),
    message: z.string(),
    error: z.string().optional(),
    errorCode: ErrorCodeSchema.optional(),
  })
  .meta({ id: 'ErrorResponse' });
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;

export const FieldErrorSchema = z
  .object({
    /** Dotted path to the field, e.g. `email` or `items.0.name`; `''` for the whole body. */
    path: z.string(),
    /**
     * Why the field is invalid, as Zod names it: `too_small`, `too_big`,
     * `invalid_format`, `invalid_type`, … `custom` when the validator gave none.
     */
    code: z.string(),
    message: z.string(),
  })
  .meta({ id: 'FieldError' });
export type FieldError = z.infer<typeof FieldErrorSchema>;

/** 400 from the validation pipe: one entry per invalid field, so the client can show it next to the input. */
export const ValidationErrorResponseSchema = z
  .object({
    statusCode: z.literal(400),
    message: z.string(),
    error: z.string(),
    errorCode: z.literal('validation_failed'),
    errors: z.array(FieldErrorSchema),
  })
  .meta({ id: 'ValidationErrorResponse' });
export type ValidationErrorResponse = z.infer<
  typeof ValidationErrorResponseSchema
>;

/**
 * Any 400 of an endpoint with a body. The validation pipe answers
 * `ValidationErrorResponse`. A body that is not valid JSON never reaches the
 * pipe: Nest turns the parser's `SyntaxError` into a plain `BadRequestException`,
 * so it comes as `ErrorResponse` with no `errorCode` and no `errors`. Our
 * frontend always sends valid JSON, so that case is a developer error. The client
 * tells the two apart by `errorCode === 'validation_failed' && 'errors' in response`:
 * the `errorCode` check alone does not narrow the type, because
 * `ErrorResponse.errorCode` is any `ErrorCode`, `validation_failed` included.
 */
export const BadRequestResponseSchema = z
  .union([ValidationErrorResponseSchema, ErrorResponseSchema])
  .meta({ id: 'BadRequestResponse' });
export type BadRequestResponse = z.infer<typeof BadRequestResponseSchema>;
