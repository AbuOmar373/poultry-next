import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { SaleDto } from './dto/sales.dto.js';
import type { CancelDeliveryDto, CancelInvoicesDto, OrganizeInvoicesDto, InvoiceDeliveryDto, InvoicePaymentDto } from '../accounting/dto/invoice.dto.js';

@Injectable()
export class SalesService {
  create(ctx: FarmContext, body: SaleDto) {
    return saveEvent(ctx, 'sale', body);
  }

  async payment({ store, mode, u, lang, json }: FarmContext, body: InvoicePaymentDto) {
    requireRole(finance(u));
    return json(await store.salesPayment(mode, body, u.username, lang), 201);
  }

  async deliver({ store, mode, u, json }: FarmContext, body: InvoiceDeliveryDto) {
    requireRole(finance(u));
    return json(await store.salesDelivery(mode, body, u.username), 201);
  }

  async cancelDelivery({ store, mode, u, json }: FarmContext, body: CancelDeliveryDto) {
    requireRole(finance(u));
    return json(await store.cancelSalesDelivery(mode, body, u.username));
  }

  async cancel({ store, mode, u, lang, json }: FarmContext, body: CancelInvoicesDto) {
    requireRole(finance(u));
    return json(await store.cancelSales(mode, body, u.username, lang));
  }

  async organize({ store, mode, u, json, error }: FarmContext, body: OrganizeInvoicesDto) {
    requireRole(finance(u));
    const result = await store.organizeSales(mode, body, u.username);
    return result ? json(result) : error('تغيّر تنظيم الفواتير. حدّث الصفحة وراجع الاختيارات.', 409);
  }
}
