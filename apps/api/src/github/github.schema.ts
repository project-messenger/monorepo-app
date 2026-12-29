import { z } from 'zod';
import { idSchema } from '../common/id.schema.js';

const MAX_BIGINT = BigInt('9223372036854775807');

/**
 * A GitHub numeric id as a decimal string: GitHub ids can outgrow JS safe
 * integers and PostgreSQL stores them as `bigint` (ADR-0027). The refinement
 * caps the value at the bigint maximum; the regex does not let non-digits reach
 * `BigInt()`.
 */
export const GithubNumericIdSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine(
    (value) =>
      !/^[0-9]+$/.test(value) ||
      value.length > 19 ||
      BigInt(value) <= MAX_BIGINT,
    { message: 'Too large' },
  )
  .describe(
    'A positive GitHub numeric id as a decimal string, at most 9223372036854775807 (bigint max).',
  );

/** Path parameter `/github/installations/{installationId}/repositories`. */
export const GithubInstallationIdSchema = GithubNumericIdSchema;
/** A repository id in a GitHub App installation. */
export const GithubRepositoryIdSchema = GithubNumericIdSchema;

/** A repository of a GitHub App installation accessible to the current user. */
export const GithubRepositorySchema = z
  .object({
    id: GithubRepositoryIdSchema,
    fullName: z.string().describe('`owner/repo` as GitHub returns it.'),
    isPrivate: z.boolean(),
    defaultBranch: z.string(),
    htmlUrl: z.url(),
  })
  .meta({ id: 'GithubRepository' });
export type GithubRepository = z.infer<typeof GithubRepositorySchema>;

/** A GitHub App installation accessible to the current user. */
export const GithubInstallationSchema = z
  .object({
    id: GithubInstallationIdSchema,
    accountLogin: z
      .string()
      .describe(
        'GitHub account (user or organization) the App is installed on.',
      ),
    accountType: z
      .string()
      .describe(
        'GitHub account type as GitHub returns it, e.g. `User` or `Organization`.',
      ),
  })
  .meta({ id: 'GithubInstallation' });
export type GithubInstallation = z.infer<typeof GithubInstallationSchema>;

/**
 * Automatic transitions of task statuses caused by PR events. A column id of
 * this project, or `null` for "do not change the status" (ADR-0027).
 */
export const GithubAutoTransitionsSchema = z
  .object({
    openedStatusId: idSchema
      .nullable()
      .describe(
        'Column for an opened PR; `null` means do not change the task status.',
      ),
    reopenedStatusId: idSchema
      .nullable()
      .describe(
        'Column for a reopened PR; `null` means do not change the task status.',
      ),
    mergedStatusId: idSchema
      .nullable()
      .describe(
        'Column for a merged PR; `null` means do not change the task status.',
      ),
    closedStatusId: idSchema
      .nullable()
      .describe(
        'Column for a PR closed without merge; `null` means do not change the task status.',
      ),
  })
  .meta({ id: 'GithubAutoTransitions' });
export type GithubAutoTransitions = z.infer<typeof GithubAutoTransitionsSchema>;

/**
 * Fields of auto-transitions to change. Absent fields keep their current
 * value; `null` disables the transition.
 */
export const GithubAutoTransitionsUpdateSchema = z
  .object({
    openedStatusId: idSchema
      .nullable()
      .optional()
      .describe(
        'Column for an opened PR; `null` means do not change the task status.',
      ),
    reopenedStatusId: idSchema
      .nullable()
      .optional()
      .describe(
        'Column for a reopened PR; `null` means do not change the task status.',
      ),
    mergedStatusId: idSchema
      .nullable()
      .optional()
      .describe(
        'Column for a merged PR; `null` means do not change the task status.',
      ),
    closedStatusId: idSchema
      .nullable()
      .optional()
      .describe(
        'Column for a PR closed without merge; `null` means do not change the task status.',
      ),
  })
  .meta({ id: 'GithubAutoTransitionsUpdate' });
export type GithubAutoTransitionsUpdate = z.infer<
  typeof GithubAutoTransitionsUpdateSchema
>;

