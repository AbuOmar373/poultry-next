import { StockEventDto, type StockUnitFields } from '../../inventory/dto/inventory.dto.js';

type SaleLine = {
  qty: string | number;
  price: string | number;
  taxRate?: string | number;
  taxRevision?: string;
} & (
  | ({ product?: 'item'; item: string; location: string } & StockUnitFields)
  | { product: 'eggs' | 'manure'; flock: string; pack?: string | number; eggUom?: string }
);

export class SaleDto extends StockEventDto {
  // An existing customer can be selected from a receivable or an advance.
  party?: string;
  partyRef?: string;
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
  eggUom?: string;
  lines?: SaleLine[];
}
