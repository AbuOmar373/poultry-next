import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData, TranslatedInput } from '../../common/route.js';
import { AuditQueryDto, EditDocumentDto } from './dto/audit.dto.js';
import { AuditService } from './audit.service.js';

@Controller('api')
@FarmData()
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get('audit')
  list(@Context() ctx: FarmContext) {
    return this.audit.list(ctx, new AuditQueryDto(ctx.mode));
  }

  @Post('audit/edit')
  @TranslatedInput()
  edit(@Context() ctx: FarmContext, @Body() body: EditDocumentDto) {
    return this.audit.edit(ctx, body);
  }

  @Get('backup')
  backup(@Context() ctx: FarmContext) {
    return this.audit.backup(ctx, new AuditQueryDto(ctx.mode));
  }
}