/** The connected repository of a project and its integration settings. */
export const GithubConnectionSchema = z
  .object({
    id: idSchema.describe(
      'Id of this connection. Pass it as `expectedConnectionId` to PATCH or DELETE so a stale form cannot change or remove a replacement connection.',
    ),
    version: z
      .number()
      .int()
      .min(1)
      .describe(
        'Optimistic concurrency version. Pass it as `expectedVersion` to PATCH or DELETE; the server answers 409 github_connection_conflict if the connection has changed.',
      ),
    repository: GithubRepositorySchema,
    channelId: idSchema,
    autoTransitions: GithubAutoTransitionsSchema,
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'GithubConnection' });
export type GithubConnection = z.infer<typeof GithubConnectionSchema>;

/** The current user's linked GitHub account, as visible to that user only. */
export const GithubViewerSchema = z
  .object({
    githubLogin: z
      .string()
      .nullable()
      .describe(
        'GitHub login linked to the current user when stored GitHub tokens are usable, or `null` when no account is linked or the authorization expired or was revoked.',
      ),
    githubLinked: z
      .boolean()
      .describe(
        'Whether the current user has a GitHub account link, even when stored tokens are invalid or cleared. The UI still offers unlinking such an account.',
      ),
    hasPassword: z
      .boolean()
      .describe(
        'Whether the current user has a password. A GitHub-only account without a password can still unlink GitHub; the UI warns that after signing out the password can be set through email recovery.',
      ),
  })
  .meta({ id: 'GithubViewer' });
export type GithubViewer = z.infer<typeof GithubViewerSchema>;

/**
 * Project GitHub settings for a Project Admin: whether the server has the
 * GitHub App configured, where to start installing it, the current user's
 * linked GitHub account, and the project's connection if there is one.
 */
export const GithubSettingsSchema = z
  .object({
    configured: z.boolean(),
    installUrl: z
      .url()
      .nullable()
      .describe(
        'GitHub App installation URL (`https://github.com/apps/{slug}/installations/new`), or `null` when the app is not configured.',
      ),
    viewer: GithubViewerSchema,
    connection: GithubConnectionSchema.nullable(),
  })
  .meta({ id: 'GithubSettings' });
export type GithubSettings = z.infer<typeof GithubSettingsSchema>;

export const CreateGithubConnectionRequestSchema = z
  .object({
    installationId: GithubInstallationIdSchema,
    repositoryId: GithubRepositoryIdSchema,
    channelId: idSchema.describe(
      'A channel of this project that receives PR notifications.',
    ),
    autoTransitions: GithubAutoTransitionsUpdateSchema.optional().describe(
      'Omitted fields use the defaults: an existing column named «На проверке» for opened and reopened PRs, «Готово» for merged PRs, and no change for closed without merge.',
    ),
  })
  .meta({ id: 'CreateGithubConnectionRequest' });
export type CreateGithubConnectionRequest = z.infer<
  typeof CreateGithubConnectionRequestSchema
>;

export const UpdateGithubConnectionRequestSchema = z
  .object({
    expectedConnectionId: idSchema.describe(
      'Id of the connection the form was loaded for. A replacement connection has another id.',
    ),
    expectedVersion: z
      .number()
      .int()
      .min(1)
      .describe(
        'Version of the connection the form was loaded for. A mismatch answers 409 github_connection_conflict and changes nothing.',
      ),
    channelId: idSchema
      .describe('A channel of this project that receives PR notifications.')
      .optional(),
    autoTransitions: GithubAutoTransitionsUpdateSchema.optional(),
  })
  .refine(
    (body) =>
      body.channelId !== undefined ||
      (body.autoTransitions !== undefined &&
        Object.values(body.autoTransitions).some(
          (value) => value !== undefined,
        )),
    { message: 'Give channelId or at least one auto-transition' },
  )
  .meta({ id: 'UpdateGithubConnectionRequest' });
export type UpdateGithubConnectionRequest = z.infer<
  typeof UpdateGithubConnectionRequestSchema
>;

/**
 * Query of `DELETE .../github/connection`: the connection the user confirmed.
 * No `.meta({ id })`: Swagger expands inline object query schemas into
 * separate query parameters; a `$ref` would hide them from OpenAPI/Orval.
 */
