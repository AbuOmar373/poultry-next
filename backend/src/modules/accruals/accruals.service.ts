import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  DeferredContractDto,
  SubscriptionPlanDto,
  SubscriptionDto,
  SubscriptionChargeDto,
  SubscriptionStopDto,
} from './dto/accruals.dto.js';

@Injectable()
export class AccrualsService {
  deferredContract(ctx: FarmContext, body: DeferredContractDto) {
    return saveEvent(ctx, 'deferred_contract', body);
  }

  subscriptionPlan(ctx: FarmContext, body: SubscriptionPlanDto) {
    return saveEvent(ctx, 'subscription_plan', body);
  }

  subscription(ctx: FarmContext, body: SubscriptionDto) {
    return saveEvent(ctx, 'subscription', body);
  }

  subscriptionCharge(ctx: FarmContext, body: SubscriptionChargeDto) {
    return saveEvent(ctx, 'subscription_charge', body);
  }

  subscriptionStop(ctx: FarmContext, body: SubscriptionStopDto) {
    return saveEvent(ctx, 'subscription_stop', body);
  }
}
