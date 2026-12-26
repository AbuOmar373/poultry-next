import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  AssetDto,
  AssetEditDto,
  AssetAddDto,
  AssetReadyDto,
  OpenAssetDto,
} from './dto/assets.dto.js';

@Injectable()
export class AssetsService {
  create(ctx: FarmContext, body: AssetDto) {
    return saveEvent(ctx, 'asset', body);
  }

  assetEdit(ctx: FarmContext, body: AssetEditDto) {
    return saveEvent(ctx, 'asset_edit', body);
  }

  assetAdd(ctx: FarmContext, body: AssetAddDto) {
    return saveEvent(ctx, 'asset_add', body);
  }

  assetReady(ctx: FarmContext, body: AssetReadyDto) {
    return saveEvent(ctx, 'asset_ready', body);
  }

  openAsset(ctx: FarmContext, body: OpenAssetDto) {
    return saveEvent(ctx, 'open_asset', body);
  }
}
