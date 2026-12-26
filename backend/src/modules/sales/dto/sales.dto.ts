import { StockEventDto, type StockUnitFields } from '../../inventory/dto/inventory.dto.js';

type SaleLine = {
  qty: string | number;
  price: string | number;
  taxRate?: string | number;
} & (
  | ({ product?: 'item'; item: string; location: string } & StockUnitFields)
  | { product: 'eggs' | 'manure'; flock: string; pack?: string | number; eggUom?: string }
);

export class SaleDto extends StockEventDto {
  party!: string;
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
  pack?: string | number;
  eggUom?: string;
  lines?: SaleLine[];
}
