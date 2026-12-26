export class CreateAccountDto {
  code?: string;
  originalCode?: string;
  number?: string;
  name?: string;
  group?: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  parent?: string;
  cash?: boolean;
  isGroup?: boolean;
  accountType?: string;
  category?: string;
  taxRate?: string;
  frozen?: boolean;
  disabled?: boolean;
  balanceMustBe?: '' | 'Debit' | 'Credit';
  includeInGross?: boolean;
  version?: number;
  remove?: boolean;
}
