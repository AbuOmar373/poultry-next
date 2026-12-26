import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { TranslatedInput } from '../../common/route.js';
import {
  CreateUserDto,
  UserLanguageDto,
  UserStatusDto,
} from './dto/users.dto.js';
import { UsersService } from './users.service.js';

@Controller('api')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users')
  list(@Context() ctx: FarmContext) {
    return this.users.list(ctx);
  }

  @Post('users')
  @TranslatedInput()
  create(@Context() ctx: FarmContext, @Body() body: CreateUserDto) {
    return this.users.create(ctx, body);
  }

  @Post('user-language')
  changeLanguage(@Context() ctx: FarmContext, @Body() body: UserLanguageDto) {
    return this.users.changeLanguage(ctx, body);
  }

  @Post('user-status')
  changeStatus(@Context() ctx: FarmContext, @Body() body: UserStatusDto) {
    return this.users.changeStatus(ctx, body);
  }
}
