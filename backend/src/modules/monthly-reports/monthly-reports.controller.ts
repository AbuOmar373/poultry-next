import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import { MonthlyReportQueryDto, ReconstructMonthlyReportDto, RetryMonthlyReportDto } from './dto/monthly-reports.dto.js';
import { MonthlyReportsService } from './monthly-reports.service.js';

@Controller('api')
@FarmData()
export class MonthlyReportsController {
  constructor(private readonly monthlyReports: MonthlyReportsService) {}

  @Get('monthly-reports')
  list(@Context() ctx: FarmContext) {
    return this.monthlyReports.list(ctx, new MonthlyReportQueryDto(ctx.url.searchParams));
  }

  @Get('monthly-report')
  read(@Context() ctx: FarmContext) {
    return this.monthlyReports.read(ctx, new MonthlyReportQueryDto(ctx.url.searchParams));
  }

  @Get('monthly-report/pdf')
  download(@Context() ctx: FarmContext) {
    return this.monthlyReports.download(ctx, new MonthlyReportQueryDto(ctx.url.searchParams));
  }

  @Post('monthly-report/reconstruct')
  reconstruct(@Context() ctx: FarmContext, @Body() body: ReconstructMonthlyReportDto) {
    return this.monthlyReports.reconstruct(ctx, body);
  }

  @Post('monthly-report/retry')
  retry(@Context() ctx: FarmContext, @Body() body: RetryMonthlyReportDto) {
    return this.monthlyReports.retry(ctx, body);
  }
}
