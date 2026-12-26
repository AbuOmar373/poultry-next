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
  cashAccount!: string;
  saleDays!: string | number;
  purchaseDays!: string | number;
  saleTax!: string | number;
  purchaseTax!: string | number;
}

export class ProfessionalSettingsDto {
  kind!: 'company' | 'fiscal-year' | 'dimension' | 'account-category' | 'item-tax' | 'tax-rule'
    | 'distribution' | 'annual-budget' | 'allocation' | 'policy' | 'subscriptions' | 'custom-dimension';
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
