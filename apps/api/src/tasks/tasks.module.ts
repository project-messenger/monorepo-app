import { Module } from '@nestjs/common';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

// Tasks of a project: contract and implementation KAN-122.
@Module({
  controllers: [TasksController],
  providers: [TasksService],
})
export class TasksModule {}
