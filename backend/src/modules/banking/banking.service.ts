import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, requireRole } from '../../common/permissions.js';
import type {
  AutoMatchBankDto,
  BankStatementDto,
  ScheduleBankDto,
  SyncBankDto,
  MatchBankDto,
  SaveClearancesDto,
} from './dto/banking.dto.js';

@Injectable()
export class BankingService {
  async autoMatch({ store, u, mode, lang, json }: FarmContext, body: AutoMatchBankDto) {
    requireRole(finance(u));
    return json(await store.bank.auto(mode, body, u.username, lang), 201);
  }

  async schedule({ store, u, mode, json }: FarmContext, body: ScheduleBankDto) {
    requireRole(finance(u));
    return json(await store.bank.schedule(mode, body, u.username), 201);
  }

  async sync({ store, u, mode, lang }: FarmContext, body: SyncBankDto) {
    requireRole(finance(u));
    // Keep the network operation deferred until the request transaction commits.
    return store.bank.sync(mode, body, lang);
  }

  async match({ store, u, mode, lang, json }: FarmContext, body: MatchBankDto) {
    requireRole(finance(u));
    return json(await store.bank.match(mode, body, u.username, lang), 201);
  }

  async statement({ store, u, mode, json }: FarmContext, body: BankStatementDto) {
    requireRole(finance(u));
    return json(await store.bank.localStatement(mode, body, u.username), 201);
  }

  async saveClearances({ store, u, mode, lang, json }: FarmContext, body: SaveClearancesDto) {
    requireRole(finance(u));
    const result = body.fxAccount !== undefined
      ? await store.bank.statement(mode, body, u.username, lang)
      : await store.saveClearances(mode, body, u.username, lang);
    return json(result, 201);
  }
}
