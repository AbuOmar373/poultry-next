import type { FarmUser, Mode, Translate } from '../common/context.js';
import type { FarmStore } from '../database/farm-store.js';
import type { EditDocumentDto } from './audit/dto/audit.dto.js';
import type { CancelDeliveryDto, CancelInvoicesDto, OrganizePurchasesDto, OrganizeSalesDto, InvoiceDeliveryDto, InvoicePaymentDto } from './accounting/dto/invoice.dto.js';
import type { PurchaseHoldDto } from './purchases/dto/purchases.dto.js';
import type {
  AccountingSettingsDto,
  ProfessionalSettingsDto,
  CostCenterDto,
  ImportAccountingDto,
  ReconcilePaymentsDto,
  SaveBudgetDto,
  InvoiceDraftDto,
  JournalEntryDto,
  PaymentEntryDto,
} from './accounting/dto/accounting.dto.js';
import type {
  AutoMatchBankDto,
  BankTransactionDto,
  BankOffsetDto,
  BankDirectoryDto,
  ChequeFormatDto,
  BankRulesDto,
  BankStatementDto,
  BankEntryDto,
  MatchBankDto,
  SaveClearancesDto,
  ScheduleBankDto,
  BankBalanceDto,
  BankClearanceDto,
  SyncBankDto,
} from './banking/dto/banking.dto.js';
import type { ClosePeriodDto, ReopenPeriodDto } from './periods/dto/periods.dto.js';
import type { FarmSettingsDto } from './settings/dto/settings.dto.js';
import type { ConfirmTaxDocumentDto, DiscardTaxDraftDto, PrepareTaxDocumentDto } from './tax/dto/tax.dto.js';

