import { Injectable } from '@nestjs/common';
import { displayUnit } from '../../../../lib/units.mjs';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { SaveUnitDto } from './dto/units.dto.js';

@Injectable()
export class UnitsService {
  async save(ctx: FarmContext, body: SaveUnitDto) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'unit', value, ctx.u.username, ctx.lang, originalCode);
    if (!record) return ctx.error('تغيّرت بيانات الوحدة. أعد فتحها لمراجعة التعديلات قبل الحفظ.', 409);
    return ctx.json(displayUnit(record, ctx.t), originalCode === undefined ? 201 : 200);
  }
}
