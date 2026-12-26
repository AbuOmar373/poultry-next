import { EventDto } from '../../../common/event.js';

export class CostCenterDto extends EventDto {
  name!: string;
}

export class FinanceBookDto extends EventDto {
  name!: string;
}

export class PaymentModeDto extends EventDto {
  name!: string;
}

export class PaymentTermDto extends EventDto {
  name!: string;
  days!: string | number;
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
    debit?: string | number;
    credit?: string | number;
  }[];
}

export class StatementTemplateDto extends EventDto {
  name!: string;
  accounts!: string[];
}

export class DunningTypeDto extends EventDto {
  name!: string;
}
