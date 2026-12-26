import { Injectable } from '@nestjs/common';
import { displayUnitCategory } from '../../../../lib/units.mjs';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { SaveUnitCategoryDto } from './dto/unit-categories.dto.js';

@Injectable()
export class UnitCategoriesService {
  async save(ctx: FarmContext, body: SaveUnitCategoryDto) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'unitCategory', value, ctx.u.username, ctx.lang, originalCode);
    if (!record) return ctx.error('تغيّرت بيانات الفئة. أعد فتحها لمراجعة التعديلات قبل الحفظ.', 409);
    return ctx.json(displayUnitCategory(record, ctx.t), originalCode === undefined ? 201 : 200);
  }
}
