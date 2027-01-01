import { EventDto } from '../../../common/event.js';

export class CostCenterDto extends EventDto {
  name!: string;
  parentCenter?: string;
  centerNumber?: string;
  disabled?: boolean;
  isGroup?: boolean;
}

export class FinanceBookDto extends EventDto {
  name!: string;
}

export class PaymentModeDto extends EventDto {
  name!: string;
  modeType?: 'cash' | 'bank' | 'general';
  isCheque?: boolean;
  defaultAccount?: string;
}

export class PaymentTermDto extends EventDto {
  name!: string;
  days?: string | number;
  installments?: { days: string | number; percent: string | number }[];
}

export class TaxTemplateDto extends EventDto {
  name!: string;
  appliesTo!: 'purchase' | 'sale' | 'pay';
  percent!: string | number;
}

export class JournalTemplateDto extends EventDto {
  name!: string;
  lines!: {
    account: string;
    center?: string;
    book?: string;
    project?: string;
    dimensions?: Record<string, string>;
    debit?: string | number;
    credit?: string | number;
  }[];
}

export class StatementTemplateDto extends EventDto {
  name!: string;
  accounts?: string[];
  categories?: string[];
}

export class DunningTypeDto extends EventDto {
  name!: string;
}
