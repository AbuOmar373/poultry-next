import { EventDto } from '../../../common/event.js';

abstract class EggMovementDto extends EventDto {
  flock!: string;
  eggUom?: string;
  eggPack?: string | number;
}

export class DailyDto extends EggMovementDto {
  collected!: string | number;
  rejected!: string | number;
  dead!: string | number;
  waste!: string | number;
}

export class EggWasteDto extends EggMovementDto {
  qty!: string | number;
  declare note: string;
}

export class OpenEggDto extends EggMovementDto {
  qty!: string | number;
  amount!: string | number;
}
