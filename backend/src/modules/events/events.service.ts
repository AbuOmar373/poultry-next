import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { requireRole } from '../../common/permissions.js';
import type { SaveEventDto } from './dto/events.dto.js';
import { FlocksService } from '../flocks/flocks.service.js';
import { ProductionService } from '../production/production.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { SalesService } from '../sales/sales.service.js';
import { PurchasesService } from '../purchases/purchases.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { ForeignCurrencyService } from '../foreign-currency/foreign-currency.service.js';
import { EquityService } from '../equity/equity.service.js';
import { AccrualsService } from '../accruals/accruals.service.js';
import { CollectionsService } from '../collections/collections.service.js';
import { BankInstrumentsService } from '../bank-instruments/bank-instruments.service.js';
import { LedgerTemplatesService } from '../ledger-templates/ledger-templates.service.js';

// Keep the public /event contract while routing every movement to its owning service.
@Injectable()
export class EventsService {
  constructor(
    private readonly flocks: FlocksService,
    private readonly production: ProductionService,
    private readonly inventory: InventoryService,
    private readonly assets: AssetsService,
    private readonly sales: SalesService,
    private readonly purchases: PurchasesService,
    private readonly ledger: LedgerService,
    private readonly foreignCurrency: ForeignCurrencyService,
    private readonly equity: EquityService,
    private readonly accruals: AccrualsService,
    private readonly collections: CollectionsService,
    private readonly bankInstruments: BankInstrumentsService,
    private readonly ledgerTemplates: LedgerTemplatesService,
  ) {}

  save(ctx: FarmContext, { event }: SaveEventDto) {
    switch (event?.type) {
      case 'flock': return this.flocks.create(ctx, event);
      case 'open_flock': return this.flocks.opening(ctx, event);
      case 'ready': return this.flocks.startProduction(ctx, event);
      case 'mortality': return this.flocks.mortality(ctx, event);
      case 'dispose': return this.flocks.dispose(ctx, event);
      case 'daily': return this.production.daily(ctx, event);
      case 'egg_waste': return this.production.eggWaste(ctx, event);
      case 'open_egg': return this.production.openEgg(ctx, event);
      case 'consume': return this.inventory.consume(ctx, event);
      case 'transfer': return this.inventory.transfer(ctx, event);
      case 'waste': return this.inventory.waste(ctx, event);
      case 'stock_issue': return this.inventory.materialIssue(ctx, event);
      case 'stock_receipt': return this.inventory.materialReceipt(ctx, event);
      case 'adjust': return this.inventory.adjust(ctx, event);
      case 'open_stock': return this.inventory.openStock(ctx, event);
      case 'asset': return this.assets.create(ctx, event);
      case 'asset_edit': return this.assets.assetEdit(ctx, event);
      case 'asset_add': return this.assets.assetAdd(ctx, event);
      case 'asset_ready': return this.assets.assetReady(ctx, event);
      case 'open_asset': return this.assets.openAsset(ctx, event);
      case 'sale': return this.sales.create(ctx, event);
      case 'purchase': return this.purchases.create(ctx, event);
      case 'return_item': return this.purchases.returnItem(ctx, event);
      case 'capital': return this.ledger.capital(ctx, event);
      case 'draw': return this.ledger.draw(ctx, event);
      case 'pay': return this.ledger.pay(ctx, event);
      case 'receive': return this.ledger.receive(ctx, event);
      case 'open_cash': return this.ledger.openCash(ctx, event);
      case 'open_due': return this.ledger.openDue(ctx, event);
      case 'journal': return this.ledger.journal(ctx, event);
      case 'reverse_journal': return this.ledger.reverseJournal(ctx, event);
      case 'credit_note': return this.ledger.creditNote(ctx, event);
      case 'debit_note': return this.ledger.debitNote(ctx, event);
      case 'expense': return this.ledger.expense(ctx, event);
      case 'clearance': return this.ledger.clearance(ctx, event);
      case 'fx_account': return this.foreignCurrency.fxAccount(ctx, event);
      case 'fx_rate': return this.foreignCurrency.fxRate(ctx, event);
      case 'fx_clearance': return this.foreignCurrency.fxClearance(ctx, event);
      case 'fx_buy': return this.foreignCurrency.fxBuy(ctx, event);
      case 'fx_sell': return this.foreignCurrency.fxSell(ctx, event);
      case 'fx_revalue': return this.foreignCurrency.fxRevalue(ctx, event);
      case 'shareholder': return this.equity.shareholder(ctx, event);
      case 'share_type': return this.equity.shareType(ctx, event);
      case 'share_issue': return this.equity.shareIssue(ctx, event);
      case 'share_transfer': return this.equity.shareTransfer(ctx, event);
      case 'share_redeem': return this.equity.shareRedeem(ctx, event);
      case 'deferred_contract': return this.accruals.deferredContract(ctx, event);
      case 'subscription_plan': return this.accruals.subscriptionPlan(ctx, event);
      case 'subscription': return this.accruals.subscription(ctx, event);
      case 'subscription_charge': return this.accruals.subscriptionCharge(ctx, event);
      case 'subscription_stop': return this.accruals.subscriptionStop(ctx, event);
      case 'advance': return this.collections.advance(ctx, event);
      case 'allocate_advance': return this.collections.allocateAdvance(ctx, event);
      case 'refund_advance': return this.collections.refundAdvance(ctx, event);
      case 'unlink_payment': return this.collections.unlinkPayment(ctx, event);
      case 'payment_request': return this.collections.paymentRequest(ctx, event);
      case 'payment_order': return this.collections.paymentOrder(ctx, event);
      case 'dunning': return this.collections.dunning(ctx, event);
      case 'invoice_finance': return this.collections.invoiceFinance(ctx, event);
      case 'finance_repay': return this.collections.financeRepay(ctx, event);
      case 'bank_guarantee': return this.collections.bankGuarantee(ctx, event);
      case 'guarantee_release': return this.collections.guaranteeRelease(ctx, event);
      case 'remit_tax': return this.collections.remitTax(ctx, event);
      case 'electronic_record': return this.collections.electronicRecord(ctx, event);
      case 'bank_profile': return this.bankInstruments.bankProfile(ctx, event);
      case 'cheque_template': return this.bankInstruments.chequeTemplate(ctx, event);
      case 'cheque_issue': return this.bankInstruments.chequeIssue(ctx, event);
      case 'cheque_clearance': return this.bankInstruments.chequeClearance(ctx, event);
      case 'cost_center': return this.ledgerTemplates.costCenter(ctx, event);
      case 'finance_book': return this.ledgerTemplates.financeBook(ctx, event);
      case 'payment_mode': return this.ledgerTemplates.paymentMode(ctx, event);
      case 'payment_term': return this.ledgerTemplates.paymentTerm(ctx, event);
      case 'tax_template': return this.ledgerTemplates.taxTemplate(ctx, event);
      case 'journal_template': return this.ledgerTemplates.journalTemplate(ctx, event);
      case 'statement_template': return this.ledgerTemplates.statementTemplate(ctx, event);
      case 'dunning_type': return this.ledgerTemplates.dunningType(ctx, event);
      default:
        // Preserve the authorization response for unknown/missing movement types.
        requireRole(false);
    }
  }
}
