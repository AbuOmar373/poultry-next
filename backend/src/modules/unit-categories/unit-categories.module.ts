import { Module } from '@nestjs/common';
import { UnitCategoriesController } from './unit-categories.controller.js';
import { UnitCategoriesService } from './unit-categories.service.js';

@Module({
  controllers: [UnitCategoriesController],
  providers: [UnitCategoriesService],
  exports: [UnitCategoriesService],
})
export class UnitCategoriesModule {}
