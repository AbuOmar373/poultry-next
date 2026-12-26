import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import {
  AutoMatchBankDto,
  BankStatementDto,
  ScheduleBankDto,
  SyncBankDto,
  MatchBankDto,
  SaveClearancesDto,
} from './dto/banking.dto.js';
import { BankingService } from './banking.service.js';

@Controller('api')
@FarmData()
export class BankingController {
  constructor(private readonly banking: BankingService) {}

  @Post('accounting/bank-auto')
  autoMatch(@Context() ctx: FarmContext, @Body() body: AutoMatchBankDto) {
    return this.banking.autoMatch(ctx, body);
  }

  @Post('accounting/bank-schedule')
  schedule(@Context() ctx: FarmContext, @Body() body: ScheduleBankDto) {
    return this.banking.schedule(ctx, body);
  }

  @Post('accounting/bank-sync')
  sync(@Context() ctx: FarmContext, @Body() body: SyncBankDto) {
    return this.banking.sync(ctx, body);
  }

  @Post('accounting/bank-match')
  match(@Context() ctx: FarmContext, @Body() body: MatchBankDto) {
    return this.banking.match(ctx, body);
  }

  @Post('accounting/bank-statement')
  statement(@Context() ctx: FarmContext, @Body() body: BankStatementDto) {
    return this.banking.statement(ctx, body);
  }

  @Post('accounting/clearances')
  saveClearances(@Context() ctx: FarmContext, @Body() body: SaveClearancesDto) {
    return this.banking.saveClearances(ctx, body);
  }
}
