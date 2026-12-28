import { EventDto } from '../../../common/event.js';

export class AdvanceDto extends EventDto {
  direction!: 'ar' | 'ap';
  employee?: boolean;
  amount!: string | number;
  // A previous invoice or advance can supply the original party name.
  party?: string;
  partyRef?: string;
  cashAccount?: string;
  fxAccount?: string;
  paymentRateRef?: string;
}

export class AllocateAdvanceDto extends EventDto {
  // Decimal amounts in the original denominations. The server recomputes
  // the invoice equivalent from the posted quote references.
  paymentRateRef?: string;
  settlementRateRef?: string;
  invoiceAmount?: string | number;
  invoice!: string;
  transactionRef!: string;
  amount!: string | number;
}

export class RefundAdvanceDto extends EventDto {
  transactionRef!: string;
  amount!: string | number;
  cashAccount?: string;
  fxAccount?: string;
  paymentRateRef?: string;
}

export class UnlinkPaymentDto extends EventDto {
  invoice!: string;
  transactionRef!: string;
  declare note: string;
}

export class PaymentRequestDto extends EventDto {
  invoice!: string;
}

export class PaymentOrderDto extends EventDto {
  invoice!: string;
}

export class DunningDto extends EventDto {
  invoice!: string;
}

export class InvoiceFinanceDto extends EventDto {
  invoice!: string;
  cashAccount!: string;
  bank!: string;
  dueDate!: string;
  amount!: string | number;
  fee!: string | number;
}

export class FinanceRepayDto extends EventDto {
  transactionRef!: string;
  cashAccount!: string;
  amount!: string | number;
}

export class BankGuaranteeDto extends EventDto {
  party?: string;
  partyRef?: string;
  bank!: string;
  dueDate!: string;
  cashAccount!: string;
  amount!: string | number;
  cover!: string | number;
}

export class GuaranteeReleaseDto extends EventDto {
  transactionRef!: string;
  cashAccount!: string;
}

export class RemitTaxDto extends EventDto {
  transactionRef!: string;
  amount!: string | number;
  cashAccount?: string;
  fxAccount?: string;
  paymentRateRef?: string;
}

export class ElectronicRecordDto extends EventDto {
  invoice!: string;
  externalRef!: string;
}
