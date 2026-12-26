import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type AdminContext } from '../../common/context.js';
import { AdminAuthService } from './admin-auth.service.js';
import {
  ChangeAdminLanguageDto,
  ChangeAdminPasswordDto,
  LoginAdminDto,
  SetupAdminDto,
} from './dto/admin-auth.dto.js';

@Controller('api/admin')
export class AdminAuthController {
  constructor(private readonly auth: AdminAuthService) {}

  @Post('setup')
  setup(@Context() ctx: AdminContext, @Body() body: SetupAdminDto) {
    return this.auth.setup(ctx, body);
  }

  @Post('login')
  login(@Context() ctx: AdminContext, @Body() body: LoginAdminDto) {
    return this.auth.login(ctx, body);
  }

  @Post('logout')
  logout(@Context() ctx: AdminContext) {
    return this.auth.logout(ctx);
  }

  @Get('session')
  session(@Context() ctx: AdminContext) {
    return this.auth.session(ctx);
  }

  @Post('password')
  password(@Context() ctx: AdminContext, @Body() body: ChangeAdminPasswordDto) {
    return this.auth.password(ctx, body);
  }

  @Post('language')
  language(@Context() ctx: AdminContext, @Body() body: ChangeAdminLanguageDto) {
    return this.auth.language(ctx, body);
  }
}
