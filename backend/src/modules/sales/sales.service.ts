import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  SaleDto,
} from './dto/sales.dto.js';

@Injectable()
export class SalesService {
  create(ctx: FarmContext, body: SaleDto) {
    return saveEvent(ctx, 'sale', body);
  }
}
