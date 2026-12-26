import { Injectable } from '@nestjs/common';
import { displayItemGroup } from '../../../../lib/item-groups.mjs';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { SaveItemGroupDto } from './dto/item-groups.dto.js';

@Injectable()
export class ItemGroupsService {
  async save(ctx: FarmContext, body: SaveItemGroupDto) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'itemGroup', value, ctx.u.username, ctx.lang, originalCode);
    if (!record) return ctx.error('تغيّرت بيانات المجموعة. أعد فتحها لمراجعة التعديلات قبل الحفظ.', 409);
    return ctx.json(displayItemGroup(record, ctx.t), originalCode === undefined ? 201 : 200);
  }
}
