import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { getDrizzleToken } from '@nestjs/drizzle';
import { AppModule } from './app.module.js';
import { connectWebSockets, setupApp } from './app.setup.js';
import type { Env } from './config/env.schema.js';
import { ChannelsService } from './conversations/channels.service.js';
import { checkDatabaseConnection } from './database/check-connection.js';
import type { Database } from './database/database.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  setupApp(app);
  // `true` tells ConfigService the values were validated, so `get` never returns undefined.
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  await checkDatabaseConnection(
    app.get<Database>(getDrizzleToken()),
    `${config.get('POSTGRES_HOST', { infer: true })}:${config.get('POSTGRES_PORT', { infer: true })}`,
  );
  // After the previous API stopped and migrations ran, before opening traffic
  // to this instance: projects created by the old API in that window get
  // their default channel without a GET that writes (KAN-106, ADR-0013).
  await app.get(ChannelsService).backfillDefaultChannels();
  await connectWebSockets(app);
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
