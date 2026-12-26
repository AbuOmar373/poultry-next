import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  DeferredContractDto,
  SubscriptionPlanDto,
  SubscriptionDto,
  SubscriptionChargeDto,
  SubscriptionStopDto,
} from './dto/accruals.dto.js';
import { AccrualsService } from './accruals.service.js';

@Controller('api')
@FarmEntry()
export class AccrualsController {
  constructor(private readonly accruals: AccrualsService) {}

  @Post('accruals/deferred-contract')
  deferredContract(@Context() ctx: FarmContext, @Body() body: DeferredContractDto) {
    return this.accruals.deferredContract(ctx, body);
  }

  @Post('accruals/subscription-plan')
  subscriptionPlan(@Context() ctx: FarmContext, @Body() body: SubscriptionPlanDto) {
    return this.accruals.subscriptionPlan(ctx, body);
  }

  @Post('accruals/subscription')
  subscription(@Context() ctx: FarmContext, @Body() body: SubscriptionDto) {
    return this.accruals.subscription(ctx, body);
  }

  @Post('accruals/subscription-charge')
  subscriptionCharge(@Context() ctx: FarmContext, @Body() body: SubscriptionChargeDto) {
    return this.accruals.subscriptionCharge(ctx, body);
  }

  @Post('accruals/subscription-stop')
  subscriptionStop(@Context() ctx: FarmContext, @Body() body: SubscriptionStopDto) {
    return this.accruals.subscriptionStop(ctx, body);
  }
}
