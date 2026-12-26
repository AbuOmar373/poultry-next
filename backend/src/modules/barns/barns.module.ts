import { Module } from '@nestjs/common';
import { BarnsController } from './barns.controller.js';
import { BarnsService } from './barns.service.js';

@Module({
  controllers: [BarnsController],
  providers: [BarnsService],
  exports: [BarnsService],
})
export class BarnsModule {}
