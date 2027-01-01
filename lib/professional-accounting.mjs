import { chart, checkInvoiceTaxInput, code, date, dayNo, fail, scale, txt } from './engine.mjs';
import { paymentDueDate } from '../public/stock-payment-terms.js';
import { companyCommand } from './company-command.mjs';
import { checkDimensionSourceChange, dimensionCommand } from './custom-dimensions.mjs';
import { dimensionFieldname } from '../public/dimension-sources.js';
import { deleteFiscalYear, importFiscalYears } from './fiscal-years.mjs';
import { categoryCode, categoryCommand, importCategories } from './account-categories.mjs';
import { snapshotDimensionOffsets } from './dimension-postings.mjs';
import { companyCashDefault, snapshotCompanyAccounts } from './company-accounts.mjs';
import { normalizeSetup, applySetup, snapshotCompany } from './professional-setup.mjs';
import { normalizeWithholdingCategory } from './withholding-categories.mjs';
import { normalizeTax, applyTax } from './professional-tax.mjs';
import { normalizeItemTaxTemplate, validateItemTaxTemplate } from './item-tax-templates.mjs';
import { itemTaxSources } from '../public/item-tax.js';
import { itemCenterFields } from '../public/item-accounting.js';
import { invoiceTemplates } from '../public/sales-tax-templates.js';
import {
  applyHeaderTemplate, checkTaxTemplateLink, isTaxTemplate, normalizeTaxTemplate, taxTemplateCode,
  validatePurchaseTaxTemplate, validateSalesTaxTemplate,
} from './sales-tax-templates.mjs';
import { distributionCode } from './monthly-distribution.mjs';
import { normalizeBudget, snapshotAllocation, assertCenterUnused } from './professional-budget.mjs';

function flag(value) {
  if (value !== undefined && typeof value !== 'boolean') fail('تعريف غير صالح');
  return value ?? false;
}

function checkSettings(id, kind, values, keys) {
  if (id !== kind || Object.keys(values).some(key => !keys.includes(key))) fail('تعريف غير صالح');
}

function defaults(values, data) {
  const definition = (key, type) => {
    const ref = txt(values[key], 'المرجع', 80, true);
    if (ref && !data.events.some(e => e.type === type && e.ref === ref)) fail('التعريف غير متاح بتاريخ المستند.');
    return ref;
  };
  return {
    saleTerm: definition('saleTerm', 'payment_term'),
    purchaseTerm: definition('purchaseTerm', 'payment_term'),
    paymentMode: definition('paymentMode', 'payment_mode'),
    staleDays: scale(values.staleDays ?? 0, 0, 'عدد الأيام', true, 365),
    enforceFreshRates: flag(values.enforceFreshRates),
    showBalances: flag(values.showBalances ?? true),
  };
}

