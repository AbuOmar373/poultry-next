import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  ConsumeDto,
  TransferDto,
  WasteDto,
  AdjustDto,
  OpenStockDto,
} from './dto/inventory.dto.js';

@Injectable()
export class InventoryService {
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
