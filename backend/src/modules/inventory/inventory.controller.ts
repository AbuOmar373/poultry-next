import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  ConsumeDto,
  TransferDto,
  WasteDto,
  MaterialReceiptDto,
  MaterialIssueDto,
  AdjustDto,
  OpenStockDto,
  StockDocumentDto,
  CarrierDto,
  PayrollDto,
  PickupDto,
  RoutePlanDto,
  ShipmentNoticeDto,
  CarrierSettingsDto,
  AttachmentDto,
  FrappeSyncDto,
} from './dto/inventory.dto.js';
import { InventoryService } from './inventory.service.js';

@Controller('api')
@FarmEntry()
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get('inventory/attachments')
  download(@Context() ctx: FarmContext) {
    return this.inventory.download(ctx);
  }

  @Post('inventory/attachments')
  attachment(@Context() ctx: FarmContext, @Body() body: AttachmentDto) {
    return this.inventory.attachment(ctx, body);
  }

  @Post('inventory/frappe-sync')
  frappeSync(@Context() ctx: FarmContext, @Body() body: FrappeSyncDto) {
    return this.inventory.frappeSync(ctx, body);
  }

  @Post('inventory/document')
  document(@Context() ctx: FarmContext, @Body() body: StockDocumentDto) {
    return this.inventory.document(ctx, body);
  }

  @Post('inventory/payroll')
  payroll(@Context() ctx: FarmContext, @Body() body: PayrollDto) {
    return this.inventory.payroll(ctx, body);
  }

  @Post('inventory/carrier')
  carrier(@Context() ctx: FarmContext, @Body() body: CarrierDto) {
    return this.inventory.carrier(ctx, body);
  }

  @Post('inventory/carrier-settings')
  carrierSettings(@Context() ctx: FarmContext, @Body() body: CarrierSettingsDto) {
    return this.inventory.carrierSettings(ctx, body);
  }

  @Post('inventory/pickup')
  pickup(@Context() ctx: FarmContext, @Body() body: PickupDto) {
    return this.inventory.pickup(ctx, body);
  }

  @Post('inventory/route')
  routePlan(@Context() ctx: FarmContext, @Body() body: RoutePlanDto) {
    return this.inventory.routePlan(ctx, body);
  }

  @Post('inventory/notifications')
  notifications(@Context() ctx: FarmContext, @Body() body: ShipmentNoticeDto) {
    return this.inventory.notifications(ctx, body);
  }

  @Post('inventory/consume')
  consume(@Context() ctx: FarmContext, @Body() body: ConsumeDto) {
    return this.inventory.consume(ctx, body);
  }

  @Post('inventory/transfer')
  transfer(@Context() ctx: FarmContext, @Body() body: TransferDto) {
    return this.inventory.transfer(ctx, body);
  }

  @Post('inventory/material-receipt')
  materialReceipt(@Context() ctx: FarmContext, @Body() body: MaterialReceiptDto) {
    return this.inventory.materialReceipt(ctx, body);
  }

  @Post('inventory/material-issue')
  materialIssue(@Context() ctx: FarmContext, @Body() body: MaterialIssueDto) {
    return this.inventory.materialIssue(ctx, body);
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
