export class InvoicePaymentDto {
  ref!: string;
  date!: string;
  entries!: { invoice: string; amount: string | number }[];
  cashAccount?: string;
  paymentMode?: string;
  settlementRateRef?: string;
  fxAccount?: string;
  paymentRateRef?: string;
  note?: string;
}

export class InvoiceDeliveryDto {
  ref!: string;
  date!: string;
  invoices!: string[];
  note?: string;
}

export class CancelInvoicesDto {
  invoices!: string[];
  reason!: string;
}

export class CancelDeliveryDto {
  ref!: string;
  reason!: string;
}

export class OrganizeInvoicesDto {
  entries!: { ref: string; version: number }[];
  assignee?: string;
  tags?: string;
}

export class OrganizeSalesDto extends OrganizeInvoicesDto {
  customerGroup?: string;
  territory?: string;
  salesPerson?: string;
  salesPartner?: string;
}

export class OrganizePurchasesDto extends OrganizeInvoicesDto {
  supplierGroup?: string;
  supplierTaxId?: string;
}
