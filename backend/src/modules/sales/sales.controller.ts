import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  SaleDto,
} from './dto/sales.dto.js';
import { SalesService } from './sales.service.js';

@Controller('api')
@FarmEntry()
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Post('sales')
  create(@Context() ctx: FarmContext, @Body() body: SaleDto) {
    return this.sales.create(ctx, body);
  }
}
