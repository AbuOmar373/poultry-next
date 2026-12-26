import { EventDto } from '../../../common/event.js';

abstract class FlockEntryDto extends EventDto {
  code!: string;
  barn!: string;
  count!: string | number;
}

export class CreateFlockDto extends FlockEntryDto {
  price!: string | number;
  freight?: string | number;
  party?: string;
  partyRef?: string;
  dueDate?: string;
}

export class OpeningFlockDto extends FlockEntryDto {
  amount!: string | number;
  accumulated?: string | number;
  residual?: string | number;
  producing?: 'yes' | 'no';
  lastDay?: string;
}

export class StartProductionDto extends EventDto {
  flock!: string;
  lastDay!: string;
  residual?: string | number;
}

export class MortalityDto extends EventDto {
  flock!: string;
  count!: string | number;
  declare note: string;
}

export class DisposeFlockDto extends EventDto {
  flock!: string;
  amount!: string | number;
  party?: string;
  partyRef?: string;
  dueDate?: string;
  declare note: string;
}
