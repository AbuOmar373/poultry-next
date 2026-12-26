import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  FxAccountDto,
  FxRateDto,
  FxClearanceDto,
  FxBuyDto,
  FxSellDto,
  FxRevalueDto,
} from './dto/foreign-currency.dto.js';
import { ForeignCurrencyService } from './foreign-currency.service.js';

@Controller('api')
@FarmEntry()
export class ForeignCurrencyController {
  constructor(private readonly foreignCurrency: ForeignCurrencyService) {}

  @Post('foreign-currency/fx-account')
  fxAccount(@Context() ctx: FarmContext, @Body() body: FxAccountDto) {
    return this.foreignCurrency.fxAccount(ctx, body);
  }

  @Post('foreign-currency/fx-rate')
  fxRate(@Context() ctx: FarmContext, @Body() body: FxRateDto) {
    return this.foreignCurrency.fxRate(ctx, body);
  }

  @Post('foreign-currency/fx-clearance')
  fxClearance(@Context() ctx: FarmContext, @Body() body: FxClearanceDto) {
    return this.foreignCurrency.fxClearance(ctx, body);
  }

  @Post('foreign-currency/fx-buy')
  fxBuy(@Context() ctx: FarmContext, @Body() body: FxBuyDto) {
    return this.foreignCurrency.fxBuy(ctx, body);
  }

  @Post('foreign-currency/fx-sell')
  fxSell(@Context() ctx: FarmContext, @Body() body: FxSellDto) {
    return this.foreignCurrency.fxSell(ctx, body);
  }

  @Post('foreign-currency/fx-revalue')
  fxRevalue(@Context() ctx: FarmContext, @Body() body: FxRevalueDto) {
    return this.foreignCurrency.fxRevalue(ctx, body);
  }
}
