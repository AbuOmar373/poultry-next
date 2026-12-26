import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type AdminContext } from '../../common/context.js';
import { AdminMailService } from './admin-mail.service.js';
import { ResendEmailDto, SmtpSettingsDto, TestSmtpDto } from './dto/admin-mail.dto.js';

@Controller('api/admin')
export class AdminMailController {
  constructor(private readonly mail: AdminMailService) {}

  @Get('email-log')
  log(@Context() ctx: AdminContext) {
    return this.mail.log(ctx);
  }

  @Post('email-log/resend')
  resend(@Context() ctx: AdminContext, @Body() body: ResendEmailDto) {
    return this.mail.resend(ctx, body);
  }

  @Get('smtp')
  settings(@Context() ctx: AdminContext) {
    return this.mail.settings(ctx);
  }

  @Post('smtp')
  save(@Context() ctx: AdminContext, @Body() body: SmtpSettingsDto) {
    return this.mail.save(ctx, body);
  }

  @Post('smtp/test')
  test(@Context() ctx: AdminContext, @Body() body: TestSmtpDto) {
    return this.mail.test(ctx, body);
  }
}
