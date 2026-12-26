import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { UnitCategoriesService } from './unit-categories.service.js';
import { SaveUnitCategoryDto } from './dto/unit-categories.dto.js';

@Controller('api')
@FarmEntry()
export class UnitCategoriesController {
  constructor(private readonly unitCategories: UnitCategoriesService) {}

  @Post('unit-categories')
  save(@Context() ctx: FarmContext, @Body() body: SaveUnitCategoryDto) {
    return this.unitCategories.save(ctx, body);
  }
}
