import { chart, code, date, dayNo, fail, fromDay, scale, txt } from './engine.mjs';
import { normalizeSetup, applySetup, snapshotCompany } from './professional-setup.mjs';
import { normalizeTax, applyTax } from './professional-tax.mjs';
import {
  applyHeaderTemplate, checkTaxTemplateLink, isTaxTemplate, normalizeTaxTemplate, taxTemplateCode,
  validatePurchaseTaxTemplate, validateSalesTaxTemplate,
} from './sales-tax-templates.mjs';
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
  const id = isTaxTemplate(kind) ? taxTemplateCode(body.code, data, kind) : code(body.code);
  const previous = data.professional.find(row => row.kind === kind && row.code === id);
  if (version !== (previous?.version ?? 0)) return null;
  const input = { kind, code:id, values };
  let fields, plans;
  switch (kind) {
    case 'company': case 'dimension': case 'custom-dimension': case 'account-category': case 'fiscal-year':
      fields = normalizeSetup(input, data);
      break;
    case 'item-tax': case 'tax-rule':
      fields = normalizeTax(input, data);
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
  if (type === 'cost_center') assertCenterUnused(data, ref);
  if (type === 'cost_center' || type === 'tax_template') checkTaxTemplateLink(data, event);
  for (const row of data.professional) {
    if (row.disabled) continue;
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
      const dueDate = fromDay(dayNo(date(origin)) + term.days);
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
  raw = applyHeaderTemplate(raw);
  if (original) {
    const event = { ...raw };
    for (const key of original.defaulted ?? []) {
      if (typeof key === 'number') {
        if (Array.isArray(event.lines) && event.lines[key] && empty(event.lines[key].taxRate)) {
          event.lines = event.lines.slice();
          event.lines[key] = { ...event.lines[key], taxRate: original.lines[key].taxRate };
        }
      } else if (key.startsWith('lineTemplate:')) {
        const i=Number(key.slice('lineTemplate:'.length));
        if (Array.isArray(event.lines) && event.lines[i] && empty(event.lines[i].taxTemplate)) {
          event.lines=event.lines.slice();
          event.lines[i]={...event.lines[i],taxTemplate:original.lines[i].taxTemplate};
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
  if (!data.professional.length && !raw.paymentMode && !raw.termRef && !raw.taxTemplate && raw.dimensions === undefined &&
      !Array.isArray(raw.lines)) return { event:raw };
  const event = applyTax(applyPolicy(applySetup(raw, data), data), data);
  const defaulted = ['center','book','taxTemplate','taxRate','paymentMode','cashAccount','termRef','dueDate']
    .filter(key => empty(raw[key]) && !empty(event[key]));
  for (const code of Object.keys(event.dimensions ?? {}))
    if (empty(raw.dimensions?.[code])) defaulted.push('dimensions:' + code);
  if (Array.isArray(event.lines)) event.lines.forEach((line, i) => {
    if (empty(raw.lines?.[i]?.taxRate) && !empty(line?.taxRate)) defaulted.push(i);
    if (empty(raw.lines?.[i]?.taxTemplate) && !empty(line?.taxTemplate)) defaulted.push('lineTemplate:'+i);
  });
  return { event, defaulted };
}

export function snapshotProfessional(e, data, defaulted) {
  if (defaulted?.length) e.defaulted = defaulted;
  if (!data.professional.length) return;
  // Freeze a shared template once per invoice. Replay must never consult the
  // current rate, account configuration, or default of a posted document.
  if (e.type === 'sale' || e.type === 'purchase') {
    const purchase = e.type === 'purchase';
    const kind = purchase ? 'purchase-tax-template' : 'sales-tax-template';
    const vat = purchase ? '113' : '213';
    const validate = purchase ? validatePurchaseTaxTemplate : validateSalesTaxTemplate;
    const refs=new Set((e.lines ?? [e]).map(l=>l.taxTemplate).filter(Boolean));
    if (refs.size) {
      const taxAccounts = new Set(chart(data.customAccounts)
        .filter(a => a.code === vat || a.accountType === 'Tax').map(a => a.code));
      const snapshots = data.professional.filter(t => isTaxTemplate(t.kind) && refs.has(t.code))
        .map(t => ({...(purchase && {kind}), code:t.code, version:t.version, name:t.name, taxCategory:t.taxCategory,
          rows:validate(t,data,e.date).map(r => ({...r,isTax:taxAccounts.has(r.account)}))}));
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
