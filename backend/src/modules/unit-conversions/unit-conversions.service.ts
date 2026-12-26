import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { SaveUnitConversionDto } from './dto/unit-conversions.dto.js';

@Injectable()
export class UnitConversionsService {
  async save(ctx: FarmContext, body: SaveUnitConversionDto) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'unitConversion', value, ctx.u.username, ctx.lang, originalCode);
    if (!record) return ctx.error('تغيّر معامل التحويل. أعد فتحه لمراجعة التعديلات قبل الحفظ.', 409);
    return ctx.json(record, originalCode === undefined ? 201 : 200);
  }
}
