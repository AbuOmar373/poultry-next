import { StockEventDto } from '../../inventory/dto/inventory.dto.js';

export abstract class InvoiceEventDto extends StockEventDto {
  priceList?: string;
  priceRevision?: string;
  branch?: string;
  taxCategory?: string;
  withholdingCategory?: string;
  withholdingGroup?: string;
  useForShoppingCart?: 'yes' | 'no' | '';
  billingCity?: string;
  billingCounty?: string;
  billingState?: string;
  billingZipcode?: string;
  billingCountry?: string;
  shippingCity?: string;
  shippingCounty?: string;
  shippingState?: string;
  shippingZipcode?: string;
  shippingCountry?: string;
}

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
