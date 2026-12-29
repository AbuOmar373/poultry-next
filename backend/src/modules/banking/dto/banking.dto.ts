import type { ChequeTemplateDto } from '../../bank-instruments/dto/bank-instruments.dto.js';

export class ChequeFormatDto {
  action!: 'save' | 'publish';
  ref!: string;
  version!: number;
  template?: Omit<ChequeTemplateDto, 'ref' | 'date'>;
}

export class BankDirectoryDto {
  action!: 'save'|'import'|'enable'|'disable'|'default'|'delete'|'link'|'unlink';
  account?: Record<string, unknown>;
  rows?: Record<string, unknown>[];
  ref?: string;
  version?: number;
  reason?: string;
  confirm?: boolean;
}

class BankAccountDto {
  cashAccount?: string;
  fxAccount?: string;
}

export class BankRulesDto {
  version!: number;
  action!: 'save' | 'remove' | 'move' | 'preferences' | 'run';
  id?: string;
  priority?: number;
  preferences?: {transferDays: number; automatic: boolean; partyMatching: boolean; fuzzy: boolean};
  from?: string;
  month?: string;
  rule?: {
    name: string;
    description: string;
    direction: 'any' | 'deposit' | 'withdrawal';
    min: string;
    max: string;
    checks: {check: 'contains' | 'starts' | 'ends' | 'regex'; value: string}[];
    kind: 'journal' | 'payment' | 'transfer';
    account?: string;
    partyRef?: string;
    lines?: {account: string; debit: string; credit: string; center?: string; remark?: string}[];
  };
}

export class BankOffsetDto extends BankAccountDto {
  currency!: string;
  precision!: number;
  rows?: {id: string; date: string; amount: number; remainingAmount: number; manual?: boolean}[];
  allocatedAmount?: number;
  ref?: string;
  reason?: string;
}

export class BankTransactionDto extends BankAccountDto {
  id!: string;
  manual?: boolean;
  date!: string;
  amount!: number;
  remainingAmount!: number;
  currency!: string;
  precision!: number;
  version!: number;
  reference?: string;
  comment?: string;
  partyType?: 'customer' | 'supplier' | 'employee' | 'other' | '';
  party?: string;
  partyRef?: string;
}

export class AutoMatchBankDto extends BankAccountDto {
  reconciliation?: boolean;
  from!: string;
  to!: string;
  referenceFrom?: string;
  referenceTo?: string;
  manual?: boolean;
  autoPartial?: boolean;
}

export class BankClearanceDto extends BankAccountDto {
  currency!: string;
  precision!: number;
  from!: string;
  to!: string;
  basis!: 'posting' | 'reference';
  includeCleared!: boolean;
  includeInvoices!: boolean;
  reason?: string;
  entries!: {
    transactionRef: string;
    lineNo?: number;
    postingDate: string;
    amount: number;
    clearanceRef: string | null;
    previousDate: string | null;
    chequeRef: string | null;
    referenceDate: string;
    date: string | null;
  }[];
}

export class BankBalanceDto extends BankAccountDto {
  currency!: string;
  precision!: number;
  date!: string;
  amount!: number | null;
  version!: number;
}

export class ScheduleBankDto extends BankAccountDto {
  connectionId!: string;
  enabled!: boolean;
  time?: string;
  lookback?: number;
  autoMatch?: boolean;
  autoPartial?: boolean;
}

export class SyncBankDto extends BankAccountDto {
  from!: string;
  to!: string;
  autoMatch?: boolean;
  autoPartial?: boolean;
}

export class BankEntryDto extends BankAccountDto {
  kind!: 'journal' | 'payment' | 'transfer';
  ref!: string;
  postingDate?: string;
  referenceDate?: string;
  manual?: boolean;
  currency!: string;
  precision!: number;
  rows!: { id: string; date: string; amount: number; remainingAmount: number }[];
  peer?: { id: string; date: string; amount: number; remainingAmount: number; cashAccount: string; manual?: boolean };
  attachments?: { name: string; data: string }[];
  note?: string;
  referenceNo?: string;
  account?: string;
  book?: string;
  center?: string;
  dimensions?: Record<string, string>;
  fee?: string;
  feeAccount?: string;
  paymentMode?: string;
  party?: string;
  partyRef?: string;
  paymentRateRef?: string;
  settlementRateRef?: string;
  advanceAmount?: number;
  entries?: { invoice: string; amount: string }[];
  lines?: { account: string; debit?: string; credit?: string; center?: string; remark?: string }[];
}

interface BankAllocation {
  id: string;
  transactionRef: string;
  lineNo?: number;
  ref: string;
  allocatedAmount: number;
}

export class MatchBankDto extends BankAccountDto {
  manual?: boolean;
  id?: string;
  transactionRef?: string;
  lineNo?: number;
  ref?: string;
  allocatedAmount?: number;
  allocations?: BankAllocation[];
}

export class BankStatementDto extends BankAccountDto {
  currency!: string;
  precision!: number;
  rows?: {reference: string; date: string; amount: number; memo?: string}[];
  removeId?: string;
  reason?: string;
}

export class SaveClearancesDto extends BankAccountDto {
  currency?: string;
  precision?: number;
  entries!: {
    ref: string;
    transactionRef: string;
    lineNo?: number;
    date: string;
    amount: number;
    allocatedAmount?: number;
  }[];
}
