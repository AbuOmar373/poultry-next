class BankAccountDto {
  cashAccount?: string;
  fxAccount?: string;
}

export class AutoMatchBankDto {
  fxAccount!: string;
  from!: string;
  to!: string;
}

export class ScheduleBankDto extends BankAccountDto {
  connectionId!: string;
  enabled!: boolean;
  time?: string;
  lookback?: number;
  autoMatch?: boolean;
}

export class SyncBankDto extends BankAccountDto {
  from!: string;
  to!: string;
  autoMatch?: boolean;
}

export class MatchBankDto extends BankAccountDto {
  id!: string;
  transactionRef!: string;
  ref!: string;
}

export class SaveClearancesDto extends BankAccountDto {
  currency?: string;
  precision?: number;
  entries!: {
    ref: string;
    transactionRef: string;
    date: string;
    amount: number;
  }[];
}