// Provider calls and PDF generation run only after commit. A network import
// resumes inside a fresh transaction that checks the user's session again.
type Resume = (work: (store: FarmStore, user: FarmUser) => Promise<unknown>) => Promise<unknown>;
export type ProviderJob = (resume: Resume) => Promise<unknown>;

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
  status(mode: Mode, month: string, accounts: unknown[], baseCurrency: string, bankFrom?: string): Promise<unknown>;
  balance(mode: Mode, body: BankBalanceDto, actor: string): Promise<unknown>;
  attachment(mode: Mode, code: string | null): Promise<unknown>;
  schedules(mode: Mode): Promise<unknown[]>;
  auto(mode: Mode, body: AutoMatchBankDto, actor: string, lang: string): Promise<unknown>;
  updateTransaction(mode: Mode, body: BankTransactionDto, actor: string): Promise<unknown>;
  offset(mode: Mode, body: BankOffsetDto, actor: string): Promise<unknown>;
  saveRules(mode: Mode, body: BankRulesDto, actor: string, lang: string): Promise<unknown>;
  ruleSettings(mode: Mode): Promise<{ rules?: unknown }>;
  schedule(mode: Mode, body: ScheduleBankDto, actor: string): Promise<unknown>;
  sync(mode: Mode, body: SyncBankDto, lang: string): Promise<ProviderJob>;
  createEntry(mode: Mode, body: BankEntryDto, actor: string, lang: string): Promise<{ ref: string; count: number }>;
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
  cancelledLedger(mode: Mode, month: string, data: object): Promise<object[]>;
  journalAutomation(mode: Mode, data: object): Promise<object>;
  journalEntry(mode: Mode, body: JournalEntryDto, actor: string, lang: string): Promise<object | null>;
  cancelledJournals(mode: Mode, month: string, data: object): Promise<object[]>;
  paymentEntry(mode: Mode, body: PaymentEntryDto, actor: string, lang: string): Promise<object | null>;
  cancelledPayments(mode: Mode, month: string): Promise<object[]>;
  purchasePayment(mode: Mode, body: InvoicePaymentDto, actor: string, lang: string): Promise<object>;
  purchaseReceipt(mode: Mode, body: InvoiceDeliveryDto, actor: string): Promise<object>;
  cancelPurchaseReceipt(mode: Mode, body: CancelDeliveryDto, actor: string): Promise<object>;
  cancelPurchases(mode: Mode, body: CancelInvoicesDto, actor: string, lang: string): Promise<{ count: number }>;
  organizePurchases(mode: Mode, body: OrganizePurchasesDto, actor: string): Promise<{ count: number } | null>;
  purchaseDraft(mode: Mode, body: InvoiceDraftDto, actor: string, lang: string): Promise<object | null>;
  cancelledPurchases(mode: Mode, month: string): Promise<object[]>;
  purchaseHold(mode: Mode, body: PurchaseHoldDto, actor: string): Promise<{ count: number }>;
  salesPayment(mode: Mode, body: InvoicePaymentDto, actor: string, lang: string): Promise<object>;
  salesDelivery(mode: Mode, body: InvoiceDeliveryDto, actor: string): Promise<object>;
  cancelSalesDelivery(mode: Mode, body: CancelDeliveryDto, actor: string): Promise<object>;
  cancelSales(mode: Mode, body: CancelInvoicesDto, actor: string, lang: string): Promise<{ count: number }>;
  organizeSales(mode: Mode, body: OrganizeSalesDto, actor: string): Promise<{ count: number } | null>;
  salesAssignees(language: string): Promise<{ username: string; name: string }[]>;
  shopUsers(language: string): Promise<{ username: string; name: string }[]>;
  monthly: MonthlyArchive;
  rates: ExchangeRates;
  bank: BankFeed;
  chequeTemplates: {
    list(mode: Mode, templates: unknown[]): Promise<unknown[]>;
    change(mode: Mode, body: ChequeFormatDto, actor: string): Promise<object | null>;
  };
  bankDirectory: {
    list(mode: Mode, data: unknown, state: unknown): Promise<unknown>;
    details(mode: Mode, ref: string|null, version: string|null, password: boolean): Promise<unknown>;
    change(mode: Mode, body: BankDirectoryDto, actor: string, lang: string): Promise<unknown>;
  };
  tax: TaxDocuments;
  importAccounting(mode: Mode, body: ImportAccountingDto, actor: string, lang: string): Promise<{ count: number }>;
  saveBudget(mode: Mode, body: SaveBudgetDto, actor: string): Promise<object | null>;
  reconcilePayments(mode: Mode, body: ReconcilePaymentsDto, actor: string, lang: string): Promise<{ count: number }>;
  saveClearances(mode: Mode, body: SaveClearancesDto, actor: string, lang: string): Promise<{ count: number }>;
  updateClearanceDates(mode: Mode, body: BankClearanceDto, actor: string, lang: string): Promise<{ count: number }>;
  saveAccountingSettings(mode: Mode, body: AccountingSettingsDto, actor: string): Promise<object | null>;
  saveCostCenter(mode: Mode, body: CostCenterDto, actor: string, lang: string): Promise<object | null>;
  saveProfessional(mode: Mode, body: ProfessionalSettingsDto, actor: string): Promise<object | null>;
  settings(mode: Mode, body: FarmSettingsDto, actor: string, lang: string, t: Translate): Promise<FarmSettingsDto>;
  salesDraft(mode: Mode, body: InvoiceDraftDto, actor: string, lang: string): Promise<object | null>;
  cancelledSales(mode: Mode, month: string): Promise<object[]>;
  voidEvent(mode: Mode, ref: string, reason: string, actor: string, lang: string): Promise<{ ref: string }>;
  documentEdits(mode: Mode, data: object, month: string): Promise<Record<string, {version: string; fields: string[]}>>;
  editDocument(mode: Mode, body: EditDocumentDto, actor: string, lang: string): Promise<{ref: string} | null>;
  getAudit(mode: Mode): Promise<unknown[]>;
  load(mode: Mode, includeVoided?: boolean): Promise<unknown>;
  inputTexts(mode: Mode): Promise<unknown>;
  connectionArchive(mode: Mode): Promise<{ bankFeed: unknown[]; taxDocuments: unknown[] }>;
}
