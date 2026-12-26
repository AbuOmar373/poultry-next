import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  FxAccountDto,
  FxRateDto,
  FxClearanceDto,
  FxBuyDto,
  FxSellDto,
  FxRevalueDto,
} from './dto/foreign-currency.dto.js';

@Injectable()
export class ForeignCurrencyService {
  fxAccount(ctx: FarmContext, body: FxAccountDto) {
    return saveEvent(ctx, 'fx_account', body);
  }

  fxRate(ctx: FarmContext, body: FxRateDto) {
    return saveEvent(ctx, 'fx_rate', body);
  }

  fxClearance(ctx: FarmContext, body: FxClearanceDto) {
    return saveEvent(ctx, 'fx_clearance', body);
  }

  fxBuy(ctx: FarmContext, body: FxBuyDto) {
    return saveEvent(ctx, 'fx_buy', body);
  }

  fxSell(ctx: FarmContext, body: FxSellDto) {
    return saveEvent(ctx, 'fx_sell', body);
  }

  fxRevalue(ctx: FarmContext, body: FxRevalueDto) {
    return saveEvent(ctx, 'fx_revalue', body);
  }
}
