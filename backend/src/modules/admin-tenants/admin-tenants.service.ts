import { Injectable } from '@nestjs/common';
import { tenantCode } from '../../../../lib/store.mjs';
import { platformOverview, updateSubscription } from '../../../../lib/subscriptions.mjs';
import type { AdminContext } from '../../common/context.js';
import type {
  ChangeSubscriptionDto,
  CreateTenantDto,
  DeclineRenewalDto,
  TenantStatusDto,
} from './dto/admin-tenants.dto.js';

@Injectable()
export class AdminTenantsService {
  async list({ db, lang, json }: AdminContext) {
    return json(await platformOverview(db, lang));
  }

  async create({ provision, admin, lang, json }: AdminContext, body: CreateTenantDto) {
    await provision({ language: lang, ...body }, admin.username, lang);
    return json({ ok: true }, 201);
  }

  status(ctx: AdminContext, body: TenantStatusDto) {
    return this.change(ctx, 'status', body);
  }

  subscription(ctx: AdminContext, body: ChangeSubscriptionDto) {
    return this.change(ctx, 'subscription', body);
  }

  decline(ctx: AdminContext, body: DeclineRenewalDto) {
    return this.change(ctx, 'decline', body);
  }

  private async change(
    { db, admin, afterCommit, error, json }: AdminContext,
    action: 'status' | 'subscription' | 'decline',
    body: TenantStatusDto | ChangeSubscriptionDto | DeclineRenewalDto,
  ) {
    const ok = await updateSubscription(db, tenantCode(body.tenant), action, body, admin.username, afterCommit);
    if (!ok) return error('تغيّرت بيانات المزرعة. راجع أحدث نسخة وأعد المحاولة.', 409);
    return json({ ok: true });
  }
}
