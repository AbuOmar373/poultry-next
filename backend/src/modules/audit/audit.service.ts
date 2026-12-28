import { Injectable } from '@nestjs/common';
import { displayAudit } from '../../../../lib/server-locales.mjs';
import type { FarmContext } from '../../common/context.js';
import { finance, owner, requireRole } from '../../common/permissions.js';
import type { AuditQueryDto } from './dto/audit.dto.js';

@Injectable()
export class AuditService {
  async list({ store, u, json, t }: FarmContext, { mode }: AuditQueryDto) {
    requireRole(finance(u));
    return json({ audit: displayAudit(await store.getAudit(mode), mode, t) });
  }

  async backup({ store, u, json }: FarmContext, { mode }: AuditQueryDto) {
    requireRole(owner(u));
    return json({
      schema: 2,
      tenant: u.tenant,
      exportedAt: new Date().toISOString(),
      dataset: await store.load(mode, true),
      exchangeRates: await store.rates.status(mode),
      bankSchedules: await store.bank.schedules(mode),
      bankRules: (await store.bank.ruleSettings(mode)).rules,
      ...await store.connectionArchive(mode),
      inputTexts: await store.inputTexts(mode),
      audit: await store.getAudit(mode),
    });
  }
}
