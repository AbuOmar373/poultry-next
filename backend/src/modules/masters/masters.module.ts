import { Module } from '@nestjs/common';
import { BarnsModule } from '../barns/barns.module.js';
import { LocationsModule } from '../locations/locations.module.js';
import { AccountsModule } from '../accounts/accounts.module.js';
import { ItemsModule } from '../items/items.module.js';
import { ItemGroupsModule } from '../item-groups/item-groups.module.js';
import { UnitsModule } from '../units/units.module.js';
import { UnitCategoriesModule } from '../unit-categories/unit-categories.module.js';
import { UnitConversionsModule } from '../unit-conversions/unit-conversions.module.js';
import { MastersController } from './masters.controller.js';
import { MastersService } from './masters.service.js';

@Module({
  imports: [
    BarnsModule,
    LocationsModule,
    AccountsModule,
    ItemsModule,
    ItemGroupsModule,
    UnitsModule,
    UnitCategoriesModule,
    UnitConversionsModule,
  ],
  controllers: [MastersController],
  providers: [MastersService],
})
export class MastersModule {}
