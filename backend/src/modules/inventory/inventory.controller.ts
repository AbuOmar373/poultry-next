import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  ConsumeDto,
  TransferDto,
  WasteDto,
  AdjustDto,
  OpenStockDto,
  StockDocumentDto,
  CarrierDto,
} from './dto/inventory.dto.js';
import { InventoryService } from './inventory.service.js';

@Controller('api')
@FarmEntry()
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Post('inventory/document')
  document(@Context() ctx: FarmContext, @Body() body: StockDocumentDto) {
    return this.inventory.document(ctx, body);
  }

  @Post('inventory/carrier')
  carrier(@Context() ctx: FarmContext, @Body() body: CarrierDto) {
    return this.inventory.carrier(ctx, body);
  }

  @Post('inventory/consume')
  consume(@Context() ctx: FarmContext, @Body() body: ConsumeDto) {
    return this.inventory.consume(ctx, body);
  }

  @Post('inventory/transfer')
  transfer(@Context() ctx: FarmContext, @Body() body: TransferDto) {
    return this.inventory.transfer(ctx, body);
  }

  @Post('inventory/waste')
  waste(@Context() ctx: FarmContext, @Body() body: WasteDto) {
    return this.inventory.waste(ctx, body);
  }

  @Post('inventory/adjust')
  adjust(@Context() ctx: FarmContext, @Body() body: AdjustDto) {
    return this.inventory.adjust(ctx, body);
  }

  @Post('inventory/open-stock')
  openStock(@Context() ctx: FarmContext, @Body() body: OpenStockDto) {
    return this.inventory.openStock(ctx, body);
  }
}
