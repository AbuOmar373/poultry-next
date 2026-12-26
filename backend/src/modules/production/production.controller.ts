import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  DailyDto,
  EggWasteDto,
  OpenEggDto,
} from './dto/production.dto.js';
import { ProductionService } from './production.service.js';

@Controller('api')
@FarmEntry()
export class ProductionController {
  constructor(private readonly production: ProductionService) {}

  @Post('production/daily')
  daily(@Context() ctx: FarmContext, @Body() body: DailyDto) {
    return this.production.daily(ctx, body);
  }

  @Post('production/egg-waste')
  eggWaste(@Context() ctx: FarmContext, @Body() body: EggWasteDto) {
    return this.production.eggWaste(ctx, body);
  }

  @Post('production/open-egg')
  openEgg(@Context() ctx: FarmContext, @Body() body: OpenEggDto) {
    return this.production.openEgg(ctx, body);
  }
}
