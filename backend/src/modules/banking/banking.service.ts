import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, owner, requireRole } from '../../common/permissions.js';
import type {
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

@Injectable()
export class BankingService {
  async chequeTemplate({ store, u, mode, json, error }: FarmContext, body: ChequeFormatDto) {
    requireRole(finance(u) && (body?.action !== 'publish' || owner(u)));
    const result = await store.chequeTemplates.change(mode, body, u.username);
    return result ? json(result, 201) : error('تغيّر قالب طباعة الشيك. حدّث الصفحة وأعد المحاولة.', 409);
  }

  async saveAccount({ store, u, mode, lang, json }: FarmContext, body: BankDirectoryDto) {
    requireRole(finance(u) && (body?.action!=='import' || owner(u)));
    return json(await store.bankDirectory.change(mode, body, u.username, lang), 201);
  }

  async accountDetails({ store, u, mode, url, json }: FarmContext, password: boolean) {
    requireRole(finance(u));
    const params=url.searchParams;
    const value=await store.bankDirectory.details(mode,params.get('ref'),params.get('version'),password);
    return json(value,200,{'Cache-Control':'private, no-store'});
  }

  async attachment({ store, u, mode, json, url }: FarmContext) {
    requireRole(finance(u));
    return json(await store.bank.attachment(mode, url.searchParams.get('id')));
  }

  async offset({ store, u, mode, json }: FarmContext, body: BankOffsetDto) {
    requireRole(finance(u));
    return json(await store.bank.offset(mode, body, u.username), 201);
  }

  async updateTransaction({ store, u, mode, json }: FarmContext, body: BankTransactionDto) {
    requireRole(finance(u));
    return json(await store.bank.updateTransaction(mode, body, u.username), 201);
  }

  async autoMatch({ store, u, mode, lang, json }: FarmContext, body: AutoMatchBankDto) {
    requireRole(finance(u));
    return json(await store.bank.auto(mode, body, u.username, lang), 201);
  }

  async rules({ store, u, mode, lang, json, error }: FarmContext, body: BankRulesDto) {
    requireRole(finance(u));
    const result = await store.bank.saveRules(mode, body, u.username, lang);
    return result ? json(result, 201) : error('تغيّرت إعدادات المحاسبة. حدّث الصفحة قبل التعديل.', 409);
  }

  async balance({ store, u, mode, json }: FarmContext, body: BankBalanceDto) {
    requireRole(finance(u));
    return json(await store.bank.balance(mode, body, u.username), 201);
  }

  async clearance({ store, u, mode, lang, json }: FarmContext, body: BankClearanceDto) {
    requireRole(finance(u));
    return json(await store.updateClearanceDates(mode, body, u.username, lang), 201);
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

  async createEntry({ store, u, mode, lang, json }: FarmContext, body: BankEntryDto) {
    requireRole(finance(u));
    return json(await store.bank.createEntry(mode, body, u.username, lang), 201);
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
