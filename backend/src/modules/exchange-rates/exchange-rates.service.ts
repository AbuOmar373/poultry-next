import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { SyncRatesDto, RateSettingsDto } from './dto/exchange-rates.dto.js';

@Injectable()
export class ExchangeRatesService {
  async sync({ store, u, mode }: FarmContext, body: SyncRatesDto) {
    requireRole(finance(u));
    return store.rates.sync(mode, body.date);
  }

  async saveSettings({ store, u, mode, json }: FarmContext, body: RateSettingsDto) {
    requireRole(finance(u));
    return json(await store.rates.settings(mode, body.enabled, u.username), 201);
  }
}
