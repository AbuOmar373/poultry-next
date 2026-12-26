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
  lines!: { account: string; debit?: string | number; credit?: string | number }[];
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
  expenseItem?: string;
  category?: string;
  party?: string;
  partyRef?: string;
  amount!: string | number;
  admin?: 'yes' | 'no';
  wages?: 'yes' | 'no';
  flock?: string;
  declare dueDate?: string;
}

export class ClearanceDto extends EventDto {
  transactionRef!: string;
  declare cashAccount: string;
}
