import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { RealtimeGateway } from './realtime.gateway.js';

/**
 * WebSocket (socket.io) for the whole app, ADR-0018. The Redis adapter is
 * connected in main.ts (`connectWebSockets()` in app.setup.ts); without it,
 * as in most e2e tests and the OpenAPI generator, Nest uses its in-memory
 * adapter.
 */
@Module({
  imports: [AuthModule],
  providers: [RealtimeGateway],
})
export class RealtimeModule {}
