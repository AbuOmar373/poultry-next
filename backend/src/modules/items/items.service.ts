import { Injectable } from '@nestjs/common';
import { displayItem } from '../../../../lib/server-locales.mjs';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { SaveItemDto } from './dto/items.dto.js';

@Injectable()
export class ItemsService {
  async save(ctx: FarmContext, body: SaveItemDto) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'item', value, ctx.u.username, ctx.lang, originalCode);
    if (!record) return ctx.error('تغيّرت بيانات الصنف. أعد فتحه لمراجعة التعديلات قبل الحفظ.', 409);
    return ctx.json(displayItem(record, ctx.t), originalCode === undefined ? 201 : 200);
  }
}
