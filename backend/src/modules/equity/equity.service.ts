import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  ShareholderDto,
  ShareTypeDto,
  ShareIssueDto,
  ShareTransferDto,
  ShareRedeemDto,
} from './dto/equity.dto.js';

@Injectable()
export class EquityService {
  shareholder(ctx: FarmContext, body: ShareholderDto) {
    return saveEvent(ctx, 'shareholder', body);
  }

  shareType(ctx: FarmContext, body: ShareTypeDto) {
    return saveEvent(ctx, 'share_type', body);
  }

  shareIssue(ctx: FarmContext, body: ShareIssueDto) {
    return saveEvent(ctx, 'share_issue', body);
  }

  shareTransfer(ctx: FarmContext, body: ShareTransferDto) {
    return saveEvent(ctx, 'share_transfer', body);
  }

  shareRedeem(ctx: FarmContext, body: ShareRedeemDto) {
    return saveEvent(ctx, 'share_redeem', body);
  }
}