export function professionalRecord(body, data) {
  const { kind, values, version } = body ?? {};
  if (!values || typeof values !== 'object' || Array.isArray(values) ||
      !Number.isSafeInteger(version) || version < 0) fail('تعريف غير صالح');
  if (kind==='fiscal-year' && values.action==='import') return importFiscalYears(body,data);
  if (kind==='account-category' && values.action==='import') return importCategories(body,data);
  let generated;
  if (version===0 && (body.code===undefined || body.code==='') && !values.action) {
    if (kind==='custom-dimension') generated=dimensionFieldname(values.name || values.documentType);
    if (kind==='account-category') generated=categoryCode(values.name,data);
  }
  const id = kind==='distribution' ? distributionCode(body,data) : isTaxTemplate(kind) ? taxTemplateCode(body.code, data, kind) : code(generated ?? body.code);
  const previous = data.professional.find(row => row.kind === kind && row.code === id);
  if (version !== (previous?.version ?? 0)) return null;
  if (kind==='fiscal-year' && values.action==='delete') return deleteFiscalYear(values,previous,data);
  if (kind==='custom-dimension' && values.action!==undefined) return dimensionCommand(values,previous,data);
  if (kind==='account-category' && values.action!==undefined) return categoryCommand(values,previous,data);
  const input = { kind, code:id, values };
  let fields, plans;
  switch (kind) {
    case 'company':
      if (values.action==='saveBranch' && values.disabled && previous?.branches?.some(row=>row.code===values.code && !row.disabled))
        checkDimensionSourceChange(data,'Branch',values.code);
      return companyCommand(input,data,previous,professionalRecord);
    case 'dimension': case 'custom-dimension': case 'account-category': case 'fiscal-year':
      fields = normalizeSetup(input, data);
      break;
    case 'item-tax': case 'tax-rule':
      fields = normalizeTax(input, data);
      break;
    case 'tax-withholding-category':
      fields = normalizeWithholdingCategory(input, data);
      break;
    case 'item-tax-template':
      fields = normalizeItemTaxTemplate(input, data);
      break;
    case 'sales-tax-template': case 'purchase-tax-template':
      fields = normalizeTaxTemplate(input, data);
      break;
    case 'distribution': case 'allocation': case 'annual-budget':
      ({ fields, plans } = normalizeBudget(input, data));
      break;
    case 'policy':
      checkSettings(id, kind, values, ['saleTerm','purchaseTerm','paymentMode','staleDays','enforceFreshRates','showBalances']);
      fields = defaults(values, data);
      break;
    case 'subscriptions':
      checkSettings(id, kind, values, ['graceDays','cycles','cancelAfterGrace','prorate']);
      fields = {
        graceDays: scale(values.graceDays, 0, 'عدد الأيام', true, 365),
        cycles: scale(values.cycles, 0, 'عدد الدورات', false, 120),
        cancelAfterGrace: flag(values.cancelAfterGrace),
        prorate: flag(values.prorate),
      };
      break;
    default: fail('تعريف غير صالح');
  }
  return { record: { ...fields, kind, code:id, version:version + 1 }, plans };
}

export function checkDefinitionRemoval(data, event) {
  const { type, ref } = event;
  if (type === 'cost_center') {
    assertCenterUnused(data, ref);
    if (data.items?.some(item => item.itemDefaults?.some(row => itemCenterFields.some(key => row[key] === ref))))
      fail('التعريف مرتبط بإعداد محاسبي. عدّل الإعداد قبل الإلغاء.');
  }
  if (type === 'cost_center' || type === 'tax_template') checkTaxTemplateLink(data, event);
  for (const row of data.professional) {
    if (row.disabled) continue;
    if (type==='cost_center' && row.against==='center' && row.target===ref &&
        ((row.kind==='budget-document' && !row.deleted && row.status!=='cancelled') ||
         (row.kind==='budget-commitment' && !row.closed))) fail('يرتبط هذا التعريف بميزانية نشطة.');
    if (row.kind==='company' && type==='cost_center' &&
        ([row.roundOffCostCenter,row.depreciationCostCenter].includes(ref) || row.branches?.some(b=>b.center===ref)))
      fail('التعريف مرتبط بإعداد محاسبي. عدّل الإعداد قبل الإلغاء.');
    if ((row.kind === 'dimension' && row.defaultRef === ref) ||
        (row.kind === 'tax-rule' && row.template === ref) ||
        (row.kind === 'policy' && [row.saleTerm, row.purchaseTerm, row.paymentMode].includes(ref)))
      fail('التعريف مرتبط بإعداد محاسبي. عدّل الإعداد قبل الإلغاء.');
  }
}

function applyPolicy(raw, data) {
  const policy = data.professional.find(row => row.kind === 'policy');
  const available = ref => ref && data.events.find(e => e.ref === ref && e.date <= raw.date);
  if (policy?.enforceFreshRates) {
    for (const ref of [raw.invoiceRateRef, raw.rateRef, raw.paymentRateRef, raw.settlementRateRef]) {
      const quote = available(ref);
      if (quote?.type === 'fx_rate' && dayNo(date(raw.date)) - dayNo(quote.sourceDate || quote.date) > policy.staleDays)
        fail('سعر الصرف أقدم من المهلة المحددة. اختر سعرًا أحدث.');
    }
  }
  if (['receive','pay'].includes(raw.type)) {
    const mode = available(raw.paymentMode || policy?.paymentMode);
    if (mode?.type === 'payment_mode') {
      const useDefault = mode.defaultAccount && !raw.cashAccount && !raw.fxAccount;
      return { ...raw, paymentMode:mode.ref, ...(useDefault ? { cashAccount:mode.defaultAccount } : {}) };
    }
  }
  if (['sale','purchase'].includes(raw.type) && !raw.dueDate) {
    const term = available(raw.termRef || policy?.[raw.type + 'Term']);
    if (term?.type === 'payment_term') {
      const origin = raw.type==='purchase' && raw.billDate ? raw.billDate : raw.date;
      const dueDate = paymentDueDate(term,date(origin));
      return { ...raw, termRef:term.ref, dueDate };
    }
  }
  return raw;
}

