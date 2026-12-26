import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  CostCenterDto,
  FinanceBookDto,
  PaymentModeDto,
  PaymentTermDto,
  TaxTemplateDto,
  JournalTemplateDto,
  StatementTemplateDto,
  DunningTypeDto,
} from './dto/ledger-templates.dto.js';

@Injectable()
export class LedgerTemplatesService {
  costCenter(ctx: FarmContext, body: CostCenterDto) {
    return saveEvent(ctx, 'cost_center', body);
  }

  financeBook(ctx: FarmContext, body: FinanceBookDto) {
    return saveEvent(ctx, 'finance_book', body);
  }

  paymentMode(ctx: FarmContext, body: PaymentModeDto) {
    return saveEvent(ctx, 'payment_mode', body);
  }

  paymentTerm(ctx: FarmContext, body: PaymentTermDto) {
    return saveEvent(ctx, 'payment_term', body);
  }

  taxTemplate(ctx: FarmContext, body: TaxTemplateDto) {
    return saveEvent(ctx, 'tax_template', body);
  }

  journalTemplate(ctx: FarmContext, body: JournalTemplateDto) {
    return saveEvent(ctx, 'journal_template', body);
  }

  statementTemplate(ctx: FarmContext, body: StatementTemplateDto) {
    return saveEvent(ctx, 'statement_template', body);
  }

  dunningType(ctx: FarmContext, body: DunningTypeDto) {
    return saveEvent(ctx, 'dunning_type', body);
  }
}
