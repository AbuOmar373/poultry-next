import type { FarmUser, Mode, Translate } from '../common/context.js';
import type { FarmStore } from '../database/farm-store.js';
import type { CancelDeliveryDto, CancelInvoicesDto, OrganizeInvoicesDto, InvoiceDeliveryDto, InvoicePaymentDto } from './accounting/dto/invoice.dto.js';
import type { PurchaseHoldDto } from './purchases/dto/purchases.dto.js';
import type {
  AccountingSettingsDto,
  ProfessionalSettingsDto,
  ImportAccountingDto,
  ReconcilePaymentsDto,
  SaveBudgetDto,
  InvoiceDraftDto,
} from './accounting/dto/accounting.dto.js';
import type {
  AutoMatchBankDto,
  BankStatementDto,
  MatchBankDto,
  SaveClearancesDto,
  ScheduleBankDto,
  SyncBankDto,
} from './banking/dto/banking.dto.js';
import type { ClosePeriodDto, ReopenPeriodDto } from './periods/dto/periods.dto.js';
import type { FarmSettingsDto } from './settings/dto/settings.dto.js';
import type { ConfirmTaxDocumentDto, DiscardTaxDraftDto, PrepareTaxDocumentDto } from './tax/dto/tax.dto.js';

// Provider calls and PDF generation run only after commit. A network import
// resumes inside a fresh transaction that checks the user's session again.
type Resume = (work: (store: FarmStore, user: FarmUser) => Promise<unknown>) => Promise<unknown>;
type ProviderJob = (resume: Resume) => Promise<unknown>;

interface Report {
  month: string;
  version: number;
  status: 'current' | 'reopened' | 'superseded';
  pdfStatus: 'pending' | 'ready' | 'failed';
}
interface ReportResult {
  report: Report;
  jobs: { tenant_id: string; mode: Mode; month: string; version: number }[];
  closedThrough?: string;
}

interface MonthlyArchive {
  list(mode: Mode, month: string | null): Promise<Report[]>;
  currentVersion(mode: Mode, month: string): Promise<number | null>;
  read(mode: Mode, month: string | null, version: string | null): Promise<{ report: Report | null; snapshot: unknown }>;
  download(mode: Mode, month: string | null, version: string | null): Promise<{ bytes: Buffer<ArrayBuffer>; name: string }>;
  reconstruct(mode: Mode, month: string, actor: string): Promise<ReportResult>;
  retry(mode: Mode, month: string, version: string | number): Promise<ReportResult>;
  close(mode: Mode, body: ClosePeriodDto, user: FarmUser, t: Translate): Promise<ReportResult>;
  reopen(mode: Mode, body: ReopenPeriodDto, actor: string): Promise<{ closedThrough: string }>;
}

interface BankFeed {
  localStatement(mode: Mode, body: BankStatementDto, actor: string): Promise<{ count: number }>;
  status(mode: Mode, month: string, accounts: unknown[], baseCurrency: string): Promise<unknown>;
  schedules(mode: Mode): Promise<unknown[]>;
  auto(mode: Mode, body: AutoMatchBankDto, actor: string, lang: string): Promise<unknown>;
  schedule(mode: Mode, body: ScheduleBankDto, actor: string): Promise<unknown>;
  sync(mode: Mode, body: SyncBankDto, lang: string): Promise<ProviderJob>;
  match(mode: Mode, body: MatchBankDto, actor: string, lang: string): Promise<{ ref: string } | { count: number }>;
  statement(mode: Mode, body: SaveClearancesDto, actor: string, lang: string): Promise<{ count: number }>;
}

interface ExchangeRates {
  status(mode: Mode): Promise<unknown>;
  settings(mode: Mode, enabled: boolean, actor: string): Promise<unknown>;
  sync(mode: Mode, date: string): Promise<ProviderJob>;
}

interface TaxDocuments {
  status(mode: Mode, month: string, baseCurrency: string): Promise<unknown>;
  details(mode: Mode, uuid: string | null): Promise<unknown>;
  prepare(mode: Mode, body: PrepareTaxDocumentDto, actor: string): Promise<{ uuid: string; status: 'draft' }>;
  discard(mode: Mode, body: DiscardTaxDraftDto, actor: string): Promise<{ ok: true }>;
  sign(mode: Mode, body: ConfirmTaxDocumentDto, actor: string): Promise<ProviderJob>;
  send(mode: Mode, body: ConfirmTaxDocumentDto, actor: string): Promise<ProviderJob>;
}

export interface FinanceStore {
  purchasePayment(mode: Mode, body: InvoicePaymentDto, actor: string, lang: string): Promise<object>;
  purchaseReceipt(mode: Mode, body: InvoiceDeliveryDto, actor: string): Promise<object>;
  cancelPurchaseReceipt(mode: Mode, body: CancelDeliveryDto, actor: string): Promise<object>;
  cancelPurchases(mode: Mode, body: CancelInvoicesDto, actor: string, lang: string): Promise<{ count: number }>;
  organizePurchases(mode: Mode, body: OrganizeInvoicesDto, actor: string): Promise<{ count: number } | null>;
  purchaseDraft(mode: Mode, body: InvoiceDraftDto, actor: string, lang: string): Promise<object | null>;
  cancelledPurchases(mode: Mode, month: string): Promise<object[]>;
  purchaseHold(mode: Mode, body: PurchaseHoldDto, actor: string): Promise<{ count: number }>;
  salesPayment(mode: Mode, body: InvoicePaymentDto, actor: string, lang: string): Promise<object>;
  salesDelivery(mode: Mode, body: InvoiceDeliveryDto, actor: string): Promise<object>;
  cancelSalesDelivery(mode: Mode, body: CancelDeliveryDto, actor: string): Promise<object>;
  cancelSales(mode: Mode, body: CancelInvoicesDto, actor: string, lang: string): Promise<{ count: number }>;
  organizeSales(mode: Mode, body: OrganizeInvoicesDto, actor: string): Promise<{ count: number } | null>;
  salesAssignees(language: string): Promise<{ username: string; name: string }[]>;
  monthly: MonthlyArchive;
  rates: ExchangeRates;
  bank: BankFeed;
  tax: TaxDocuments;
  importAccounting(mode: Mode, body: ImportAccountingDto, actor: string, lang: string): Promise<{ count: number }>;
  saveBudget(mode: Mode, body: SaveBudgetDto, actor: string): Promise<object | null>;
  reconcilePayments(mode: Mode, body: ReconcilePaymentsDto, actor: string, lang: string): Promise<{ count: number }>;
  saveClearances(mode: Mode, body: SaveClearancesDto, actor: string, lang: string): Promise<{ count: number }>;
  saveAccountingSettings(mode: Mode, body: AccountingSettingsDto, actor: string): Promise<object | null>;
  saveProfessional(mode: Mode, body: ProfessionalSettingsDto, actor: string): Promise<object | null>;
  settings(mode: Mode, body: FarmSettingsDto, actor: string, lang: string, t: Translate): Promise<FarmSettingsDto>;
  salesDraft(mode: Mode, body: InvoiceDraftDto, actor: string, lang: string): Promise<object | null>;
  cancelledSales(mode: Mode, month: string): Promise<object[]>;
  voidEvent(mode: Mode, ref: string, reason: string, actor: string, lang: string): Promise<{ ref: string }>;
  getAudit(mode: Mode): Promise<unknown[]>;
  load(mode: Mode, includeVoided?: boolean): Promise<unknown>;
  inputTexts(mode: Mode): Promise<unknown>;
  connectionArchive(mode: Mode): Promise<{ bankFeed: unknown[]; taxDocuments: unknown[] }>;
}
