import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import { AccountsService } from './accounts.service.js';
import { CreateAccountDto } from './dto/accounts.dto.js';

@Controller('api')
@FarmEntry()
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Post('accounts')
  create(@Context() ctx: FarmContext, @Body() body: CreateAccountDto) {
    return this.accounts.create(ctx, body);
  }
}
