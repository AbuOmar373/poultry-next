import { EventDto } from '../../../common/event.js';

export class StockDocumentDto {
  kind!: `stock-${string}`;
  code!: string;
  version!: number;
  values!: Record<string, unknown>;
}

export class CarrierDto {
  code!: string;
  version!: number;
  provider!: 'easypost';
  environment!: 'test' | 'production';
  action!: 'quote' | 'buy' | 'sync' | 'refund';
  address?: Record<'name' | 'street1' | 'city' | 'state' | 'zip' | 'country' | 'phone', string>;
  parcel?: Record<'length' | 'width' | 'height' | 'weight', string | number>;
  rateId?: string;
  confirm?: boolean;
}

// A submitted conversion is a precondition. The store snapshots the actual
// conversion and stock quantity using the current farm catalogue.
export abstract class StockEventDto extends EventDto {
  uom?: string;
  expectedFactor?: string | number;
  expectedFormula?: string;
  expectedRatio?: string;
}

export type StockUnitFields = Pick<StockEventDto, 'uom' | 'expectedFactor' | 'expectedFormula' | 'expectedRatio'>;

abstract class StockMovementDto extends StockEventDto {
  item!: string;
  location!: string;
  qty!: string | number;
}

export interface StockRequestLink { code: string; version: number; }

export class ConsumeDto extends StockMovementDto {
  stockRequest?: StockRequestLink;
  flock!: string;
}

export class TransferDto extends StockMovementDto {
  stockRequest?: StockRequestLink;
  to!: string;
}

export class WasteDto extends StockMovementDto {
  declare note: string;
}

export class AdjustDto extends StockMovementDto {
  declare note: string;
  price?: string | number;
}

export class OpenStockDto extends StockMovementDto {
  amount!: string | number;
}
