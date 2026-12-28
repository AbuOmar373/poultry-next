import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  PurchaseDto,
  PurchaseHoldDto,
  ReturnItemDto,
} from './dto/purchases.dto.js';
import { PurchasesService } from './purchases.service.js';
import { CancelDeliveryDto, CancelInvoicesDto, OrganizePurchasesDto, InvoiceDeliveryDto, InvoicePaymentDto } from '../accounting/dto/invoice.dto.js';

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

  @Post('accounting/purchase-payment')
  payment(@Context() ctx: FarmContext, @Body() body: InvoicePaymentDto) {
    return this.purchases.payment(ctx, body);
  }

  @Post('accounting/purchase-receipt')
  receive(@Context() ctx: FarmContext, @Body() body: InvoiceDeliveryDto) {
    return this.purchases.receive(ctx, body);
  }

  @Post('accounting/purchase-receipt-cancel')
  cancelReceipt(@Context() ctx: FarmContext, @Body() body: CancelDeliveryDto) {
    return this.purchases.cancelReceipt(ctx, body);
  }

  @Post('accounting/purchase-cancel')
  cancel(@Context() ctx: FarmContext, @Body() body: CancelInvoicesDto) {
    return this.purchases.cancel(ctx, body);
  }

  @Post('accounting/purchase-organize')
  organize(@Context() ctx: FarmContext, @Body() body: OrganizePurchasesDto) {
    return this.purchases.organize(ctx, body);
  }

  @Post('accounting/purchase-hold')
  hold(@Context() ctx: FarmContext, @Body() body: PurchaseHoldDto) {
    return this.purchases.hold(ctx, body);
  }
}
