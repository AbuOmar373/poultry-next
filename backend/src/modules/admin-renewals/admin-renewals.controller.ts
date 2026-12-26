import { Controller, Get } from '@nestjs/common';
import { Context, type AdminContext, type AdminStreamContext } from '../../common/context.js';
import { AdminRenewalsService } from './admin-renewals.service.js';

@Controller('api/admin')
export class AdminRenewalsController {
  constructor(private readonly renewals: AdminRenewalsService) {}

  @Get('renewals')
  pending(@Context() ctx: AdminContext) {
    return this.renewals.pending(ctx);
  }

  @Get('renewal-history')
  history(@Context() ctx: AdminContext) {
    return this.renewals.history(ctx);
  }

  @Get('renewal-events')
  events(@Context() ctx: AdminStreamContext) {
    return this.renewals.events(ctx);
  }
}
