import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  PurchaseDto,
  ReturnItemDto,
} from './dto/purchases.dto.js';
import { PurchasesService } from './purchases.service.js';

@Controller('api')
@FarmEntry()
export class PurchasesController {
  constructor(private readonly purchases: PurchasesService) {}

  @Post('purchases')
  create(@Context() ctx: FarmContext, @Body() body: PurchaseDto) {
    return this.purchases.create(ctx, body);
  }

  @Post('purchases/returns')
  returnItem(@Context() ctx: FarmContext, @Body() body: ReturnItemDto) {
    return this.purchases.returnItem(ctx, body);
  }
}
