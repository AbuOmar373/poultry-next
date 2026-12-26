import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type AdminContext } from '../../common/context.js';
import { AdminPlansService } from './admin-plans.service.js';
import { PlanStatusDto, SavePlanDto } from './dto/admin-plans.dto.js';

@Controller('api/admin')
export class AdminPlansController {
  constructor(private readonly plans: AdminPlansService) {}

  @Get('plans')
  list(@Context() ctx: AdminContext) {
    return this.plans.list(ctx);
  }

  @Post('plans')
  save(@Context() ctx: AdminContext, @Body() body: SavePlanDto) {
    return this.plans.save(ctx, body);
  }

  @Post('plans/status')
  status(@Context() ctx: AdminContext, @Body() body: PlanStatusDto) {
    return this.plans.status(ctx, body);
  }
}
