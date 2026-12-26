import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext, type PublicContext } from '../../common/context.js';
import { PublicFarmOperation, TranslatedInput } from '../../common/route.js';
import {
  RegisterDto,
  SetupDto,
  LoginDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  ChangePasswordDto,
  ChangeEmailDto,
  ChangeLanguageDto,
} from './dto/auth.dto.js';
import { AuthService } from './auth.service.js';

@Controller('api')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('session')
  @PublicFarmOperation()
  session(@Context() ctx: PublicContext) {
    return this.auth.session(ctx);
  }

  @Post('register')
  @TranslatedInput()
  @PublicFarmOperation()
  register(@Context() ctx: PublicContext, @Body() body: RegisterDto) {
    return this.auth.register(ctx, body);
  }

  @Post('setup')
  @TranslatedInput()
  @PublicFarmOperation()
  setup(@Context() ctx: PublicContext, @Body() body: SetupDto) {
    return this.auth.setup(ctx, body);
  }

  @Post('login')
  @PublicFarmOperation()
  login(@Context() ctx: PublicContext, @Body() body: LoginDto) {
    return this.auth.login(ctx, body);
  }

  @Post('forgot-password')
  @PublicFarmOperation()
  forgotPassword(@Context() ctx: PublicContext, @Body() body: ForgotPasswordDto) {
    return this.auth.forgotPassword(ctx, body);
  }

  @Post('reset-password')
  @PublicFarmOperation()
  resetPassword(@Context() ctx: PublicContext, @Body() body: ResetPasswordDto) {
    return this.auth.resetPassword(ctx, body);
  }

  @Post('logout')
  @PublicFarmOperation()
  logout(@Context() ctx: PublicContext) {
    return this.auth.logout(ctx);
  }

  @Post('password')
  changePassword(@Context() ctx: FarmContext, @Body() body: ChangePasswordDto) {
    return this.auth.changePassword(ctx, body);
  }

  @Post('email')
  changeEmail(@Context() ctx: FarmContext, @Body() body: ChangeEmailDto) {
    return this.auth.changeEmail(ctx, body);
  }

  @Post('language')
  changeLanguage(@Context() ctx: FarmContext, @Body() body: ChangeLanguageDto) {
    return this.auth.changeLanguage(ctx, body);
  }
}
