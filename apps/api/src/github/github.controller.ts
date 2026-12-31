import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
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
import { z } from 'zod';
import {
  BadRequestResponseSchema,
  ErrorResponseSchema,
} from '../common/error.schema.js';
import { PROJECT_NOT_FOUND } from '../projects/api-descriptions.js';
import { ProjectIdSchema } from '../projects/projects.schema.js';
import type { PublicUser } from '../users/users.service.js';
import {
  BAD_ID,
  BAD_REQUEST,
  CROSS_ORIGIN_REFUSED,
  UNAUTHORIZED,
} from '../workspaces/api-descriptions.js';
import { WorkspaceIdSchema } from '../workspaces/workspaces.schema.js';
import {
  GITHUB_AUTHORIZATION_REQUIRED,
  GITHUB_CONNECTION_CONFLICT,
  GITHUB_CONNECTION_NOT_FOUND,
  GITHUB_INSTALLATION_ACCESS_DENIED,
  GITHUB_NOT_CONFIGURED,
  GITHUB_PROJECT_NOT_ADMIN,
  GITHUB_UNAVAILABLE,
} from './api-descriptions.js';
import {
  CreateGithubConnectionRequestSchema,
  GithubConnectionSchema,
  GithubInstallationIdSchema,
  GithubInstallationSchema,
  GithubRepositorySchema,
  GithubSettingsSchema,
  RemoveGithubConnectionQuerySchema,
  UpdateGithubConnectionRequestSchema,
  type CreateGithubConnectionRequest,
  type GithubConnection,
  type GithubInstallation,
  type GithubRepository,
  type GithubSettings,
  type RemoveGithubConnectionQuery,
  type UpdateGithubConnectionRequest,
} from './github.schema.js';
import { GithubConnectionsService } from './github-connections.service.js';

// Contract KAN-139, decisions ADR-0027. Only Project Admin manages the project's
// GitHub connection; a Developer gets 403 and a non-member 404. Every endpoint
// validates its input and answers 501 until the implementation lands.
@Controller('workspaces/:id/projects/:projectId/github')
export class GithubController {
  constructor(private readonly connections: GithubConnectionsService) {}

