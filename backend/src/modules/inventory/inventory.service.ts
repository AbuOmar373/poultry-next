import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import { finance, requireRole } from '../../common/permissions.js';
import type {
  ConsumeDto,
  TransferDto,
  WasteDto,
  AdjustDto,
  OpenStockDto,
  StockDocumentDto,
  CarrierDto,
} from './dto/inventory.dto.js';

@Injectable()
export class InventoryService {
  async carrier({ u, mode, store, error }: FarmContext, body: CarrierDto) {
    requireRole(finance(u));
    const job = await store.carriers.begin(mode, body, u.username);
    return job ?? error('تغيّر مستند المخزون. حدّث القائمة وأعد فتح المستند.', 409);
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
