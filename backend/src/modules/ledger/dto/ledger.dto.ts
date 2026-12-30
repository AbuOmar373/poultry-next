import { EventDto } from '../../../common/event.js';

abstract class CashMovementDto extends EventDto {
  amount!: string | number;
  declare cashAccount?: string;
}

export class CapitalDto extends CashMovementDto {}
export class DrawDto extends CashMovementDto {}
export class OpenCashDto extends CashMovementDto {}

abstract class SettlementDto extends CashMovementDto {
  invoice!: string;
  declare settlementRateRef?: string;
  declare paymentRateRef?: string;
  declare fxAccount?: string;
}

export class PayDto extends SettlementDto {
  withholdingRate?: string | number;
  withholdingCategory?: string;
  withholdingGroup?: string;
}

export class ReceiveDto extends SettlementDto {}

export class OpenDueDto extends EventDto {
  party?: string;
  partyRef?: string;
  direction!: 'ar' | 'ap' | 'wages';
  amount!: string | number;
  declare dueDate?: string;
}

export class JournalDto extends EventDto {
  declare note: string;
  transfer?: boolean;
  lines!: { account: string; debit?: string | number; credit?: string | number;
    center?: string; book?: string; project?: string; dimensions?: Record<string, string> }[];
}

export class ReverseJournalDto extends EventDto {
  declare note: string;
  journalRef!: string;
}

abstract class InvoiceNoteDto extends EventDto {
  declare note: string;
  invoice!: string;
  lineNo?: string | number;
  amount!: string | number;
}

export class CreditNoteDto extends InvoiceNoteDto {}
export class DebitNoteDto extends InvoiceNoteDto {}

export class ExpenseDto extends EventDto {
  costItemId!: string;
  supplierBill?: string;
  party?: string;
  partyRef?: string;
  amount!: string | number;
  admin?: 'yes' | 'no';
  flock?: string;
  declare dueDate?: string;
}

export class ClearanceDto extends EventDto {
  transactionRef!: string;
  allocatedAmount?: number;
  lineNo?: number;
  declare cashAccount: string;
}
