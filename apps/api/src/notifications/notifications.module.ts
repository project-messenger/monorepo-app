import { Module } from '@nestjs/common';
import { RealtimeRoomsModule } from '../realtime/realtime-rooms.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [RealtimeRoomsModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
})
export class NotificationsModule {}
