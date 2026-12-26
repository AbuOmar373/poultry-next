import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { UnitConversionsService } from './unit-conversions.service.js';
import { SaveUnitConversionDto } from './dto/unit-conversions.dto.js';

@Controller('api')
@FarmEntry()
export class UnitConversionsController {
  constructor(private readonly unitConversions: UnitConversionsService) {}

  @Post('unit-conversions')
  save(@Context() ctx: FarmContext, @Body() body: SaveUnitConversionDto) {
    return this.unitConversions.save(ctx, body);
  }
}
