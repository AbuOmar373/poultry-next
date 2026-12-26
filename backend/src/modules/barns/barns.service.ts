import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { CreateBarnDto } from './dto/barns.dto.js';

@Injectable()
export class BarnsService {
  async create(ctx: FarmContext, body: CreateBarnDto & { originalCode?: string }) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'barn', value, ctx.u.username, ctx.lang, originalCode);
    return ctx.json(record, 201);
  }
}
