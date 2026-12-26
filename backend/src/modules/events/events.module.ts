import { Module } from '@nestjs/common';
import { FlocksModule } from '../flocks/flocks.module.js';
import { ProductionModule } from '../production/production.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { AssetsModule } from '../assets/assets.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { PurchasesModule } from '../purchases/purchases.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { ForeignCurrencyModule } from '../foreign-currency/foreign-currency.module.js';
import { EquityModule } from '../equity/equity.module.js';
import { AccrualsModule } from '../accruals/accruals.module.js';
import { CollectionsModule } from '../collections/collections.module.js';
import { BankInstrumentsModule } from '../bank-instruments/bank-instruments.module.js';
import { LedgerTemplatesModule } from '../ledger-templates/ledger-templates.module.js';
import { EventsController } from './events.controller.js';
import { EventsService } from './events.service.js';

@Module({
  imports: [
    FlocksModule,
    ProductionModule,
    InventoryModule,
    AssetsModule,
    SalesModule,
    PurchasesModule,
    LedgerModule,
    ForeignCurrencyModule,
    EquityModule,
    AccrualsModule,
    CollectionsModule,
    BankInstrumentsModule,
    LedgerTemplatesModule,
  ],
  controllers: [EventsController],
  providers: [EventsService],
})
export class EventsModule {}
