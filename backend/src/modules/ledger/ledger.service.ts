import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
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

@Injectable()
export class LedgerService {
  capital(ctx: FarmContext, body: CapitalDto) {
    return saveEvent(ctx, 'capital', body);
  }

  draw(ctx: FarmContext, body: DrawDto) {
    return saveEvent(ctx, 'draw', body);
  }

  pay(ctx: FarmContext, body: PayDto) {
    return saveEvent(ctx, 'pay', body);
  }

  receive(ctx: FarmContext, body: ReceiveDto) {
    return saveEvent(ctx, 'receive', body);
  }

  openCash(ctx: FarmContext, body: OpenCashDto) {
    return saveEvent(ctx, 'open_cash', body);
  }

  openDue(ctx: FarmContext, body: OpenDueDto) {
    return saveEvent(ctx, 'open_due', body);
  }

  journal(ctx: FarmContext, body: JournalDto) {
    return saveEvent(ctx, 'journal', body);
  }

  reverseJournal(ctx: FarmContext, body: ReverseJournalDto) {
    return saveEvent(ctx, 'reverse_journal', body);
  }

  creditNote(ctx: FarmContext, body: CreditNoteDto) {
    return saveEvent(ctx, 'credit_note', body);
  }

  debitNote(ctx: FarmContext, body: DebitNoteDto) {
    return saveEvent(ctx, 'debit_note', body);
  }

  expense(ctx: FarmContext, body: ExpenseDto) {
    return saveEvent(ctx, 'expense', body);
  }

  clearance(ctx: FarmContext, body: ClearanceDto) {
    return saveEvent(ctx, 'clearance', body);
  }
}