export const RemoveGithubConnectionQuerySchema = z.object({
  expectedConnectionId: idSchema.describe(
    'Id of the connection the confirmation was opened for.',
  ),
  expectedVersion: z.coerce
    .number()
    .int()
    .min(1)
    .describe(
      'Version of the connection the confirmation was opened for. A mismatch answers 409 github_connection_conflict and deletes nothing.',
    ),
});
export type RemoveGithubConnectionQuery = z.infer<
  typeof RemoveGithubConnectionQuerySchema
>;

/** An author of a pull request as shown on its card. */
export const GithubPullRequestAuthorSchema = z
  .object({
    login: z.string(),
    avatarUrl: z.url().nullable(),
  })
  .meta({ id: 'GithubPullRequestAuthor' });
export type GithubPullRequestAuthor = z.infer<
  typeof GithubPullRequestAuthorSchema
>;

export const GithubChecksStateSchema = z
  .enum(['pending', 'success', 'failure', 'neutral'])
  .meta({ id: 'GithubChecksState' });
export type GithubChecksState = z.infer<typeof GithubChecksStateSchema>;

/**
 * Aggregated CI state for the pull request's current head commit. It is
 * `null` when no checks have been reported yet.
 */
export const GithubPullRequestChecksSchema = z
  .object({
    state: GithubChecksStateSchema,
    total: z.number().int().min(0),
    passed: z.number().int().min(0),
    failed: z.number().int().min(0),
    pending: z.number().int().min(0),
    updatedAt: z.iso.datetime(),
  })
  .meta({ id: 'GithubPullRequestChecks' });
export type GithubPullRequestChecks = z.infer<
  typeof GithubPullRequestChecksSchema
>;

export const GithubPullRequestStateSchema = z
  .enum(['open', 'merged', 'closed'])
  .meta({ id: 'GithubPullRequestState' });
export type GithubPullRequestState = z.infer<
  typeof GithubPullRequestStateSchema
>;

/** A pull request of the connected repository as a user may see it. */
export const GithubPullRequestSchema = z
  .object({
    id: z.uuid(),
    repository: GithubRepositorySchema,
    number: z.number().int().min(1),
    title: z.string(),
    url: z.url(),
    author: GithubPullRequestAuthorSchema,
    state: GithubPullRequestStateSchema.describe(
      '`merged` is a closed PR that was merged; `closed` is closed without merge.',
    ),
    isDraft: z.boolean(),
    checks: GithubPullRequestChecksSchema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    mergedAt: z.iso.datetime().nullable(),
    closedAt: z.iso.datetime().nullable(),
  })
  .meta({ id: 'GithubPullRequest' });
export type GithubPullRequest = z.infer<typeof GithubPullRequestSchema>;

/**
 * Why PR details are or are not returned: `not_connected` means the project has
 * no GitHub repository; `github_not_linked` and `repository_access_denied`
 * withhold details of a private repository.
 */
export const GithubPullRequestAccessSchema = z
  .enum([
    'granted',
    'not_connected',
    'github_not_linked',
    'repository_access_denied',
  ])
  .meta({ id: 'GithubPullRequestAccess' });
export type GithubPullRequestAccess = z.infer<
  typeof GithubPullRequestAccessSchema
>;

/** The task's linked pull requests with the access result for this user. */
export const GithubTaskPullRequestsSchema = z
  .object({
    access: GithubPullRequestAccessSchema,
    pullRequests: z
      .array(GithubPullRequestSchema)
      .describe(
        'Empty unless `access` is `granted`; for a private repository details require the current user to have GitHub access.',
      ),
  })
  .meta({ id: 'GithubTaskPullRequests' });
export type GithubTaskPullRequests = z.infer<
  typeof GithubTaskPullRequestsSchema
>;

/** Manual link of a GitHub pull request by its web URL. */
export const LinkGithubPullRequestRequestSchema = z
  .object({
    url: z
      .string()
      .trim()
      .min(1)
      .max(2048)
      .describe(
        'Full GitHub pull request URL, e.g. `https://github.com/owner/repo/pull/123`; it must belong to the connected repository.',
      ),
  })
  .meta({ id: 'LinkGithubPullRequestRequest' });
export type LinkGithubPullRequestRequest = z.infer<
  typeof LinkGithubPullRequestRequestSchema
>;

/** Path parameter `/tasks/{taskId}/pull-requests/{pullRequestId}`. */
export const GithubPullRequestIdSchema = idSchema;
