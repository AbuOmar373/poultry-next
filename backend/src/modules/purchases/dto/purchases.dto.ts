import { EventDto } from '../../../common/event.js';
import { StockEventDto, type StockUnitFields } from '../../inventory/dto/inventory.dto.js';

type PurchaseLine = StockUnitFields & {
  product?: 'item';
  item: string;
  location: string;
  qty: string | number;
  price: string | number;
  freight?: string | number;
  taxRate?: string | number;
  taxRevision?: string;
};

export class PurchaseDto extends StockEventDto {
  // An existing supplier can be selected from a payable or an advance.
  party?: string;
  partyRef?: string;
  declare dueDate?: string;
  declare invoiceRateRef?: string;
  // A single purchase uses header fields. Multi-line purchases use lines.
  item?: string;
  location?: string;
  qty?: string | number;
  price?: string | number;
  freight?: string | number;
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
