import { Module } from '@nestjs/common';
import { ProjectRoomsModule } from '../realtime/project-rooms.module.js';
import { BoardController } from './board.controller.js';
import { BoardService } from './board.service.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

// Tasks of a project: contract and implementation KAN-122; board, columns
// and moves KAN-121.
@Module({
  imports: [ProjectRoomsModule],
  controllers: [TasksController, BoardController],
  providers: [TasksService, BoardService],
})
export class TasksModule {}
