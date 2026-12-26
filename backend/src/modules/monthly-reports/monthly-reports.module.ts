import { Module } from '@nestjs/common';
import { MonthlyReportsController } from './monthly-reports.controller.js';
import { MonthlyReportsService } from './monthly-reports.service.js';

@Module({
  controllers: [MonthlyReportsController],
  providers: [MonthlyReportsService],
})
export class MonthlyReportsModule {}
