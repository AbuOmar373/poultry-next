import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  AssetDto,
  AssetEditDto,
  AssetAddDto,
  AssetReadyDto,
  OpenAssetDto,
} from './dto/assets.dto.js';
import { AssetsService } from './assets.service.js';

@Controller('api')
@FarmEntry()
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post('assets')
  create(@Context() ctx: FarmContext, @Body() body: AssetDto) {
    return this.assets.create(ctx, body);
  }

  @Post('assets/asset-edit')
  assetEdit(@Context() ctx: FarmContext, @Body() body: AssetEditDto) {
    return this.assets.assetEdit(ctx, body);
  }

  @Post('assets/asset-add')
  assetAdd(@Context() ctx: FarmContext, @Body() body: AssetAddDto) {
    return this.assets.assetAdd(ctx, body);
  }

  @Post('assets/asset-ready')
  assetReady(@Context() ctx: FarmContext, @Body() body: AssetReadyDto) {
    return this.assets.assetReady(ctx, body);
  }

  @Post('assets/open-asset')
  openAsset(@Context() ctx: FarmContext, @Body() body: OpenAssetDto) {
    return this.assets.openAsset(ctx, body);
  }
}
