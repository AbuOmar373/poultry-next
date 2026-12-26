import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import { ClosePeriodDto, ReopenPeriodDto } from './dto/periods.dto.js';
import { PeriodsService } from './periods.service.js';

@Controller('api')
@FarmData()
export class PeriodsController {
  constructor(private readonly periods: PeriodsService) {}

  @Post('close')
  close(@Context() ctx: FarmContext, @Body() body: ClosePeriodDto) {
    return this.periods.close(ctx, body);
  }

  @Post('reopen')
  reopen(@Context() ctx: FarmContext, @Body() body: ReopenPeriodDto) {
    return this.periods.reopen(ctx, body);
  }
}
