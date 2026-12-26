import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  CostCenterDto,
  FinanceBookDto,
  PaymentModeDto,
  PaymentTermDto,
  TaxTemplateDto,
  JournalTemplateDto,
  StatementTemplateDto,
  DunningTypeDto,
} from './dto/ledger-templates.dto.js';
import { LedgerTemplatesService } from './ledger-templates.service.js';

@Controller('api')
@FarmEntry()
export class LedgerTemplatesController {
  constructor(private readonly ledgerTemplates: LedgerTemplatesService) {}

  @Post('ledger-templates/cost-center')
  costCenter(@Context() ctx: FarmContext, @Body() body: CostCenterDto) {
    return this.ledgerTemplates.costCenter(ctx, body);
  }

  @Post('ledger-templates/finance-book')
  financeBook(@Context() ctx: FarmContext, @Body() body: FinanceBookDto) {
    return this.ledgerTemplates.financeBook(ctx, body);
  }

  @Post('ledger-templates/payment-mode')
  paymentMode(@Context() ctx: FarmContext, @Body() body: PaymentModeDto) {
    return this.ledgerTemplates.paymentMode(ctx, body);
  }

  @Post('ledger-templates/payment-term')
  paymentTerm(@Context() ctx: FarmContext, @Body() body: PaymentTermDto) {
    return this.ledgerTemplates.paymentTerm(ctx, body);
  }

  @Post('ledger-templates/tax-template')
  taxTemplate(@Context() ctx: FarmContext, @Body() body: TaxTemplateDto) {
    return this.ledgerTemplates.taxTemplate(ctx, body);
  }

  @Post('ledger-templates/journal-template')
  journalTemplate(@Context() ctx: FarmContext, @Body() body: JournalTemplateDto) {
    return this.ledgerTemplates.journalTemplate(ctx, body);
  }

  @Post('ledger-templates/statement-template')
  statementTemplate(@Context() ctx: FarmContext, @Body() body: StatementTemplateDto) {
    return this.ledgerTemplates.statementTemplate(ctx, body);
  }

  @Post('ledger-templates/dunning-type')
  dunningType(@Context() ctx: FarmContext, @Body() body: DunningTypeDto) {
    return this.ledgerTemplates.dunningType(ctx, body);
  }
}
