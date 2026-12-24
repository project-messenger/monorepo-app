import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { ProjectRoomsModule } from '../realtime/project-rooms.module.js';
import { RealtimeRoomsModule } from '../realtime/realtime-rooms.js';
import { GithubAccountLinkService } from './github-account-link.service.js';
import { GithubApiClient } from './github-api.client.js';
import { GithubAppClient } from './github-app.client.js';
import { GithubAuthLinkController } from './github-auth-link.controller.js';
import { GithubConnectionsService } from './github-connections.service.js';
import { GithubIntegrationConfig } from './github-integration.config.js';
import { GithubNotificationsService } from './github-notifications.service.js';
import { GithubRepositoryAccessService } from './github-repository-access.service.js';
import { GithubTaskPullRequestsController } from './github-task-pull-requests.controller.js';
import { GithubTaskPullRequestsService } from './github-task-pull-requests.service.js';
import { GithubWebhookController } from './github-webhook.controller.js';
import { GithubWebhooksService } from './github-webhooks.service.js';
import { GithubController } from './github.controller.js';

@Module({
  imports: [
    AuthModule,
    ConversationsModule,
    ProjectRoomsModule,
    RealtimeRoomsModule,
  ],
  controllers: [
    GithubController,
    GithubTaskPullRequestsController,
    GithubAuthLinkController,
    GithubWebhookController,
  ],
  providers: [
    GithubIntegrationConfig,
    GithubApiClient,
    GithubAppClient,
    GithubConnectionsService,
    GithubRepositoryAccessService,
    GithubAccountLinkService,
    GithubTaskPullRequestsService,
    GithubNotificationsService,
    GithubWebhooksService,
  ],
  exports: [GithubAppClient, GithubRepositoryAccessService],
})
export class GithubModule {}
