import { EventDto } from '../../../common/event.js';

export class BankProfileDto extends EventDto {
  name!: string;
  cashAccount?: string;
  fxAccount?: string;
  accountType!: string;
  subtype?: string;
  accountTail!: string;
}

export class ChequeTemplateDto extends EventDto {
  name!: string;
  width!: string | number;
  height!: string | number;
  dateLeft!: string | number;
  dateTop!: string | number;
  payeeLeft!: string | number;
  payeeTop!: string | number;
  amountLeft!: string | number;
  amountTop!: string | number;
  paper?: 'regular' | 'A4';
  compact?: 'yes';
  offsetTop?: string | number;
  wordsLeft?: string | number;
  wordsTop?: string | number;
  wordsWidth?: string | number;
  wordsSpacing?: string | number;
  signatureLeft?: string | number;
  signatureTop?: string | number;
  accountLeft?: string | number;
  accountTop?: string | number;
  crossingLeft?: string | number;
  crossingTop?: string | number;
  crossingText?: string;
}

export class ChequeIssueDto extends EventDto {
  paymentRef!: string;
  templateRef!: string;
  chequeDate!: string;
  chequeNo!: string;
  payee!: string;
}

export class ChequeClearanceDto extends EventDto {
  transactionRef!: string;
  allocatedAmount?: number;
}
