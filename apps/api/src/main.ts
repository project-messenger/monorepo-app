import { ApplicationLogger } from './monitoring/application-logger.js';
import { MonitoringModule } from './monitoring/monitoring.module.js';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getDrizzleToken } from '@nestjs/drizzle';
import { AppModule } from './app.module.js';
import { connectWebSockets, setupApp } from './app.setup.js';
import type { Env } from './config/env.schema.js';
import { ChannelsService } from './conversations/channels.service.js';
import { checkDatabaseConnection } from './database/check-connection.js';
import { describeDatabaseError } from './database/database-error.js';
import type { Database } from './database/database.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: new ApplicationLogger(),
  });
  setupApp(app);
  // `true` tells ConfigService the values were validated, so `get` never returns undefined.
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  await checkDatabaseConnection(
    app.get<Database>(getDrizzleToken()),
    `${config.get('POSTGRES_HOST', { infer: true })}:${config.get('POSTGRES_PORT', { infer: true })}`,
  );
  await connectWebSockets(app);
  // Attach the WebSocket server before the backfill, so a restored default
  // channel can subscribe open sockets on other instances through Redis.
  // The HTTP server does not accept traffic until listen() below.
  await app.init();
  try {
    // After the previous API stopped and migrations ran, before opening
    // traffic to this instance: projects created by the old API in that
    // window get their default channel without a GET that writes (KAN-106,
    // ADR-0013). A backfill failure must not keep the API from starting.
    await app.get(ChannelsService).backfillDefaultChannels();
  } catch (err) {
    Logger.error(
      `Could not backfill project channels: ${describeDatabaseError(err)}`,
      'Bootstrap',
    );
  }
  const metricsPort = config.get('METRICS_PORT', { infer: true });
  if (metricsPort !== undefined)
    await app.get(MonitoringModule).listen(metricsPort);
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