  @Get()
  @ApiOkResponse({
    standardSchema: GithubSettingsSchema,
    description:
      'Project GitHub settings for a Project Admin. `configured` is false when the server lacks the GitHub App settings (`installUrl` is then `null`). `viewer.githubLogin` is the current user’s linked GitHub login when stored tokens are usable, otherwise `null`; `viewer.githubLinked` stays `true` while the link exists even if tokens are invalid or cleared. `connection` is `null` until a repository is connected.',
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
    description: GITHUB_PROJECT_NOT_ADMIN,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  findSettings(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
  ): Promise<GithubSettings> {
    return this.connections.findSettings(user.id, id, projectId);
  }

  @Get('installations')
  @ApiOkResponse({
    standardSchema: z.array(GithubInstallationSchema),
    description:
      'GitHub App installations the current user can access through their linked GitHub token, so the UI can choose an installation without copying its id from the Setup URL. Only a Project Admin.',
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
    description: `${GITHUB_PROJECT_NOT_ADMIN} Or: ${GITHUB_AUTHORIZATION_REQUIRED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: PROJECT_NOT_FOUND,
  })
  @ApiServiceUnavailableResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_NOT_CONFIGURED} Or: ${GITHUB_UNAVAILABLE}`,
  })
  listInstallations(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
  ): Promise<GithubInstallation[]> {
    return this.connections.listInstallations(user.id, id, projectId);
  }

  @Get('installations/:installationId/repositories')
  @ApiOkResponse({
    standardSchema: z.array(GithubRepositorySchema),
    description:
      'Repositories of the GitHub App installation accessible to the current user through their GitHub token. The `installationId` from the setup URL is verified with GitHub, not trusted as is. Only a Project Admin.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`installationId\` is not a positive decimal GitHub id.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_PROJECT_NOT_ADMIN} Or: ${GITHUB_AUTHORIZATION_REQUIRED} Or: ${GITHUB_INSTALLATION_ACCESS_DENIED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${PROJECT_NOT_FOUND} Also: no installation with this id is accessible to the current user through this GitHub App: \`errorCode: github_installation_not_found\`.`,
  })
  @ApiServiceUnavailableResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_NOT_CONFIGURED} Or: ${GITHUB_UNAVAILABLE}`,
  })
  listInstallationRepositories(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Param('installationId', { schema: GithubInstallationIdSchema })
    installationId: string,
  ): Promise<GithubRepository[]> {
    return this.connections.listInstallationRepositories(
      user.id,
      id,
      projectId,
      installationId,
    );
  }

  @Post('connection')
  @ApiCreatedResponse({
    standardSchema: GithubConnectionSchema,
    description:
      'The repository is connected and the channel and auto-transitions are saved. The repository is read from GitHub by the verified installation; one repository can be connected to only one project. Omitted auto-transition fields use the defaults: an existing column named «На проверке» for opened, «Готово» for merged, and no change for closed without merge; a missing or renamed column leaves that rule as no change.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`channelId\` is not a channel of this project, or an auto-transition status is not a status of this project.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_PROJECT_NOT_ADMIN} Or: ${GITHUB_AUTHORIZATION_REQUIRED} Or: ${GITHUB_INSTALLATION_ACCESS_DENIED} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: `${PROJECT_NOT_FOUND} Also: the installation is not accessible to the current user with this GitHub App (\`errorCode: github_installation_not_found\`), or the repository is not in the installation or not accessible (\`errorCode: github_repository_not_found\`).`,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description:
      'The project already has a connected repository: `errorCode: github_already_connected`. Or another project has this repository: `errorCode: github_repository_taken`.',
  })
  @ApiServiceUnavailableResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_NOT_CONFIGURED} Or: ${GITHUB_UNAVAILABLE}`,
  })
  createConnection(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: CreateGithubConnectionRequestSchema })
    body: CreateGithubConnectionRequest,
  ): Promise<GithubConnection> {
    return this.connections.createConnection(user.id, id, projectId, body);
  }

  @Patch('connection')
  @ApiOkResponse({
    standardSchema: GithubConnectionSchema,
    description:
      'The channel and/or auto-transitions are changed and `version` is incremented. Absent fields keep their value; `null` for a status disables that transition. The repository itself is changed only by disconnecting and connecting another one. `expectedConnectionId` and `expectedVersion` must match the connection loaded by the client; otherwise the request is refused with 409 `github_connection_conflict` and nothing is changed.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_REQUEST} ${BAD_ID} Also: \`expectedConnectionId\` is not a UUID, \`expectedVersion\` is not a positive integer, neither \`channelId\` nor an auto-transition field is given, \`channelId\` is not a channel of this project, or a status is not a status of this project.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_PROJECT_NOT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: GITHUB_CONNECTION_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: GITHUB_CONNECTION_CONFLICT,
  })
  updateConnection(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Body({ schema: UpdateGithubConnectionRequestSchema })
    body: UpdateGithubConnectionRequest,
  ): Promise<GithubConnection> {
    return this.connections.updateConnection(user.id, id, projectId, body);
  }

  @Delete('connection')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description:
      'The repository is disconnected. Stored pull request data and task-PR links of this project are deleted with it; already posted channel messages and task history stay. `expectedConnectionId` and `expectedVersion` must match the connection confirmed by the user; otherwise the request is refused with 409 `github_connection_conflict` and nothing is deleted.',
  })
  @ApiBadRequestResponse({
    standardSchema: BadRequestResponseSchema,
    description: `${BAD_ID} Also: \`expectedConnectionId\` is not a UUID or \`expectedVersion\` is not a positive integer.`,
  })
  @ApiUnauthorizedResponse({
    standardSchema: ErrorResponseSchema,
    description: UNAUTHORIZED,
  })
  @ApiForbiddenResponse({
    standardSchema: ErrorResponseSchema,
    description: `${GITHUB_PROJECT_NOT_ADMIN} Or: ${CROSS_ORIGIN_REFUSED}`,
  })
  @ApiNotFoundResponse({
    standardSchema: ErrorResponseSchema,
    description: GITHUB_CONNECTION_NOT_FOUND,
  })
  @ApiConflictResponse({
    standardSchema: ErrorResponseSchema,
    description: GITHUB_CONNECTION_CONFLICT,
  })
  removeConnection(
    @CurrentUser() user: PublicUser,
    @Param('id', { schema: WorkspaceIdSchema }) id: string,
    @Param('projectId', { schema: ProjectIdSchema }) projectId: string,
    @Query({ schema: RemoveGithubConnectionQuerySchema })
    query: RemoveGithubConnectionQuery,
  ): Promise<void> {
    return this.connections.removeConnection(user.id, id, projectId, query);
  }
}
