export class CreateAccountDto {
  code!: string;
  name!: string;
  group!: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  parent?: string;
  cash?: boolean;
  isGroup?: boolean;
}
