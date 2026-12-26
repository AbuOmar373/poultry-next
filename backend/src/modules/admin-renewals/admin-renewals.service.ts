import { Injectable } from '@nestjs/common';
import { adminSession } from '../../../../lib/admin-auth.mjs';
import { renewalEvents } from '../../../../lib/language-events.mjs';
import { tenantCode, withPlatform } from '../../../../lib/store.mjs';
import { pendingRenewals, renewalHistory } from '../../../../lib/subscriptions.mjs';
import type { AdminContext, AdminStreamContext } from '../../common/context.js';
import { RenewalHistoryQueryDto } from './dto/renewal-history.dto.js';

@Injectable()
export class AdminRenewalsService {
  async pending({ db, json }: AdminContext) {
    return json({ pending: await pendingRenewals(db) });
  }

  async history({ db, req, lang, json }: AdminContext) {
    const params = new RenewalHistoryQueryDto(new URL(req.url).search);
    const code = params.get('tenant');
    const history = await renewalHistory(db, params, {
      admin: true,
      tenant: code ? tenantCode(code) : null,
      language: lang,
    });
    return history.format ? history : json(history);
  }

  async events({ token, req, error, connection }: AdminStreamContext) {
    // Recheck the original admin session on each notification and heartbeat
    // without holding a transaction open for the lifetime of the stream.
    const session = () => withPlatform((db) => adminSession(db, token), false, undefined, connection);
    const admin = await session();
    if (!admin) return error('يرجى تسجيل الدخول', 401);
    return renewalEvents(req.signal, async () => (await session())?.username === admin.username);
  }
}
