import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  BankProfileDto,
  ChequeTemplateDto,
  ChequeIssueDto,
  ChequeClearanceDto,
} from './dto/bank-instruments.dto.js';
import { BankInstrumentsService } from './bank-instruments.service.js';

@Controller('api')
@FarmEntry()
export class BankInstrumentsController {
  constructor(private readonly bankInstruments: BankInstrumentsService) {}

  @Post('bank-instruments/bank-profile')
  bankProfile(@Context() ctx: FarmContext, @Body() body: BankProfileDto) {
    return this.bankInstruments.bankProfile(ctx, body);
  }

  @Post('bank-instruments/cheque-template')
  chequeTemplate(@Context() ctx: FarmContext, @Body() body: ChequeTemplateDto) {
    return this.bankInstruments.chequeTemplate(ctx, body);
  }

  @Post('bank-instruments/cheque-issue')
  chequeIssue(@Context() ctx: FarmContext, @Body() body: ChequeIssueDto) {
    return this.bankInstruments.chequeIssue(ctx, body);
  }

  @Post('bank-instruments/cheque-clearance')
  chequeClearance(@Context() ctx: FarmContext, @Body() body: ChequeClearanceDto) {
    return this.bankInstruments.chequeClearance(ctx, body);
  }
}
