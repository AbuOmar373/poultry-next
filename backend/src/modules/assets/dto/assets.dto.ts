import { EventDto } from '../../../common/event.js';

type AssetCategory = 'land' | 'building' | 'equipment' | 'vehicle' | 'other';

abstract class AllocatedAssetDto extends EventDto {
  barn?: string;
  allocationScope?: 'single' | 'multiple' | 'farm';
  allocations?: { barn: string; weight: number }[];
}

export class AssetDto extends AllocatedAssetDto {
  code!: string;
  assetItem?: string;
  name?: string;
  category?: AssetCategory;
  party?: string;
  partyRef?: string;
  amount!: string | number;
  residual?: string | number;
  lifeMonths?: string | number;
  readyNow?: 'yes' | 'no';
  declare dueDate?: string;
}

export class AssetEditDto extends AllocatedAssetDto {
  asset!: string;
  previousRef!: string;
  name?: string;
  category?: AssetCategory;
  amount?: string | number;
  residual?: string | number;
  lifeMonths?: string | number;
  refreshFarm?: boolean;
}

export class AssetAddDto extends EventDto {
  asset!: string;
  party?: string;
  partyRef?: string;
  amount!: string | number;
  declare dueDate?: string;
}

export class AssetReadyDto extends EventDto {
  asset!: string;
}

export class OpenAssetDto extends AllocatedAssetDto {
  code!: string;
  assetItem?: string;
  name?: string;
  category?: AssetCategory;
  amount!: string | number;
  accumulated!: string | number;
  residual!: string | number;
  lifeMonths!: string | number;
}
