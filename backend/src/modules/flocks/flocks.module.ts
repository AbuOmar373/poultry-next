import { Module } from '@nestjs/common';
import { FlocksController } from './flocks.controller.js';
import { FlocksService } from './flocks.service.js';

@Module({
  controllers: [FlocksController],
  providers: [FlocksService],
  exports: [FlocksService],
})
export class FlocksModule {}
