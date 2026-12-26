import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  CreateFlockDto,
  OpeningFlockDto,
  StartProductionDto,
  MortalityDto,
  DisposeFlockDto,
} from './dto/flocks.dto.js';

@Injectable()
export class FlocksService {
  create(ctx: FarmContext, body: CreateFlockDto) {
    return saveEvent(ctx, 'flock', body);
  }

  opening(ctx: FarmContext, body: OpeningFlockDto) {
    return saveEvent(ctx, 'open_flock', body);
  }

  startProduction(ctx: FarmContext, body: StartProductionDto) {
    return saveEvent(ctx, 'ready', body);
  }

  mortality(ctx: FarmContext, body: MortalityDto) {
    return saveEvent(ctx, 'mortality', body);
  }

  dispose(ctx: FarmContext, body: DisposeFlockDto) {
    return saveEvent(ctx, 'dispose', body);
  }
}
