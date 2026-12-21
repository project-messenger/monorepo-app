import { Module } from '@nestjs/common';
import { GithubAuthLinkController } from './github-auth-link.controller.js';
import { GithubTaskPullRequestsController } from './github-task-pull-requests.controller.js';
import { GithubController } from './github.controller.js';

@Module({
  controllers: [
    GithubController,
    GithubTaskPullRequestsController,
    GithubAuthLinkController,
  ],
})
export class GithubModule {}
