import { MonitoringModule } from '../monitoring/monitoring.module.js';
import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ConversationsModule } from '../conversations/conversations.module.js';
import { ProjectRoomsModule } from './project-rooms.module.js';
import { RealtimeRoomsModule } from './realtime-rooms.js';
import { RealtimeGateway } from './realtime.gateway.js';

/**
 * WebSocket (socket.io) for the whole app, ADR-0018. The Redis adapter is
 * connected in main.ts (`connectWebSockets()` in app.setup.ts); without it,
 * as in most e2e tests and the OpenAPI generator, Nest uses its in-memory
 * adapter.
 */
@Module({
  imports: [
    MonitoringModule,
    AuthModule,
    ConversationsModule,
    RealtimeRoomsModule,
    ProjectRoomsModule,
  ],
  providers: [RealtimeGateway],
})
export class RealtimeModule {}
