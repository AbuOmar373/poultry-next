import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  PurchaseDto,
  PurchaseHoldDto,
  ReturnItemDto,
} from './dto/purchases.dto.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { CancelDeliveryDto, CancelInvoicesDto, OrganizePurchasesDto, InvoiceDeliveryDto, InvoicePaymentDto } from '../accounting/dto/invoice.dto.js';

@Injectable()
export class PurchasesService {
  create(ctx: FarmContext, body: PurchaseDto) {
    return saveEvent(ctx, 'purchase', body);
  }

  returnItem(ctx: FarmContext, body: ReturnItemDto) {
    return saveEvent(ctx, 'return_item', body);
  }

  async payment({ store, mode, u, lang, json }: FarmContext, body: InvoicePaymentDto) {
    requireRole(finance(u));
    return json(await store.purchasePayment(mode, body, u.username, lang), 201);
  }

  async receive({ store, mode, u, json }: FarmContext, body: InvoiceDeliveryDto) {
    requireRole(finance(u));
    return json(await store.purchaseReceipt(mode, body, u.username), 201);
  }

  async cancelReceipt({ store, mode, u, json }: FarmContext, body: CancelDeliveryDto) {
    requireRole(finance(u));
    return json(await store.cancelPurchaseReceipt(mode, body, u.username));
  }

  async cancel({ store, mode, u, lang, json }: FarmContext, body: CancelInvoicesDto) {
    requireRole(finance(u));
    return json(await store.cancelPurchases(mode, body, u.username, lang));
  }

  async organize({ store, mode, u, json, error }: FarmContext, body: OrganizePurchasesDto) {
    requireRole(finance(u));
    const result = await store.organizePurchases(mode, body, u.username);
    return result ? json(result) : error('تغيّر تنظيم الفواتير. حدّث الصفحة وراجع الاختيارات.', 409);
  }

  async hold({ store, mode, u, json }: FarmContext, body: PurchaseHoldDto) {
    requireRole(finance(u));
    return json(await store.purchaseHold(mode, body, u.username));
  }
}
