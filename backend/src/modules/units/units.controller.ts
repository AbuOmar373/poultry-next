import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { UnitsService } from './units.service.js';
import { SaveUnitDto } from './dto/units.dto.js';

@Controller('api')
@FarmEntry()
export class UnitsController {
  constructor(private readonly units: UnitsService) {}

  @Post('units')
  save(@Context() ctx: FarmContext, @Body() body: SaveUnitDto) {
    return this.units.save(ctx, body);
  }
}
