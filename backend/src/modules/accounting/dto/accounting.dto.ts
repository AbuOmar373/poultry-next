import type { CreateAccountDto } from '../../accounts/dto/accounts.dto.js';

export class OpeningInvoiceRowDto {
  ref!: string;
  party!: string;
  direction!: 'ar' | 'ap' | 'wages';
  amount!: string | number;
  dueDate?: string;
  note?: string;
}

export class ImportAccountingDto {
  kind!: 'account' | 'opening';
  rows!: CreateAccountDto[] | OpeningInvoiceRowDto[];
}

export class SaveBudgetDto {
  month!: string;
  version!: number;
  targets!: { account: string; amount: string | number }[];
}

export class ReconcilePaymentsDto {
  date!: string;
  entries!: {
    ref: string;
    transactionRef: string;
    invoice: string;
    amount: number;
    currency?: string;
    precision?: number;
    invoiceAmount?: number;
    invoiceCurrency?: string;
    invoicePrecision?: number;
    paymentRateRef?: string;
    settlementRateRef?: string;
  }[];
}

export class AccountingSettingsDto {
  version!: number;
  periodicFrom?: string;
  ageingRange?: string;
  cashAccount!: string;
  saleDays!: string | number;
  purchaseDays!: string | number;
  saleTax!: string | number;
  purchaseTax!: string | number;
}

export class CostCenterDto {
  action!: 'edit' | 'delete' | 'merge' | 'import';
  ref?: string;
  version?: number;
  values?: { name?: string; centerNumber?: string; parentCenter?: string; isGroup?: boolean; disabled?: boolean };
  reason?: string;
  target?: string;
  targetVersion?: number;
  rows?: Record<string, unknown>[];
}

export class ProfessionalSettingsDto {
  kind!: 'company' | 'fiscal-year' | 'dimension' | 'account-category' | 'item-tax' | 'tax-rule' | 'tax-withholding-category'
    | 'budget-document' | 'budget-commitment' | 'budget-policy'
    | 'distribution' | 'distribution-target' | 'annual-budget' | 'allocation' | 'policy' | 'subscriptions' | 'custom-dimension'
    | 'sales-tax-template' | 'purchase-tax-template' | 'item-tax-template';
  code!: string;
  version!: number;
  values!: Record<string, unknown>;
}

export class InvoiceDraftDto {
  action!: 'save' | 'submit' | 'delete';
  originalRef?: string;
  version?: number;
  payment?: { cashAccount: string; amount: number };
  // Editors may save an incomplete document. The posting service still
  // validates the entire invoice and recalculates inventory on submission.
  event?: Record<string, unknown>;
  drafts?: { originalRef: string; version: number }[];
}

export class VoidEventDto {
  ref!: string;
  reason!: string;
}

class EntryCommandDto<Extra extends string = never> {
  action!: 'save' | 'submit' | 'delete' | 'cancel' | 'organize' | Extra;
  originalRef?: string;
  version?: number;
  event?: Record<string, unknown>;
  drafts?: { originalRef: string; version: number }[];
  refs?: string[];
  reason?: string;
  entries?: { ref: string; version: number }[];
  tags?: string;
  assignee?: string;
}

export class PaymentEntryDto extends EntryCommandDto<'previewPayables' | 'draftPayables'> {
  date?: string;
  token?: string;
}
export class JournalEntryDto extends EntryCommandDto<'grant' | 'pair' | 'repeat' | 'disposal'> {
  asset?: string;
  lossAccount?: string;
  date?: string;
  sender?: string;
  enabled?: boolean;
  debit?: string;
  credit?: string;
  limit?: string;
  expires?: string;
  rateRef?: string;
  target?: string;
  grantVersion?: number;
  operation?: 'configure' | 'pause' | 'resume';
  start?: string;
  end?: string;
  lastDay?: boolean;
  frequency?: string;
  output?: 'save' | 'submit';
}
