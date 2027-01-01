import { chart, fail } from './engine.mjs';
import { restrictedAccounts } from '../public/account-types.js';
import { companyAccountAllowed, companyAccounts } from '../public/company-accounts.js';

const profile=data=>data.professional?.find(row=>row.kind==='company');
const invalid=()=>fail('راجع خصائص الحساب ونوعه.');

export function normalizeCompanyAccounts(values,data) {
  const current=profile(data) ?? {};
  const accounts=chart(data.customAccounts);
  const blocked=restrictedAccounts(accounts);
  const byCode=new Map(accounts.map(row=>[row.code,row]));
  const result={};
  for (const [key] of companyAccounts) {
    const value=values[key]===undefined ? current[key] : values[key];
    if (value===undefined || value==='') continue;
    if (typeof value!=='string' || blocked.has(value) || !companyAccountAllowed(key,byCode.get(value))) invalid();
    result[key]=value;
  }
  // A subledger cannot reconcile an existing manual balance. Write-offs
  // are already tied to individual invoices, so they remain eligible.
  const controls=new Set(['defaultReceivableAccount','defaultPayableAccount','defaultAdvanceReceivedAccount',
    'defaultAdvancePaidAccount','defaultDeferredExpenseAccount','defaultDeferredRevenueAccount']
    .filter(key=>result[key] && !byCode.get(result[key]).builtIn).map(key=>result[key]));
  if (controls.size && data.events?.some(e=>e.type==='journal' && !e.voided && !e.postedWriteOff &&
    e.lines?.some(line=>controls.has(line.account)))) invalid();
  if (values.enableStockDeliveredButNotBilled && !result.stockDeliveredButNotBilled ||
      values.enableProvisionalAccountingForNonStockItems && !result.defaultProvisionalAccount ||
      values.bookAdvancePaymentsInSeparatePartyAccount && (!result.defaultAdvanceReceivedAccount || !result.defaultAdvancePaidAccount))
    invalid();
  return result;
}

// An explicit payment account and the mode-specific default take priority.
export function companyCashDefault(event,data) {
  if (event.cashAccount || event.fxAccount ||
      !['open_cash','capital','draw','receive','pay','advance','refund_advance','deferred_contract'].includes(event.type)) return event;
  const company=profile(data);
  if (!company) return event;
  const mode=event.paymentMode && data.events.find(e=>e.type==='payment_mode' && e.ref===event.paymentMode &&
    !e.voided && e.date<=event.date);
  const cashAccount=mode?.modeType==='bank' ? company.defaultBankAccount :
    mode?.modeType==='cash' ? company.defaultCashAccount : company.defaultCashAccount || company.defaultBankAccount;
  return cashAccount ? {...event,cashAccount} : event;
}

// Keep only fields used by this voucher. A retry or ledger replay must never
// pick up defaults changed after posting, including deletion of a default.
export function snapshotCompanyAccounts(event,data) {
  const company=profile(data);
  if (!company) return;
  const selected={};
  const use=(...keys)=>{
    for (const key of keys) if (company[key]) selected[key]=company[key];
  };
  if (['receive','pay','fx_sell','advance','refund_advance','allocate_advance','remit_tax'].includes(event.type))
    use('exchangeGainAccount','exchangeLossAccount','exchangeGainLossAccount');
  if (event.type==='fx_revalue') use('unrealizedExchangeGainLossAccount');
  if (event.postedStockNote?.phase==='receipt' || event.type==='purchase' && event.postedStockBilling?.direct)
    use('stockReceivedButNotBilled','defaultPurchasePriceVarianceAccount');
  if (event.postedStockNote?.phase==='contract-credit' && Number(event.postedStockNote.supplierCredit) &&
      company.bookAdvancePaymentsInSeparatePartyAccount) use('defaultAdvancePaidAccount');
  if (event.postedStockNote?.phase==='delivery' && company.enableStockDeliveredButNotBilled)
    use('stockDeliveredButNotBilled');
  switch (event.type) {
    case 'receive': case 'pay': use('defaultDiscountAccount'); break;
    case 'sale': use('defaultReceivableAccount','defaultIncomeAccount'); break;
    case 'purchase': use('defaultPayableAccount','defaultPurchasePriceVarianceAccount'); break;
    case 'dispose': use('defaultReceivableAccount'); break;
    case 'flock': case 'asset_add': use('defaultPayableAccount'); break;
    case 'open_due': use(event.direction==='ar'?'defaultReceivableAccount':'defaultPayableAccount'); break;
    case 'expense':
      if (event.wages!=='yes') use('defaultPayableAccount');
      if (event.admin==='yes') use('defaultExpenseAccount','serviceExpenseAccount');
      break;
    case 'stock_receipt': case 'stock_issue':
    case 'waste': case 'adjust': use('stockAdjustmentAccount'); break;
    case 'asset': case 'open_asset':
      if (event.type==='asset') use('defaultPayableAccount','capitalWorkInProgressAccount');
      use('accumulatedDepreciationAccount','depreciationExpenseAccount','seriesForDepreciationEntry');
      if (company.depreciationCostCenter && data.events.some(row=>row.type==='cost_center' && !row.voided &&
          row.ref===company.depreciationCostCenter && row.date<=event.date)) use('depreciationCostCenter');
      break;
    case 'deferred_contract': use(event.flow==='income'?'defaultDeferredRevenueAccount':'defaultDeferredExpenseAccount'); break;
    case 'advance': case 'unlink_payment':
      if (company.bookAdvancePaymentsInSeparatePartyAccount) use('defaultAdvanceReceivedAccount','defaultAdvancePaidAccount');
      break;
  }
  if (Object.keys(selected).length) event.postedCompanyAccounts=selected;
}
