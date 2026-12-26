import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  PurchaseDto,
  ReturnItemDto,
} from './dto/purchases.dto.js';

@Injectable()
export class PurchasesService {
  create(ctx: FarmContext, body: PurchaseDto) {
    return saveEvent(ctx, 'purchase', body);
  }

  returnItem(ctx: FarmContext, body: ReturnItemDto) {
    return saveEvent(ctx, 'return_item', body);
  }
}
