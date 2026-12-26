import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  AdvanceDto,
  AllocateAdvanceDto,
  RefundAdvanceDto,
  UnlinkPaymentDto,
  PaymentRequestDto,
  PaymentOrderDto,
  DunningDto,
  InvoiceFinanceDto,
  FinanceRepayDto,
  BankGuaranteeDto,
  GuaranteeReleaseDto,
  RemitTaxDto,
  ElectronicRecordDto,
} from './dto/collections.dto.js';
import { CollectionsService } from './collections.service.js';

@Controller('api')
@FarmEntry()
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Post('collections/advance')
  advance(@Context() ctx: FarmContext, @Body() body: AdvanceDto) {
    return this.collections.advance(ctx, body);
  }

  @Post('collections/allocate-advance')
  allocateAdvance(@Context() ctx: FarmContext, @Body() body: AllocateAdvanceDto) {
    return this.collections.allocateAdvance(ctx, body);
  }

  @Post('collections/refund-advance')
  refundAdvance(@Context() ctx: FarmContext, @Body() body: RefundAdvanceDto) {
    return this.collections.refundAdvance(ctx, body);
  }

  @Post('collections/unlink-payment')
  unlinkPayment(@Context() ctx: FarmContext, @Body() body: UnlinkPaymentDto) {
    return this.collections.unlinkPayment(ctx, body);
  }

  @Post('collections/payment-request')
  paymentRequest(@Context() ctx: FarmContext, @Body() body: PaymentRequestDto) {
    return this.collections.paymentRequest(ctx, body);
  }

  @Post('collections/payment-order')
  paymentOrder(@Context() ctx: FarmContext, @Body() body: PaymentOrderDto) {
    return this.collections.paymentOrder(ctx, body);
  }

  @Post('collections/dunning')
  dunning(@Context() ctx: FarmContext, @Body() body: DunningDto) {
    return this.collections.dunning(ctx, body);
  }

  @Post('collections/invoice-finance')
  invoiceFinance(@Context() ctx: FarmContext, @Body() body: InvoiceFinanceDto) {
    return this.collections.invoiceFinance(ctx, body);
  }

  @Post('collections/finance-repay')
  financeRepay(@Context() ctx: FarmContext, @Body() body: FinanceRepayDto) {
    return this.collections.financeRepay(ctx, body);
  }

  @Post('collections/bank-guarantee')
  bankGuarantee(@Context() ctx: FarmContext, @Body() body: BankGuaranteeDto) {
    return this.collections.bankGuarantee(ctx, body);
  }

  @Post('collections/guarantee-release')
  guaranteeRelease(@Context() ctx: FarmContext, @Body() body: GuaranteeReleaseDto) {
    return this.collections.guaranteeRelease(ctx, body);
  }

  @Post('collections/remit-tax')
  remitTax(@Context() ctx: FarmContext, @Body() body: RemitTaxDto) {
    return this.collections.remitTax(ctx, body);
  }

  @Post('collections/electronic-record')
  electronicRecord(@Context() ctx: FarmContext, @Body() body: ElectronicRecordDto) {
    return this.collections.electronicRecord(ctx, body);
  }
}
