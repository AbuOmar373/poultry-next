import { Module } from '@nestjs/common';
import { EquityController } from './equity.controller.js';
import { EquityService } from './equity.service.js';

@Module({
  controllers: [EquityController],
  providers: [EquityService],
  exports: [EquityService],
})
export class EquityModule {}
