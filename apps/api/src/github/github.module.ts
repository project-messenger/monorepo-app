import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { GithubAccountLinkService } from './github-account-link.service.js';
import { GithubApiClient } from './github-api.client.js';
import { GithubAppClient } from './github-app.client.js';
import { GithubAuthLinkController } from './github-auth-link.controller.js';
import { GithubConnectionsService } from './github-connections.service.js';
import { GithubIntegrationConfig } from './github-integration.config.js';
import { GithubRepositoryAccessService } from './github-repository-access.service.js';
import { GithubController } from './github.controller.js';

@Module({
  imports: [AuthModule],
  controllers: [GithubController, GithubAuthLinkController],
  providers: [
    GithubIntegrationConfig,
    GithubApiClient,
    GithubAppClient,
    GithubConnectionsService,
    GithubRepositoryAccessService,
    GithubAccountLinkService,
  ],
  exports: [GithubAppClient, GithubRepositoryAccessService],
})
export class GithubModule {}
