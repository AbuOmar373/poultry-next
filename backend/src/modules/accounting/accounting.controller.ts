import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData, TranslatedInput } from '../../common/route.js';
import {
  ImportAccountingDto,
  InvoiceDraftDto,
  JournalEntryDto,
  PaymentEntryDto,
  SaveBudgetDto,
  ReconcilePaymentsDto,
  AccountingSettingsDto,
  ProfessionalSettingsDto,
  CostCenterDto,
  VoidEventDto,
} from './dto/accounting.dto.js';
import { AccountingService } from './accounting.service.js';

@Controller('api')
@FarmData()
export class AccountingController {
  constructor(private readonly accounting: AccountingService) {}

  @Post('accounting/import')
  @TranslatedInput()
  importRows(@Context() ctx: FarmContext, @Body() body: ImportAccountingDto) {
    return this.accounting.importRows(ctx, body);
  }

  @Post('accounting/budget')
  saveBudget(@Context() ctx: FarmContext, @Body() body: SaveBudgetDto) {
    return this.accounting.saveBudget(ctx, body);
  }

  @Post('accounting/reconcile')
  reconcilePayments(@Context() ctx: FarmContext, @Body() body: ReconcilePaymentsDto) {
    return this.accounting.reconcilePayments(ctx, body);
  }

  @Post('accounting/settings')
  saveSettings(@Context() ctx: FarmContext, @Body() body: AccountingSettingsDto) {
    return this.accounting.saveSettings(ctx, body);
  }

  @Post('accounting/cost-center')
  @TranslatedInput()
  saveCostCenter(@Context() ctx: FarmContext, @Body() body: CostCenterDto) {
    return this.accounting.saveCostCenter(ctx, body);
  }

  @Post('accounting/professional')
  saveProfessional(@Context() ctx: FarmContext, @Body() body: ProfessionalSettingsDto) {
    return this.accounting.saveProfessional(ctx, body);
  }

  @Post('accounting/sales-draft')
  @TranslatedInput()
  salesDraft(@Context() ctx: FarmContext, @Body() body: InvoiceDraftDto) {
    return this.accounting.invoiceDraft(ctx, body, 'salesDraft');
  }

  @Post('accounting/purchase-draft')
  @TranslatedInput()
  purchaseDraft(@Context() ctx: FarmContext, @Body() body: InvoiceDraftDto) {
    return this.accounting.invoiceDraft(ctx, body, 'purchaseDraft');
  }

  @Post('accounting/journal-entry')
  @TranslatedInput()
  journalEntry(@Context() ctx: FarmContext, @Body() body: JournalEntryDto) {
    return this.accounting.entry(ctx, body, 'journalEntry');
  }

  @Post('accounting/payment-entry')
  @TranslatedInput()
  paymentEntry(@Context() ctx: FarmContext, @Body() body: PaymentEntryDto) {
    return this.accounting.entry(ctx, body, 'paymentEntry');
  }

  @Post('void')
  voidEvent(@Context() ctx: FarmContext, @Body() body: VoidEventDto) {
    return this.accounting.voidEvent(ctx, body);
  }
}