// Only fill fields omitted on the first submission. A retry must compare
// against the original choices even when defaults have since been edited.
const empty = value => value == null || value === '';
export function prepareProfessionalEvent(raw, data, original) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('عملية غير صالحة');
  checkInvoiceTaxInput(raw);
  raw = applyHeaderTemplate(raw);
  if (original) {
    const event = { ...raw };
    for (const key of original.defaulted ?? []) {
      if (typeof key === 'number') {
        if (Array.isArray(event.lines) && event.lines[key] && empty(event.lines[key].taxRate)) {
          event.lines = event.lines.slice();
          event.lines[key] = { ...event.lines[key], taxRate: original.lines[key].taxRate };
        }
      } else if (key.startsWith('replacedItemTax:')) {
        const [,index,requested]=key.split(':');
        if (index==='header') {
          if (event.itemTaxTemplate===requested) event.itemTaxTemplate=original.itemTaxTemplate;
        } else if (event.lines?.[index]?.itemTaxTemplate===requested && Array.isArray(event.lines)) {
          event.lines=event.lines.slice();
          event.lines[index]={...event.lines[index],itemTaxTemplate:original.lines[index].itemTaxTemplate};
        }
      } else if (key.startsWith('lineTemplate:') || key.startsWith('itemTemplate:') || key.startsWith('lineRule:') || key.startsWith('lineLocation:')) {
        const i=Number(key.split(':')[1]);
        const field=key.startsWith('itemTemplate:')?'itemTaxTemplate':key.startsWith('lineRule:')?'taxRule':
          key.startsWith('lineLocation:')?'location':'taxTemplate';
        if (Array.isArray(event.lines) && event.lines[i] && empty(event.lines[i][field])) {
          event.lines=event.lines.slice();
          event.lines[i]={...event.lines[i],[field]:original.lines[i][field]};
        }
      } else if (key.startsWith('dimensions:')) {
        const code = key.slice('dimensions:'.length);
        if ((event.dimensions === undefined || (event.dimensions && typeof event.dimensions === 'object' &&
            !Array.isArray(event.dimensions))) && empty(event.dimensions?.[code]))
          event.dimensions = { ...event.dimensions, [code]: original.dimensions[code] };
      } else if (empty(event[key])) event[key] = original[key];
    }
    return { event };
  }
  if (!data.professional.length && !raw.branch && !raw.paymentMode && !raw.termRef && !raw.taxTemplate && !raw.itemTaxTemplate && !raw.itemTaxRevision && raw.dimensions === undefined &&
      raw.categories === undefined && !Array.isArray(raw.lines)) return { event:raw };
  const event = applyTax(companyCashDefault(applyPolicy(applySetup(raw, data), data), data), data);
  const defaulted = ['branch','location','center','book','taxTemplate','taxRule','itemTaxTemplate','taxRate','paymentMode','cashAccount','termRef','dueDate']
    .filter(key => empty(raw[key]) && !empty(event[key]));
  if (event.itemTaxTemplate && raw.itemTaxTemplate && event.itemTaxTemplate!==raw.itemTaxTemplate)
    defaulted.push('replacedItemTax:header:'+raw.itemTaxTemplate);
  for (const code of Object.keys(event.dimensions ?? {}))
    if (empty(raw.dimensions?.[code])) defaulted.push('dimensions:' + code);
  if (Array.isArray(event.lines)) event.lines.forEach((line, i) => {
    if (empty(raw.lines?.[i]?.location) && !empty(line?.location)) defaulted.push('lineLocation:'+i);
    if (empty(raw.lines?.[i]?.taxRate) && !empty(line?.taxRate)) defaulted.push(i);
    if (empty(raw.lines?.[i]?.taxTemplate) && !empty(line?.taxTemplate)) defaulted.push('lineTemplate:'+i);
    if (line?.taxRule) defaulted.push('lineRule:'+i);
    if (empty(raw.lines?.[i]?.itemTaxTemplate) && !empty(line?.itemTaxTemplate)) defaulted.push('itemTemplate:'+i);
    if (line?.itemTaxTemplate && raw.lines?.[i]?.itemTaxTemplate && line.itemTaxTemplate!==raw.lines[i].itemTaxTemplate)
      defaulted.push('replacedItemTax:'+i+':'+raw.lines[i].itemTaxTemplate);
  });
  return { event, defaulted };
}

