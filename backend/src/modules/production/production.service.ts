import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  DailyDto,
  EggWasteDto,
  OpenEggDto,
} from './dto/production.dto.js';

@Injectable()
export class ProductionService {
  daily(ctx: FarmContext, body: DailyDto) {
    return saveEvent(ctx, 'daily', body);
  }

  eggWaste(ctx: FarmContext, body: EggWasteDto) {
    return saveEvent(ctx, 'egg_waste', body);
  }

  openEgg(ctx: FarmContext, body: OpenEggDto) {
    return saveEvent(ctx, 'open_egg', body);
  }
}
