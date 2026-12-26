class BankAccountDto {
  cashAccount?: string;
  fxAccount?: string;
}

export class AutoMatchBankDto extends BankAccountDto {
  from!: string;
  to!: string;
  manual?: boolean;
  autoPartial?: boolean;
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
  rows?: {reference: string; date: string; amount: number}[];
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
