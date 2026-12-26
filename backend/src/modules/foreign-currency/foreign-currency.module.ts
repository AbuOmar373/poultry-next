import { Module } from '@nestjs/common';
import { ForeignCurrencyController } from './foreign-currency.controller.js';
import { ForeignCurrencyService } from './foreign-currency.service.js';

@Module({
  controllers: [ForeignCurrencyController],
  providers: [ForeignCurrencyService],
  exports: [ForeignCurrencyService],
})
export class ForeignCurrencyModule {}
