import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, owner, requireRole } from '../../common/permissions.js';
import type { ClosePeriodDto, ReopenPeriodDto } from './dto/periods.dto.js';

@Injectable()
export class PeriodsService {
  async close({ store, u, mode, t }: FarmContext, body: ClosePeriodDto) {
    requireRole(finance(u));
    return store.monthly.close(mode, body, u, t);
  }

  async reopen({ store, u, mode, json }: FarmContext, body: ReopenPeriodDto) {
    requireRole(owner(u));
    return json(await store.monthly.reopen(mode, body, u.username));
  }
}
