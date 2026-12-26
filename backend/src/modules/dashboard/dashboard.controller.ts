import { Controller, Get } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import { DashboardService } from './dashboard.service.js';

@Controller('api')
@FarmData()
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get('state')
  state(@Context() ctx: FarmContext) {
    return this.dashboard.state(ctx);
  }
}
