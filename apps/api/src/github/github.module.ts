import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ProjectRoomsModule } from '../realtime/project-rooms.module.js';
import { GithubAccountLinkService } from './github-account-link.service.js';
import { GithubAppClient } from './github-app.client.js';
import { GithubAuthLinkController } from './github-auth-link.controller.js';
import { GithubConnectionsService } from './github-connections.service.js';
import { GithubIntegrationConfig } from './github-integration.config.js';
import { GithubRepositoryAccessService } from './github-repository-access.service.js';
import { GithubTaskPullRequestsController } from './github-task-pull-requests.controller.js';
import { GithubTaskPullRequestsService } from './github-task-pull-requests.service.js';
import { GithubWebhookController } from './github-webhook.controller.js';
import { GithubWebhooksService } from './github-webhooks.service.js';
import { GithubController } from './github.controller.js';

@Module({
  imports: [AuthModule, ProjectRoomsModule],
  controllers: [
    GithubController,
    GithubTaskPullRequestsController,
    GithubAuthLinkController,
    GithubWebhookController,
  ],
  providers: [
    GithubIntegrationConfig,
    GithubAppClient,
    GithubConnectionsService,
    GithubRepositoryAccessService,
    GithubAccountLinkService,
    GithubTaskPullRequestsService,
    GithubWebhooksService,
  ],
  exports: [GithubAppClient, GithubRepositoryAccessService],
})
export class GithubModule {}
