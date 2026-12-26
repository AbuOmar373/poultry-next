import { Injectable } from '@nestjs/common';
import type { FarmContext, PublicContext } from '../../common/context.js';
import { owner, requireRole } from '../../common/permissions.js';
import type { ExpiredRenewalDto, ReadRenewalDto, RenewalRequestDto } from './dto/subscriptions.dto.js';

const conflict = 'تغيّرت بيانات الاشتراك أو يوجد طلب تجديد قيد المراجعة. راجع حالة الطلب.';

@Injectable()
export class SubscriptionsService {
  async request({ store, u, json, error }: FarmContext, body: RenewalRequestDto) {
    requireRole(owner(u));
    const subscription = await store.requestRenewal(u.username, body.version, body.plan, body.planVersion);
    return subscription ? json(subscription, 201) : error(conflict, 409);
  }

  async renewExpired({ store, context, json, error }: PublicContext, body: ExpiredRenewalDto) {
    const subscription = await store.requestExpiredRenewal(body, context.signInEmail);
    return subscription ? json(subscription, 201) : error(conflict, 409);
  }

  async subscription({ store, u, language, json }: FarmContext) {
    requireRole(owner(u));
    return json(await store.subscription(u.username, language));
  }

  async history({ store, u, url, lang, json }: FarmContext) {
    requireRole(owner(u));
    const history = await store.renewalHistory(url.searchParams, lang);
    return history.format ? history : json(history);
  }

  async markRead({ store, u, json, error }: FarmContext, body: ReadRenewalDto) {
    requireRole(owner(u));
    if (!await store.readRenewal(u.username, body.requestId))
      return error('تغيّرت حالة طلب التجديد. راجع آخر قرار في شاشة الاشتراك.', 409);
    return json({ ok: true });
  }
}
