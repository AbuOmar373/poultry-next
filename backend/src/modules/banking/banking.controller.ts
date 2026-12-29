import { Body, Controller, Get, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmData } from '../../common/route.js';
import {
  AutoMatchBankDto,
  BankTransactionDto,
  BankOffsetDto,
  BankDirectoryDto,
  ChequeFormatDto,
  BankRulesDto,
  BankStatementDto,
  ScheduleBankDto,
  BankBalanceDto,
  BankClearanceDto,
  SyncBankDto,
  BankEntryDto,
  MatchBankDto,
  SaveClearancesDto,
} from './dto/banking.dto.js';
import { BankingService } from './banking.service.js';

@Controller('api')
@FarmData()
export class BankingController {
  constructor(private readonly banking: BankingService) {}

  @Post('accounting/cheque-template')
  chequeTemplate(@Context() ctx: FarmContext, @Body() body: ChequeFormatDto) {
    return this.banking.chequeTemplate(ctx, body);
  }

  @Post('accounting/bank-account')
  saveAccount(@Context() ctx: FarmContext, @Body() body: BankDirectoryDto) {
    return this.banking.saveAccount(ctx,body);
  }

  @Get('accounting/bank-account')
  account(@Context() ctx: FarmContext) {
    return this.banking.accountDetails(ctx,false);
  }

  @Get('accounting/bank-account-password')
  accountPassword(@Context() ctx: FarmContext) {
    return this.banking.accountDetails(ctx,true);
  }

  @Get('accounting/bank-attachment')
  attachment(@Context() ctx: FarmContext) {
    return this.banking.attachment(ctx);
  }

  @Post('accounting/bank-offset')
  offset(@Context() ctx: FarmContext, @Body() body: BankOffsetDto) {
    return this.banking.offset(ctx, body);
  }

  @Post('accounting/bank-transaction')
  updateTransaction(@Context() ctx: FarmContext, @Body() body: BankTransactionDto) {
    return this.banking.updateTransaction(ctx, body);
  }

  @Post('accounting/bank-auto')
  autoMatch(@Context() ctx: FarmContext, @Body() body: AutoMatchBankDto) {
    return this.banking.autoMatch(ctx, body);
  }

  @Post('accounting/bank-rules')
  rules(@Context() ctx: FarmContext, @Body() body: BankRulesDto) {
    return this.banking.rules(ctx, body);
  }

  @Post('accounting/bank-balance')
  balance(@Context() ctx: FarmContext, @Body() body: BankBalanceDto) {
    return this.banking.balance(ctx, body);
  }

  @Post('accounting/bank-clearance')
  clearance(@Context() ctx: FarmContext, @Body() body: BankClearanceDto) {
    return this.banking.clearance(ctx, body);
  }

  @Post('accounting/bank-schedule')
  schedule(@Context() ctx: FarmContext, @Body() body: ScheduleBankDto) {
    return this.banking.schedule(ctx, body);
  }

  @Post('accounting/bank-sync')
  sync(@Context() ctx: FarmContext, @Body() body: SyncBankDto) {
    return this.banking.sync(ctx, body);
  }

  @Post('accounting/bank-entry')
  createEntry(@Context() ctx: FarmContext, @Body() body: BankEntryDto) {
    return this.banking.createEntry(ctx, body);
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