export function snapshotProfessional(e, data, defaulted) {
  if (defaulted?.length) e.defaulted = defaulted;
  if (!data.professional.length) return;
  snapshotCompanyAccounts(e,data);
  snapshotDimensionOffsets(e,data);
  // Freeze a shared template once per invoice. Replay must never consult the
  // current rate, account configuration, or default of a posted document.
  if (e.type === 'sale' || e.type === 'purchase') {
    const purchase = e.type === 'purchase';
    const kind = purchase ? 'purchase-tax-template' : 'sales-tax-template';
    const vat = purchase ? '113' : '213';
    const validate = purchase ? validatePurchaseTaxTemplate : validateSalesTaxTemplate;
    const refs=new Set((e.lines ?? [e]).map(l=>l.taxTemplate).filter(Boolean));
    const itemRefs=new Set((e.lines ?? [e]).map(l=>l.itemTaxTemplate).filter(Boolean));
    const ruleRefs=new Set((e.lines ?? [e]).map(l=>l.taxRule).filter(Boolean));
    if (ruleRefs.size) e.postedTaxRules=[...ruleRefs].map(code=>{
      const rule=data.professional.find(r=>r.kind==='tax-rule' && r.code===code && r.appliesTo===e.type && !r.deleted && !r.disabled);
      if (!rule) fail('التعريف غير متاح بتاريخ المستند.');
      return {code,version:rule.version,template:rule.template,name:rule.name};
    });
    if (itemRefs.size) {
      const available=itemTaxSources({professional:data.professional,chartOfAccounts:chart(data.customAccounts)},e.type);
      e.postedItemTax=[...itemRefs].map(code=>{
        const record=data.professional.find(t=>t.kind==='item-tax-template' && t.code===code);
        validateItemTaxTemplate(record,data);
        const source=available.find(t=>t.code===code);
        if (!source) fail('التعريف غير متاح بتاريخ المستند.');
        return {code,name:source.name,version:source.version,rows:source.rows};
      });
    }
    if (refs.size) {
      const taxAccounts = new Set(chart(data.customAccounts)
        .filter(a => a.code === vat || a.accountType === 'Tax').map(a => a.code));
      const snapshots = data.professional.filter(t => isTaxTemplate(t.kind) && refs.has(t.code))
        .map(t => ({...(purchase && {kind}), code:t.code, version:t.version, name:t.name, taxCategory:t.taxCategory,
          rows:validate(t,data,e.date).map(r => ({...r,isTax:taxAccounts.has(r.account)}))}));
      // A dated single-rate voucher also supplies the base account to
      // override. Freeze it alongside any professional document template.
      if (itemRefs.size) for (const t of invoiceTemplates(data)) {
        if (t.version!==0 || t.appliesTo!==e.type || !refs.has(t.code) || t.date>e.date) continue;
        snapshots.push({kind,code:t.code,version:0,name:t.name,rows:t.rows.map(r=>({...r,isTax:true}))});
      }
      if (snapshots.length) e[purchase ? 'postedPurchaseTax' : 'postedSalesTax'] = snapshots;
    }
  }
  snapshotCompany(e, data);
  snapshotAllocation(e, data);
  if (e.type === 'subscription') {
    const policy = data.professional.find(row => row.kind === 'subscriptions');
    if (policy) e.postedSubscription = policy;
  }
}
