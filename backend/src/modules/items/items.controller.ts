import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { ItemsService } from './items.service.js';
import { SaveItemDto } from './dto/items.dto.js';

@Controller('api')
@FarmEntry()
export class ItemsController {
  constructor(private readonly items: ItemsService) {}

  @Post('items')
  save(@Context() ctx: FarmContext, @Body() body: SaveItemDto) {
    return this.items.save(ctx, body);
  }
}
