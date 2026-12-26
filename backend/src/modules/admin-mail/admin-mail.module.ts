import { Module } from '@nestjs/common';
import { AdminMailController } from './admin-mail.controller.js';
import { AdminMailService } from './admin-mail.service.js';

@Module({
  controllers: [AdminMailController],
  providers: [AdminMailService],
})
export class AdminMailModule {}
