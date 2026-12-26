import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  ShareholderDto,
  ShareTypeDto,
  ShareIssueDto,
  ShareTransferDto,
  ShareRedeemDto,
} from './dto/equity.dto.js';
import { EquityService } from './equity.service.js';

@Controller('api')
@FarmEntry()
export class EquityController {
  constructor(private readonly equity: EquityService) {}

  @Post('equity/shareholder')
  shareholder(@Context() ctx: FarmContext, @Body() body: ShareholderDto) {
    return this.equity.shareholder(ctx, body);
  }

  @Post('equity/share-type')
  shareType(@Context() ctx: FarmContext, @Body() body: ShareTypeDto) {
    return this.equity.shareType(ctx, body);
  }

  @Post('equity/share-issue')
  shareIssue(@Context() ctx: FarmContext, @Body() body: ShareIssueDto) {
    return this.equity.shareIssue(ctx, body);
  }

  @Post('equity/share-transfer')
  shareTransfer(@Context() ctx: FarmContext, @Body() body: ShareTransferDto) {
    return this.equity.shareTransfer(ctx, body);
  }

  @Post('equity/share-redeem')
  shareRedeem(@Context() ctx: FarmContext, @Body() body: ShareRedeemDto) {
    return this.equity.shareRedeem(ctx, body);
  }
}
