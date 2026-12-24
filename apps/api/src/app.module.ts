import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';
import { AuthModule } from './auth/auth.module.js';
import { envSchema } from './config/env.schema.js';
import { DatabaseModule } from './database/database.module.js';
import { GithubModule } from './github/github.module.js';
import { HealthModule } from './health/health.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { RateLimitModule } from './rate-limit/rate-limit.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { TasksModule } from './tasks/tasks.module.js';
import { WorkspacesModule } from './workspaces/workspaces.module.js';

@Module({
  imports: [
    // Reads the root .env (values from the shell environment win) and
    // validates everything against envSchema before the app starts.
    ConfigModule.forRoot({
      isGlobal: true,
      // src/ and dist/ have the same depth, so this path works in both.
      envFilePath: resolve(import.meta.dirname, '../../../.env'),
      validationSchema: envSchema,
    }),
    DatabaseModule,
    NotificationsModule,
    HealthModule,
    RateLimitModule,
    AuthModule,
    WorkspacesModule,
    ProjectsModule,
    TasksModule,
    GithubModule,
    RealtimeModule,
  ],
})
export class AppModule {}
