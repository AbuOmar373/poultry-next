import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { ItemGroupsService } from './item-groups.service.js';
import { SaveItemGroupDto } from './dto/item-groups.dto.js';

@Controller('api')
@FarmEntry()
export class ItemGroupsController {
  constructor(private readonly itemGroups: ItemGroupsService) {}

  @Post('item-groups')
  save(@Context() ctx: FarmContext, @Body() body: SaveItemGroupDto) {
    return this.itemGroups.save(ctx, body);
  }
}
