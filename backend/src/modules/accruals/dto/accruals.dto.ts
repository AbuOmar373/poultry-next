import { EventDto } from '../../../common/event.js';

export class DeferredContractDto extends EventDto {
  flow!: 'income' | 'expense';
  name!: string;
  amount!: string | number;
  party?: string;
  partyRef?: string;
  serviceStart!: string;
  serviceEnd!: string;
  cashAccount!: string;
  basis!: 'days' | 'months';
}

export class SubscriptionPlanDto extends EventDto {
  flow!: 'income' | 'expense';
  name!: string;
  amount!: string | number;
  interval!: string | number;
}

export class SubscriptionDto extends EventDto {
  party?: string;
  partyRef?: string;
  serviceStart!: string;
  planRef!: string;
  cycles!: string | number;
}

export class SubscriptionChargeDto extends EventDto {
  subscriptionRef!: string;
  cycle!: string | number;
  cashAccount!: string;
}

export class SubscriptionStopDto extends EventDto {
  subscriptionRef!: string;
  declare note: string;
}
