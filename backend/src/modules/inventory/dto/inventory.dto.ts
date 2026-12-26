import { EventDto } from '../../../common/event.js';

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

export class ConsumeDto extends StockMovementDto {
  flock!: string;
}

export class TransferDto extends StockMovementDto {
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
