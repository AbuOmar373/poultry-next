import { Module } from '@nestjs/common';
import { AdminRenewalsController } from './admin-renewals.controller.js';
import { AdminRenewalsService } from './admin-renewals.service.js';

@Module({
  controllers: [AdminRenewalsController],
  providers: [AdminRenewalsService],
})
export class AdminRenewalsModule {}
