import type { CreateBarnDto } from '../../barns/dto/barns.dto.js';
import type { CreateLocationDto } from '../../locations/dto/locations.dto.js';
import type { CreateAccountDto } from '../../accounts/dto/accounts.dto.js';
import type { SaveItemDto } from '../../items/dto/items.dto.js';
import type { SaveItemGroupDto } from '../../item-groups/dto/item-groups.dto.js';
import type { SaveUnitDto } from '../../units/dto/units.dto.js';
import type { SaveUnitCategoryDto } from '../../unit-categories/dto/unit-categories.dto.js';
import type { SaveUnitConversionDto } from '../../unit-conversions/dto/unit-conversions.dto.js';

interface MasterValues {
  barn: CreateBarnDto;
  location: CreateLocationDto;
  account: CreateAccountDto;
  item: SaveItemDto;
  itemGroup: SaveItemGroupDto;
  costItem: {
    name: string;
    source: string;
    group: string;
    active: boolean;
    serviceItem?: string;
    sortOrder?: number;
    version?: number;
  };
  unit: SaveUnitDto;
  unitCategory: SaveUnitCategoryDto;
  unitConversion: SaveUnitConversionDto;
}

export class SaveMasterDto<K extends keyof MasterValues = keyof MasterValues> {
  kind!: K;
  value!: MasterValues[K];
  originalCode?: string;
}

export type MasterCommand = { [K in keyof MasterValues]: SaveMasterDto<K> }[keyof MasterValues];
