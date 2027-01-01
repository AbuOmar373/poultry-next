import { InvoiceEventDto } from '../../accounting/dto/invoice.dto.js';
import type { StockUnitFields } from '../../inventory/dto/inventory.dto.js';

type Packaging = { trayItem: string; cartonItem?: string; location: string };

type SaleLine = {
  expectedBundleVersion?: number | string;
  tracking?: InvoiceEventDto['tracking'];
  priceList?: string;
  priceRevision?: string;
  packaging?: Packaging;
  center?: string;
  book?: string;
  project?: string;
  dimensions?: Record<string, string>;
  qty: string | number;
  price?: string | number;
  taxRate?: string | number;
  taxTemplate?: string;
  itemTaxTemplate?: string;
  itemTaxRevision?: string;
  taxRevision?: string;
  listRate?: string;
  discountRate?: string;
} & (
  | ({ product?: 'item'; item: string; location: string; flock?: string } & StockUnitFields)
  | { product: 'eggs'; flock: string; eggItem?: string; pack?: string | number; eggUom?: string;
      expectedFactor?: string | number; expectedRatio?: string }
  | ({ product: 'manure'; flock: string; manureItem?: string; pack?: string | number } & StockUnitFields)
);

export class SaleDto extends InvoiceEventDto {
  expectedBundleVersion?: number | string;
  // An existing customer can be selected from a receivable or an advance.
  party?: string;
  partyRef?: string;
  amendedFrom?: string;
  customerOrder?: string;
  customerGroup?: string;
  contactName?: string;
  contactPhone?: string;
  billingAddress?: string;
  shippingAddress?: string;
  terms?: string;
  declare dueDate?: string;
  declare invoiceRateRef?: string;
  // The original single-line editor and the line-based invoice share a route.
  product?: 'item' | 'eggs' | 'manure';
  item?: string;
  location?: string;
  flock?: string;
  qty?: string | number;
  price?: string | number;
  taxRate?: string | number;
  taxRevision?: string;
  pack?: string | number;
  eggItem?: string;
  manureItem?: string;
  eggUom?: string;
  packaging?: Packaging;
  lines?: SaleLine[];
}
