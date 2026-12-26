import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import { SyncRatesDto, RateSettingsDto } from './dto/exchange-rates.dto.js';
import { ExchangeRatesService } from './exchange-rates.service.js';

@Controller('api')
@FarmData()
export class ExchangeRatesController {
  constructor(private readonly exchangeRates: ExchangeRatesService) {}

  @Post('accounting/rate-sync')
  sync(@Context() ctx: FarmContext, @Body() body: SyncRatesDto) {
    return this.exchangeRates.sync(ctx, body);
  }

  @Post('accounting/rate-settings')
  saveSettings(@Context() ctx: FarmContext, @Body() body: RateSettingsDto) {
    return this.exchangeRates.saveSettings(ctx, body);
  }
}
