import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type { CreateLocationDto } from './dto/locations.dto.js';

@Injectable()
export class LocationsService {
  async create(ctx: FarmContext, body: CreateLocationDto & { originalCode?: string }) {
    requireRole(finance(ctx.u));
    const { originalCode, ...value } = body;
    const record = await ctx.store.saveMaster(ctx.mode, 'location', value, ctx.u.username, ctx.lang, originalCode);
    return ctx.json(record, 201);
  }
}
