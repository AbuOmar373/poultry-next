import { Module } from '@nestjs/common';
import { UnitConversionsController } from './unit-conversions.controller.js';
import { UnitConversionsService } from './unit-conversions.service.js';

@Module({
  controllers: [UnitConversionsController],
  providers: [UnitConversionsService],
  exports: [UnitConversionsService],
})
export class UnitConversionsModule {}
