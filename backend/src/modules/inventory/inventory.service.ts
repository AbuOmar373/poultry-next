import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import { finance, owner, requireRole } from '../../common/permissions.js';
import type {
  ConsumeDto,
  TransferDto,
  WasteDto,
  MaterialReceiptDto,
  MaterialIssueDto,
  AdjustDto,
  OpenStockDto,
  StockDocumentDto,
  CarrierDto,
  PayrollDto,
  PickupDto,
  RoutePlanDto,
  ShipmentNoticeDto,
  CarrierSettingsDto,
  AttachmentDto,
  FrappeSyncDto,
} from './dto/inventory.dto.js';

@Injectable()
export class InventoryService {
  async attachment({ u, mode, store, json }: FarmContext, body: AttachmentDto) {
    requireRole(finance(u));
    return json(await store.attachments.upload(mode, body, u.username), 201);
  }

  async download({ u, mode, store, json, url }: FarmContext) {
    requireRole(finance(u));
    const file = await store.attachments.download(mode, url.searchParams.get('id'), u.username);
    const preview = url.searchParams.get('preview') === '1';
    if (!preview && url.searchParams.get('download') !== '1') return json(file);
    const disposition = preview && ['image/png','image/jpeg'].includes(file.type) ? 'inline' : 'attachment';
    return new Response(Uint8Array.from(Buffer.from(file.data, 'base64')), {headers: {
      'Content-Type': file.type,
      'Content-Disposition': disposition + "; filename*=UTF-8''" + encodeURIComponent(file.name),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    }});
  }

  async frappeSync({ u, mode, store, error, json }: FarmContext, body: FrappeSyncDto) {
    requireRole(owner(u));
    const result = await store.frappeSync.request(mode,body,u.username);
    if (!result) return error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
    return typeof result === 'function' ? result : json(result,201);
  }

  async payroll({ u, mode, store, error, json }: FarmContext, body: PayrollDto) {
    requireRole(finance(u));
    const result = await store.payroll.request(mode, body, u.username);
    if (!result) return error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
    return typeof result === 'function' ? result : json(result, 201);
  }

  async carrierSettings({ u, mode, store, error, json }: FarmContext, body: CarrierSettingsDto) {
    requireRole(owner(u));
    const result = await store.carrierSettings.update(mode, body, u.username);
    if (!result) return error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
    return typeof result === 'function' ? result : json(result, 201);
  }

  async carrier({ u, mode, store, error }: FarmContext, body: CarrierDto) {
    requireRole(finance(u));
    const job = await store.carriers.begin(mode, body, u.username);
    return job ?? error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
  }

  async pickup({ u, mode, store, error }: FarmContext, body: PickupDto) {
    requireRole(finance(u));
    const job = await store.pickups.begin(mode, body, u.username);
    return job ?? error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
  }

  async routePlan({ u, mode, store, error, json }: FarmContext, body: RoutePlanDto) {
    requireRole(finance(u));
    const result = await store.routePlans.request(mode, body, u.username);
    if (!result) return error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
    return typeof result === 'function' ? result : json(result, 201);
  }

  async notifications({ u, mode, store, error, json }: FarmContext, body: ShipmentNoticeDto) {
    requireRole(finance(u));
    const result = await store.notifications.request(mode, body, u.username);
    return result ? json(result, 201) : error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
  }

  async document({ u, store, mode, lang, json, error }: FarmContext, body: StockDocumentDto) {
    requireRole(finance(u) || u.role === 'warehouse');
    const result = await store.saveStockDocument(mode, body, u.username, lang);
    return result ? json(result) : error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
  }

  consume(ctx: FarmContext, body: ConsumeDto) {
    return saveEvent(ctx, 'consume', body);
  }

  transfer(ctx: FarmContext, body: TransferDto) {
    return saveEvent(ctx, 'transfer', body);
  }

  materialIssue(ctx: FarmContext, body: MaterialIssueDto) {
    return saveEvent(ctx, 'stock_issue', body);
  }

  materialReceipt(ctx: FarmContext, body: MaterialReceiptDto) {
    return saveEvent(ctx, 'stock_receipt', body);
  }

  waste(ctx: FarmContext, body: WasteDto) {
    return saveEvent(ctx, 'waste', body);
  }

  adjust(ctx: FarmContext, body: AdjustDto) {
    return saveEvent(ctx, 'adjust', body);
  }

  openStock(ctx: FarmContext, body: OpenStockDto) {
    return saveEvent(ctx, 'open_stock', body);
  }
}
