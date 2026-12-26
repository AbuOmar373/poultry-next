import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { CreateAccountDto } from './dto/accounts.dto.js';

@Injectable()
export class AccountsService {
  async create(ctx: FarmContext, body: CreateAccountDto & { originalCode?: string }) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'account', value, ctx.u.username, ctx.lang, originalCode);
    return ctx.json(record, 201);
  }
}
