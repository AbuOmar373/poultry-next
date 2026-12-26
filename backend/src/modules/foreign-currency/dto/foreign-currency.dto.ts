import { EventDto } from '../../../common/event.js';

export class FxAccountDto extends EventDto {
  currency!: string;
  fxName!: string;
  precision?: string | number;
}

export class FxRateDto extends EventDto {
  currency!: string;
  purpose!: 'market' | 'buy' | 'sell';
  fxRate!: string | number;
}

export class FxClearanceDto extends EventDto {
  fxAccount!: string;
  transactionRef!: string;
  allocatedAmount?: number;
}

export class FxBuyDto extends EventDto {
  fxAccount!: string;
  rateRef!: string;
  cashAccount!: string;
  units!: string | number;
}

export class FxSellDto extends EventDto {
  fxAccount!: string;
  rateRef!: string;
  cashAccount!: string;
  units!: string | number;
}

export class FxRevalueDto extends EventDto {
  fxAccount!: string;
  rateRef!: string;
}
