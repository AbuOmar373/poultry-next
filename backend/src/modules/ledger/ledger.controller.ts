import { Body, Controller, Post } from '@nestjs/common';
import { Context, type FarmContext } from '../../common/context.js';
import { FarmEntry } from '../../common/route.js';
import {
  CapitalDto,
  DrawDto,
  PayDto,
  ReceiveDto,
  OpenCashDto,
  OpenDueDto,
  JournalDto,
  ReverseJournalDto,
  CreditNoteDto,
  DebitNoteDto,
  ExpenseDto,
  ClearanceDto,
} from './dto/ledger.dto.js';
import { LedgerService } from './ledger.service.js';

@Controller('api')
@FarmEntry()
export class LedgerController {
  constructor(private readonly ledger: LedgerService) {}

  @Post('ledger/capital')
  capital(@Context() ctx: FarmContext, @Body() body: CapitalDto) {
    return this.ledger.capital(ctx, body);
  }

  @Post('ledger/draw')
  draw(@Context() ctx: FarmContext, @Body() body: DrawDto) {
    return this.ledger.draw(ctx, body);
  }

  @Post('ledger/pay')
  pay(@Context() ctx: FarmContext, @Body() body: PayDto) {
    return this.ledger.pay(ctx, body);
  }

  @Post('ledger/receive')
  receive(@Context() ctx: FarmContext, @Body() body: ReceiveDto) {
    return this.ledger.receive(ctx, body);
  }

  @Post('ledger/open-cash')
  openCash(@Context() ctx: FarmContext, @Body() body: OpenCashDto) {
    return this.ledger.openCash(ctx, body);
  }

  @Post('ledger/open-due')
  openDue(@Context() ctx: FarmContext, @Body() body: OpenDueDto) {
    return this.ledger.openDue(ctx, body);
  }

  @Post('ledger/journal')
  journal(@Context() ctx: FarmContext, @Body() body: JournalDto) {
    return this.ledger.journal(ctx, body);
  }

  @Post('ledger/reverse-journal')
  reverseJournal(@Context() ctx: FarmContext, @Body() body: ReverseJournalDto) {
    return this.ledger.reverseJournal(ctx, body);
  }

  @Post('ledger/credit-note')
  creditNote(@Context() ctx: FarmContext, @Body() body: CreditNoteDto) {
    return this.ledger.creditNote(ctx, body);
  }

  @Post('ledger/debit-note')
  debitNote(@Context() ctx: FarmContext, @Body() body: DebitNoteDto) {
    return this.ledger.debitNote(ctx, body);
  }

  @Post('ledger/expense')
  expense(@Context() ctx: FarmContext, @Body() body: ExpenseDto) {
    return this.ledger.expense(ctx, body);
  }

  @Post('ledger/clearance')
  clearance(@Context() ctx: FarmContext, @Body() body: ClearanceDto) {
    return this.ledger.clearance(ctx, body);
  }
}
