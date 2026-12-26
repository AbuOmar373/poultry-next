import { Module } from '@nestjs/common';
import { LedgerTemplatesController } from './ledger-templates.controller.js';
import { LedgerTemplatesService } from './ledger-templates.service.js';

@Module({
  controllers: [LedgerTemplatesController],
  providers: [LedgerTemplatesService],
  exports: [LedgerTemplatesService],
})
export class LedgerTemplatesModule {}
