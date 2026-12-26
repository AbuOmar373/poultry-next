import { Controller, Get } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import { AuditQueryDto } from './dto/audit.dto.js';
import { AuditService } from './audit.service.js';

@Controller('api')
@FarmData()
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('audit')
  list(@Context() ctx: FarmContext) {
    return this.audit.list(ctx, new AuditQueryDto(ctx.mode));
  }

  @Get('backup')
  backup(@Context() ctx: FarmContext) {
    return this.audit.backup(ctx, new AuditQueryDto(ctx.mode));
  }
}
