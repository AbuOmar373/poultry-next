import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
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

@Injectable()
export class CollectionsService {
  advance(ctx: FarmContext, body: AdvanceDto) {
    return saveEvent(ctx, 'advance', body);
  }

  allocateAdvance(ctx: FarmContext, body: AllocateAdvanceDto) {
    return saveEvent(ctx, 'allocate_advance', body);
  }

  refundAdvance(ctx: FarmContext, body: RefundAdvanceDto) {
    return saveEvent(ctx, 'refund_advance', body);
  }

  unlinkPayment(ctx: FarmContext, body: UnlinkPaymentDto) {
    return saveEvent(ctx, 'unlink_payment', body);
  }

  paymentRequest(ctx: FarmContext, body: PaymentRequestDto) {
    return saveEvent(ctx, 'payment_request', body);
  }

  paymentOrder(ctx: FarmContext, body: PaymentOrderDto) {
    return saveEvent(ctx, 'payment_order', body);
  }

  dunning(ctx: FarmContext, body: DunningDto) {
    return saveEvent(ctx, 'dunning', body);
  }

  invoiceFinance(ctx: FarmContext, body: InvoiceFinanceDto) {
    return saveEvent(ctx, 'invoice_finance', body);
  }

  financeRepay(ctx: FarmContext, body: FinanceRepayDto) {
    return saveEvent(ctx, 'finance_repay', body);
  }

  bankGuarantee(ctx: FarmContext, body: BankGuaranteeDto) {
    return saveEvent(ctx, 'bank_guarantee', body);
  }

  guaranteeRelease(ctx: FarmContext, body: GuaranteeReleaseDto) {
    return saveEvent(ctx, 'guarantee_release', body);
  }

  remitTax(ctx: FarmContext, body: RemitTaxDto) {
    return saveEvent(ctx, 'remit_tax', body);
  }

  electronicRecord(ctx: FarmContext, body: ElectronicRecordDto) {
    return saveEvent(ctx, 'electronic_record', body);
  }
}
