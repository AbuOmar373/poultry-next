import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext, type PublicContext } from '../../common/context.js';
import { PublicFarmOperation } from '../../common/route.js';
import {
  RenewalRequestDto,
  ExpiredRenewalDto,
  ReadRenewalDto,
} from './dto/subscriptions.dto.js';
import { SubscriptionsService } from './subscriptions.service.js';

@Controller('api')
export class SubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Post('renewal-request')
  request(@Context() ctx: FarmContext, @Body() body: RenewalRequestDto) {
    return this.subscriptions.request(ctx, body);
  }

  @Post('expired-renewal')
  @PublicFarmOperation()
  renewExpired(@Context() ctx: PublicContext, @Body() body: ExpiredRenewalDto) {
    return this.subscriptions.renewExpired(ctx, body);
  }

  @Get('subscription')
  subscription(@Context() ctx: FarmContext) {
    return this.subscriptions.subscription(ctx);
  }

  @Get('renewal-history')
  history(@Context() ctx: FarmContext) {
    return this.subscriptions.history(ctx);
  }

  @Post('renewal-read')
  markRead(@Context() ctx: FarmContext, @Body() body: ReadRenewalDto) {
    return this.subscriptions.markRead(ctx, body);
  }
}
