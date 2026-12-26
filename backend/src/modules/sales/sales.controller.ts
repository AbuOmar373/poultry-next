import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { SaleDto } from './dto/sales.dto.js';
import { CancelDeliveryDto, CancelInvoicesDto, OrganizeInvoicesDto, InvoiceDeliveryDto, InvoicePaymentDto } from '../accounting/dto/invoice.dto.js';
import { SalesService } from './sales.service.js';

@Controller('api')
@FarmEntry()
export class SalesController {
  constructor(private readonly sales: SalesService) {}

  @Post('sales')
  create(@Context() ctx: FarmContext, @Body() body: SaleDto) {
    return this.sales.create(ctx, body);
  }

  @Post('accounting/sales-payment')
  payment(@Context() ctx: FarmContext, @Body() body: InvoicePaymentDto) {
    return this.sales.payment(ctx, body);
  }

  @Post('accounting/sales-delivery')
  deliver(@Context() ctx: FarmContext, @Body() body: InvoiceDeliveryDto) {
    return this.sales.deliver(ctx, body);
  }

  @Post('accounting/sales-delivery-cancel')
  cancelDelivery(@Context() ctx: FarmContext, @Body() body: CancelDeliveryDto) {
    return this.sales.cancelDelivery(ctx, body);
  }

  @Post('accounting/sales-cancel')
  cancel(@Context() ctx: FarmContext, @Body() body: CancelInvoicesDto) {
    return this.sales.cancel(ctx, body);
  }

  @Post('accounting/sales-organize')
  organize(@Context() ctx: FarmContext, @Body() body: OrganizeInvoicesDto) {
    return this.sales.organize(ctx, body);
  }
}
