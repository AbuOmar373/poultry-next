import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { saveEvent } from '../../common/event.js';
import type {
  BankProfileDto,
  ChequeTemplateDto,
  ChequeIssueDto,
  ChequeClearanceDto,
} from './dto/bank-instruments.dto.js';

@Injectable()
export class BankInstrumentsService {
  bankProfile(ctx: FarmContext, body: BankProfileDto) {
    return saveEvent(ctx, 'bank_profile', body);
  }

  chequeTemplate(ctx: FarmContext, body: ChequeTemplateDto) {
    return saveEvent(ctx, 'cheque_template', body);
  }

  chequeIssue(ctx: FarmContext, body: ChequeIssueDto) {
    return saveEvent(ctx, 'cheque_issue', body);
  }

  chequeClearance(ctx: FarmContext, body: ChequeClearanceDto) {
    return saveEvent(ctx, 'cheque_clearance', body);
  }
}
