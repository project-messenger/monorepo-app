import { Module } from '@nestjs/common';
import { ProjectRoomsService } from './project-rooms.js';
import { RealtimeRoomsModule } from './realtime-rooms.js';

// Project rooms (`project:<projectId>`) need RealtimeRooms and the database;
// domain modules import this without pulling in the gateway or WebSocket.
@Module({
  imports: [RealtimeRoomsModule],
  providers: [ProjectRoomsService],
  exports: [ProjectRoomsService],
})
export class ProjectRoomsModule {}
