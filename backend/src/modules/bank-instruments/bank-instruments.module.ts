import { Module } from '@nestjs/common';
import { BankInstrumentsController } from './bank-instruments.controller.js';
import { BankInstrumentsService } from './bank-instruments.service.js';

@Module({
  controllers: [BankInstrumentsController],
  providers: [BankInstrumentsService],
  exports: [BankInstrumentsService],
})
export class BankInstrumentsModule {}
