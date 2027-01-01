import { Injectable } from '@nestjs/common';
import { compute, today } from '../../../../lib/engine.mjs';
import { bankClearanceProjection, budgetVarianceProjection, safeState } from '../../../../lib/farm-state.mjs';
import type { FarmContext } from '../../common/context.js';
import { allowedTypes, finance, owner } from '../../common/permissions.js';
import { StateQueryDto } from './dto/state-query.dto.js';

@Injectable()
export class DashboardService {
  async state({ store, u, lang, t, url, language, mode, json }: FarmContext) {
    const data = await store.localizedData(mode, lang, t);
    const query = StateQueryDto.from(url);
    const month = query.month || today().slice(0, 7);
    const totals = compute(data, month, t);
    const result = safeState(data, totals, u, allowedTypes(u), finance(u));
    if (finance(u)) {
      const shipments = Array.isArray(result.stockRecords) ? result.stockRecords : undefined;
      Object.assign(result, await store.carrierSettings.status(mode, shipments));
      result.documentEdits = await store.documentEdits(mode, data, month);
      if (url.searchParams.get('clearanceSummary') === '1')
        result.bankClearance = bankClearanceProjection(data, totals, t);
      if (url.searchParams.get('budgetVariance') === '1')
        result.budgetVariance = budgetVarianceProjection(data, totals, url.searchParams, t);
      const reports = await store.monthly.list(mode, month);
      result.monthlyReports = reports;
      result.cancelledPurchases = await store.cancelledPurchases(mode, month);
      result.cancelledSales = await store.cancelledSales(mode, month);
      result.cancelledJournals = await store.cancelledJournals(mode, month, data);
      result.cancelledLedger = await store.cancelledLedger(mode, month, data);
      result.journalAutomation = await store.journalAutomation(mode, data);
      result.cancelledPayments = await store.cancelledPayments(mode, month);
      result.salesAssignees = await store.salesAssignees(lang);
      result.shopUsers = await store.shopUsers(lang);
      result.payroll = await store.payroll.status(mode);
      if (owner(u) && data.closedThrough) {
        const last = data.closedThrough.slice(0, 7);
        result.closedVersion = last === month
          ? reports.find(r => r.status === 'current')?.version ?? null
          : await store.monthly.currentVersion(mode, last);
      }
      const bankFrom=url.searchParams.get('bankFrom');
      result.bankFeed = await store.bank.status(mode, month, totals.fx.accounts, totals.baseCurrency,
        bankFrom==='all'?data.start:bankFrom || undefined);
      result.bankDirectory = await store.bankDirectory.list(mode,data,result);
      result.chequeTemplates = await store.chequeTemplates.list(mode, totals.banking.templates);
      result.exchangeRates = await store.rates.status(mode);
      result.taxDocuments = await store.tax.status(mode, month, totals.baseCurrency);
    }
    if (owner(u)) Object.assign(result, { frappeSync: await store.frappeSync.status(mode) });
    if (owner(u)) result.subscription = await store.subscription(u.username, language);
    result.userName = (await store.displayUser(u, lang)).name;
    return json(result);
  }
}
