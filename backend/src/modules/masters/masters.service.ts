import { Injectable } from '@nestjs/common';
import { fail } from '../../../../lib/engine.mjs';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import { BarnsService } from '../barns/barns.service.js';
import { LocationsService } from '../locations/locations.service.js';
import { AccountsService } from '../accounts/accounts.service.js';
import { ItemsService } from '../items/items.service.js';
import { ItemGroupsService } from '../item-groups/item-groups.service.js';
import { UnitsService } from '../units/units.service.js';
import { UnitCategoriesService } from '../unit-categories/unit-categories.service.js';
import { UnitConversionsService } from '../unit-conversions/unit-conversions.service.js';
import type { MasterCommand, SaveMasterDto } from './dto/save-master.dto.js';

// Existing clients send a discriminated envelope. Only the outer originalCode
// may switch an operation from create to update.
@Injectable()
export class MastersService {
  constructor(
    private readonly barns: BarnsService,
    private readonly locations: LocationsService,
    private readonly accounts: AccountsService,
    private readonly items: ItemsService,
    private readonly itemGroups: ItemGroupsService,
    private readonly units: UnitsService,
    private readonly unitCategories: UnitCategoriesService,
    private readonly unitConversions: UnitConversionsService,
  ) {}

  async save(ctx: FarmContext, body: SaveMasterDto) {
    requireRole(finance(ctx.u));
    const { kind, value, originalCode } = body as MasterCommand;
    if (!value || typeof value !== 'object' || Array.isArray(value)) fail('تعريف غير صالح');
    switch (kind) {
      case 'barn':
        return this.barns.create(ctx, { ...value, originalCode });
      case 'location':
        return this.locations.create(ctx, { ...value, originalCode });
      case 'account':
        return this.accounts.create(ctx, { ...value, originalCode });
      case 'item':
        return this.items.save(ctx, { ...value, originalCode });
      case 'itemGroup':
        return this.itemGroups.save(ctx, { ...value, originalCode });
      case 'costItem': {
        const record = await ctx.store.saveMaster(ctx.mode, kind, value, ctx.u.username, ctx.lang, originalCode);
        if (!record) return ctx.error('تغيّر بند التكلفة. أعد فتحه قبل الحفظ.', 409);
        return ctx.json(record, originalCode === undefined ? 201 : 200);
      }
      case 'unit':
        return this.units.save(ctx, { ...value, originalCode });
      case 'unitCategory':
        return this.unitCategories.save(ctx, { ...value, originalCode });
      case 'unitConversion':
        return this.unitConversions.save(ctx, { ...value, originalCode });
      default:
        fail('تعريف غير صالح');
    }
  }
}
