import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import { ProjectIdSchema } from '../projects/projects.schema.js';
import { TaskIdSchema } from '../tasks/tasks.schema.js';
import type { PublicUser } from '../users/users.service.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import {
  GITHUB_ACCESS_DENIED,
  GITHUB_AUTHORIZATION_REQUIRED,
  GITHUB_NOT_CONFIGURED,
  GITHUB_TASK_NOT_FOUND,
  GITHUB_UNAVAILABLE,
} from './api-descriptions.js';
import {
  GithubPullRequestIdSchema,
  GithubPullRequestSchema,
  GithubTaskPullRequestsSchema,
  LinkGithubPullRequestRequestSchema,
  type GithubPullRequest,
  type GithubTaskPullRequests,
  type LinkGithubPullRequestRequest,
} from './github.schema.js';
import { GithubTaskPullRequestsService } from './github-task-pull-requests.service.js';

const TASK_ARCHIVED =
  'The task is archived: restore it before linking or unlinking a pull request (`errorCode: task_archived`).';

const LINK_PR_FORBIDDEN = `${GITHUB_AUTHORIZATION_REQUIRED} Or: ${GITHUB_ACCESS_DENIED} (a private repository). Or: ${CROSS_ORIGIN_REFUSED}`;

// Contract KAN-139, decisions ADR-0027. Task PRs are available to every project
// member; details of a private repository require GitHub access of the current
// user. Every endpoint validates its input and answers 501 until implemented.
@Controller('workspaces/:id/projects/:projectId/tasks/:taskId/pull-requests')
export class GithubTaskPullRequestsController {
  constructor(private readonly pullRequests: GithubTaskPullRequestsService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: GithubTaskPullRequestsSchema,
    description:
      'Pull requests linked to the task, oldest first, and the access result for the current user. For a public repository details are visible to every project member (`access: granted`). For a private repository the server checks the current user’s GitHub token against the repository: without a linked account it returns `github_not_linked`, without repository access `repository_access_denied`, and in both cases `pullRequests` is empty. Without a connected repository `access` is `not_connected`. Only project members; a workspace Owner or Admin outside the project gets 404.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_ID,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: GITHUB_TASK_NOT_FOUND,
  })
  @ApiServiceUnavailableResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_NOT_CONFIGURED} Or: ${GITHUB_UNAVAILABLE} (a private repository check could not be completed; details are not returned on failure).`,
  })
  findForTask(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
  ): Promise<GithubTaskPullRequests> {
    return this.pullRequests.findForTask(user.id, id, projectId, taskId);
  }

  @Post()
  @ApiCreatedResponse({
    standardSchema: GithubPullRequestSchema,
    description:
      'The pull request is linked to the task by its URL. The repository must be the project’s connected repository; the PR is read from GitHub and must be accessible to the current user when the repository is private. Linking an already linked PR answers 409. Available to Project Admin and Developer (editing a task). A manual link also clears an earlier dismissal after unlink.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: the URL is not a GitHub pull request URL of the connected repository (\`errorCode: github_pull_request_url_invalid\`).`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: LINK_PR_FORBIDDEN,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_TASK_NOT_FOUND} Also: the project has no connected repository (\`errorCode: github_not_connected\`), or GitHub has no such PR in the connected repository (\`errorCode: github_pull_request_not_found\`).`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: `${TASK_ARCHIVED} Or the pull request is already linked to this task: \`errorCode: github_pull_request_already_linked\`.`,
  })
  @ApiServiceUnavailableResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_NOT_CONFIGURED} Or: ${GITHUB_UNAVAILABLE}`,
  })
  link(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
    @Body({ schema: LinkGithubPullRequestRequestSchema })
    body: LinkGithubPullRequestRequest,
  ): Promise<GithubPullRequest> {
    return this.pullRequests.link(user.id, id, projectId, taskId, body.url);
  }

  @Delete(':pullRequestId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The pull request is unlinked from the task and remembered as dismissed, so automatic linking does not restore this pair until a manual link is made. Available to Project Admin and Developer. The PR and its history stay in the project.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: BAD_ID,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_AUTHORIZATION_REQUIRED} Or: ${GITHUB_ACCESS_DENIED} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_TASK_NOT_FOUND} Also: the pull request is not linked to this task.`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: TASK_ARCHIVED,
  })
  @ApiServiceUnavailableResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_NOT_CONFIGURED} Or: ${GITHUB_UNAVAILABLE}`,
  })
  unlink(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('taskId', { schema: TaskIdSchema }) taskId: string,
    @Param('pullRequestId', { schema: GithubPullRequestIdSchema })
    pullRequestId: string,
  ): Promise<void> {
    return this.pullRequests.unlink(
      user.id,
      id,
      projectId,
      taskId,
      pullRequestId,
    );
  }
}
