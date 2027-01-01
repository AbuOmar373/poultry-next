import { Injectable } from '@nestjs/common';
import type { FarmContext } from '../../common/context.js';
import { finance, owner, requireRole } from '../../common/permissions.js';
import type {
  ImportAccountingDto,
  InvoiceDraftDto,
  JournalEntryDto,
  PaymentEntryDto,
  SaveBudgetDto,
  ReconcilePaymentsDto,
  AccountingSettingsDto,
  ProfessionalSettingsDto,
  CostCenterDto,
  VoidEventDto,
} from './dto/accounting.dto.js';

@Injectable()
export class AccountingService {
  async importRows({ store, u, mode, lang, json }: FarmContext, body: ImportAccountingDto) {
    requireRole(finance(u));
    return json(await store.importAccounting(mode, body, u.username, lang), 201);
  }

  async saveBudget({ store, u, mode, json, error }: FarmContext, body: SaveBudgetDto) {
    requireRole(finance(u));
    const plan = await store.saveBudget(mode, body, u.username);
    return plan ? json(plan) : error('تغيّرت الموازنة. حدّث الصفحة وراجع القيم قبل الحفظ.', 409);
  }

  async reconcilePayments({ store, u, mode, lang, json }: FarmContext, body: ReconcilePaymentsDto) {
    requireRole(finance(u));
    return json(await store.reconcilePayments(mode, body, u.username, lang), 201);
  }

  async saveSettings({ store, u, mode, json, error }: FarmContext, body: AccountingSettingsDto) {
    requireRole(finance(u) && (body?.periodicFrom===undefined || owner(u)));
    const settings = await store.saveAccountingSettings(mode, body, u.username);
    return settings ? json(settings) : error('تغيّرت إعدادات المحاسبة. حدّث الصفحة قبل التعديل.', 409);
  }

  async saveCostCenter({ store, u, mode, lang, json, error }: FarmContext, body: CostCenterDto) {
    requireRole(finance(u) && (!['merge','delete'].includes(body?.action) || owner(u)));
    const result = await store.saveCostCenter(mode, body, u.username, lang);
    return result ? json(result, body.action==='import' ? 201 : 200)
      : error('تغيّرت بيانات المركز. حدّث الدليل وأعد فتحه.', 409);
  }

  async saveProfessional({ store, u, mode, json, error }: FarmContext, body: ProfessionalSettingsDto) {
    requireRole(finance(u) && (!['company', 'budget-policy'].includes(body?.kind) || owner(u)));
    if (body?.kind==='account-category' && ['merge','delete','import'].includes(String(body.values?.action))) requireRole(owner(u));
    if (body?.kind==='custom-dimension' && body.values?.action==='delete') requireRole(owner(u));
    if (body?.kind==='fiscal-year' && body.values?.action!==undefined) requireRole(owner(u));
    const result = await store.saveProfessional(mode, body, u.username);
    return result ? json(result) : error('تغيّرت إعدادات المحاسبة. حدّث الصفحة قبل التعديل.', 409);
  }

  async invoiceDraft({ store, u, mode, lang, json, error }: FarmContext, body: InvoiceDraftDto,
                     method: 'salesDraft' | 'purchaseDraft') {
    requireRole(finance(u));
    const result = await store[method](mode, body, u.username, lang);
    if (!result) return error('تغيّرت مسودة الفاتورة. حدّث القائمة وأعد فتحها.', 409);
    const created = !body.drafts && (body.action === 'submit' || (body.action === 'save' && !body.originalRef));
    return json(result, created ? 201 : 200);
  }

  async entry({ store, u, mode, lang, json, error }: FarmContext,
              ...args: [PaymentEntryDto, 'paymentEntry'] | [JournalEntryDto, 'journalEntry']) {
    requireRole(finance(u));
    const [body,method] = args;
    if (method==='journalEntry' && body.action==='grant') requireRole(owner(u));
    const result = method==='journalEntry' ? await store.journalEntry(mode,body,u.username,lang)
      : await store.paymentEntry(mode,body,u.username,lang);
    if (!result) return method === 'journalEntry'
      ? error('تغيّرت بيانات القيد. حدّث القائمة وأعد فتحه.', 409)
      : error('تغيّرت بيانات السند. حدّث القائمة وأعد فتحه.', 409);
    const created = !body.drafts && (body.action === 'submit' || (body.action === 'save' && !body.originalRef));
    return json(result, created ? 201 : 200);
  }

  async voidEvent({ store, u, mode, lang, json }: FarmContext, body: VoidEventDto) {
    requireRole(finance(u));
    return json(await store.voidEvent(mode, body.ref, body.reason, u.username, lang));
  }
}
