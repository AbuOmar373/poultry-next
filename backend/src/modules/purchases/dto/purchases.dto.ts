import { EventDto } from '../../../common/event.js';
import { InvoiceEventDto } from '../../accounting/dto/invoice.dto.js';
import type { StockUnitFields, StockRequestLink } from '../../inventory/dto/inventory.dto.js';

type PurchaseLine = StockUnitFields & {
  tracking?: InvoiceEventDto['tracking'];
  priceList?: string;
  priceRevision?: string;
  center?: string;
  book?: string;
  project?: string;
  dimensions?: Record<string, string>;
  product?: 'item';
  item: string;
  location: string;
  qty: string | number;
  price?: string | number;
  freight?: string | number;
  listRate?: string;
  discountRate?: string;
  taxRate?: string | number;
  taxTemplate?: string;
  itemTaxTemplate?: string;
  itemTaxRevision?: string;
  taxRevision?: string;
};

export class PurchaseDto extends InvoiceEventDto {
  stockRequest?: StockRequestLink;
  // An existing supplier can be selected from a payable or an advance.
  party?: string;
  partyRef?: string;
  amendedFrom?: string;
  supplierBill?: string;
  billDate?: string;
  purchaseOrder?: string;
  supplierGroup?: string;
  contactName?: string;
  contactPhone?: string;
  billingAddress?: string;
  shippingAddress?: string;
  terms?: string;
  declare dueDate?: string;
  declare invoiceRateRef?: string;
  // A single purchase uses header fields. Multi-line purchases use lines.
  item?: string;
  location?: string;
  qty?: string | number;
  price?: string | number;
  freight?: string | number;
  listRate?: string;
  discountRate?: string;
  taxRate?: string | number;
  taxRevision?: string;
  lines?: PurchaseLine[];
}

export class ReturnItemDto extends EventDto {
  declare note: string;
  invoice!: string;
  qty!: string | number;
  lineNo?: number | string;
  refundAmount?: string | number;
  declare cashAccount?: string;
}

export class PurchaseHoldDto {
  action!: 'hold' | 'reschedule' | 'release';
  invoices!: string[];
  reason?: string;
  releaseDate?: string;
}
