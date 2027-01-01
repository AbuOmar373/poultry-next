import { postingCenterOptions } from '../../../../public/center-options.js';
import { moneyScale } from '../../../../public/base-currency.js';
import { setupMenu as menu } from '../extension-menus.js';
import { costCenterChart } from './cost-centers.js';
import { customDimensionFields, scopeLabel } from './custom-dimensions.js';
import { dimensionEntries } from '../../../../public/accounting-dimensions.js';
import { suggestTax, taxDefinitions } from './professional-tax.js';
import * as wh from './withholding-categories.js';
import * as itemTemplates from './item-tax-templates.js';
import { itemTaxSources } from '../../../../public/item-tax.js';
import { branchCenter, invoiceBranchField } from '../../../../public/invoice-branch.js';
import { taxRuleFields } from '../../../../public/tax-rule-details.js';
import * as salesTax from './sales-tax-templates.js';
import { invoiceTemplates, templateLabel } from '../../../../public/sales-tax-templates.js';
import { bindInstallments, installmentEditor, paymentTermDetails, paymentTermPayload } from './payment-terms.js';
import { paymentDueDate } from '../../../../public/stock-payment-terms.js';
import { statementTemplates } from '../reports/statement-templates.js';
export function types(tr) {
  return {
    cost_center:tr('مركز تكلفة'), finance_book:tr('دفتر مالي'), payment_mode:tr('طريقة دفع'),
    payment_term:tr('شرط سداد'), tax_template:tr('قالب ضريبة'), journal_template:tr('قالب قيد'),
    statement_template:tr('قالب قائمة مالية'), dunning_type:tr('نوع مطالبة'),
  };
}

const definitions = {
  'cost-centers':'cost_center', 'finance-books':'finance_book', 'journal-templates':'journal_template',
  'custom-financial-statement':'statement_template', 'payment-terms':'payment_term',
  'payment-modes':'payment_mode', 'tax-templates':'tax_template', 'dunning-types':'dunning_type',
};

const taxScopes = new Map([
  ['sales-tax-template', 'sale'], ['purchase-tax-template', 'purchase'], ['tax-withholding-category', 'pay'],
]);

export function setupFields(type,{ state, sf, tr }) {
  const fields = [];
  const branch=['sale','purchase'].includes(type) && invoiceBranchField({state,tr,sf});
  function pick(name, definition, condition=true) {
    if (!condition) return;
    const templates=definition==='tax_template' && ['sale','purchase'].includes(type);
    const options = definition === 'cost_center' ? postingCenterOptions(state) :
      (templates?invoiceTemplates(state):state.setup)?.filter(r => r.type === definition && !r.isGroup && (!r.appliesTo || r.appliesTo === type))
      .map(r => [r.ref,(templates?templateLabel(r,tr):r.name) + ' · ' + r.ref]);
    if (!options?.length) return;
    const dimension = state.professional?.find(r => r.kind === 'dimension' && r.code === name && !r.disabled);
    const policy = state.professional?.find(r => r.kind === 'policy' && !r.disabled);
    const preset = branch && name==='center' ? branchCenter(state,branch.value) : name === 'termRef' ? policy?.[type + 'Term'] :
      name === 'paymentMode' ? policy?.paymentMode : dimension?.defaultRef;
    const selected = options.some(([ref]) => ref === preset) ? preset : '';
    fields.push(sf(name, dimension?.name || types(tr)[definition], options, selected,
      type === 'journal' && !!dimension?.required));
  }
  if (branch) fields.push(branch);
  pick('center','cost_center',['sale','purchase','expense','journal','asset','asset_add','flock','dispose','pay','receive'].includes(type));
  pick('book','finance_book',['journal','sale','purchase'].includes(type));
  fields.push(...customDimensionFields(type, state, sf, tr));
  pick('paymentMode','payment_mode',['pay','receive'].includes(type));
  pick('taxTemplate','tax_template',['purchase','sale','pay'].includes(type));
  if (['sale','purchase'].includes(type)) {
    const choices=itemTaxSources(state,type).map(t=>[t.code,t.name+' · '+t.code]);
    if (choices.length) fields.push({...sf('itemTaxTemplate',tr('قالب ضريبة الصنف'),
      [['!none',tr('دون قالب صنف')],...choices],'',false),emptyLabel:tr('تلقائي')});
  }
  pick('termRef','payment_term',['sale','purchase'].includes(type));
  pick('noticeType','dunning_type',type === 'dunning');
  return fields;
}

const paymentTypes = tr => [['cash',tr('نقدي')],['bank',tr('مصرفي')],['cheque',tr('شيك مصرفي')],['general',tr('عام')]];

export function templateInput(el,state) {
  const elements = el.form.elements;
  if (el.name === 'paymentMode' && elements.cashAccount && !elements.fxAccount?.value) {
    const method = state.setup.find(row => row.ref === el.value);
    const fallback = el.form.dataset.type === 'receive' ? '111' : state.accountingSettings.cashAccount;
    elements.cashAccount.value = method?.defaultAccount || fallback;
  }
  const tax = elements.taxRate ?? elements.withholdingRate;
  if (el.name === 'taxTemplate') {
    const preset = invoiceTemplates(state).find(row => row.ref === el.value);
    if (preset) tax.value = preset.percent;
    else tax.value = state.accountingSettings?.[el.form.dataset.type+'Tax'] ?? '';
  }
  if (el === tax && elements.taxTemplate) elements.taxTemplate.value = '';
  if (['item','party','date','product','taxTemplate','taxRate'].includes(el.name) ||
      taxRuleFields(el.form.dataset.type).includes(el.name))
    suggestTax(el.form, state, elements, el.name);
  if (el.name === 'dueDate' && elements.termRef) elements.termRef.value = '';
  if (['date','billDate','termRef'].includes(el.name) && elements.termRef && elements.date.value) {
    const term = state.setup.find(row => row.ref === elements.termRef.value);
    if (term) {
      elements.dueDate.value = paymentDueDate(term,elements.billDate?.value || elements.date.value);
      elements.dueDate.dataset.edited = 'yes';
    } else if (el.name === 'termRef') {
      delete elements.dueDate.dataset.edited;
      elements.dueDate.value = '';
    }
  }
}

function statement(ctx, exporting) {
  const { state, tr, E, panel, table, csv, params, M, btn, view, link } = ctx;
  const rows = statementTemplates(state);
  const template = rows.find(r => r.ref === params.get('template')) ?? rows[0];
  const heads = [tr('الحساب'),tr('مدين'),tr('دائن'),tr('صافي الرصيد')];
  const lines = template?.accounts.map(account => {
    const b = state.balances[account];
    return [account,Math.max(b,0),Math.max(-b,0),b];
  }) ?? [];
  const totals = [1,2,3].map(i => lines.reduce((sum,r) => sum+r[i],0));
  const label = account => account + ' · ' + state.accounts[account][0];
  const categoryByAccount=new Map();
  for (const row of template?.linked ?? []) for (const id of row.accounts) categoryByAccount.set(id,row);
  if (exporting) {
    if (template?.unavailable) return;
    const categories=template?.linked?.length;
    if (categories) heads.push(tr('تصنيف الحساب'));
    return csv(view,heads,[...lines.map(([id,...v]) => [label(id),...v.map(n => n / moneyScale(state)),
      ...(categories?[categoryByAccount.get(id)?.name || '']:[])]),
      [tr('الإجمالي'),...totals.map(n => n / moneyScale(state)),...(categories?['']:[])]]);
  }
  const picker = rows.length ? `<select class="select-top" data-acc-filter="template" aria-label="${E(tr('قالب قائمة مالية'))}">
    ${rows.map(r => `<option value="${E(r.ref)}" ${template === r ? 'selected' : ''}>${E(r.name)} · ${E(r.ref)}</option>`).join('')}</select>` : '';
  const links=template?.linked?.map(row=>link('settings',row.name,
    {section:'account-category',acCode:row.code},'btn small')).join('');
  const body=template?.unavailable ? E(tr('راجع حسابات القائمة المالية.')) :
    (links?'<div class="actions">'+E(tr('تصنيف الحساب'))+' '+links+'</div>':'')+
    table(heads,lines.map(([id,...v]) => [link('general-ledger',label(id),{account:id}),...v.map(M)]),
      {total:[tr('الإجمالي'),...totals.map(M)], hint:template?'':tr('أنشئ قالبًا لاختيار الحسابات.')});
  return panel(template?.name ?? tr('القوائم المالية المخصصة'),tr('رصيد الحسابات المختارة حتى نهاية الفترة. الرصيد الدائن سالب.'),body,
    picker + btn(tr('قالب قائمة مالية'),'acc-setup-statement_template','','primary','plus'));
}

function itemTaxes({ state, tr, E, withPeriod, panel, table }) {
  const heads = [tr('الصنف'), tr('الاسم'), tr('فئة ضريبة المبيعات'), tr('فئة ضريبة المشتريات')];
  const rows = state.items.map(item => [item.code, item.name, item.salesTaxCategory || '—', item.purchaseTaxCategory || '—']);
  return panel(tr('الأصناف'), tr('تُطبّق فئة المبيعات أو المشتريات قالبها الساري عند غياب ضريبة صنف أو قاعدة أكثر تحديدًا.'),
    table(heads, rows.map(([code, ...fields]) => {
      const url = withPeriod('/items?code=' + encodeURIComponent(code) + '#tax');
      return [`<a class="acc-link" href="${E(url)}">${E(code)}</a>`, ...fields.map(E)];
    })));
}

function taxDefaults({ state, tr, TYPE, E, panel, table, btn }) {
  const heads = [tr('العملية'), tr('ضريبة القيمة المضافة (%)')];
  const rows = ['sale', 'purchase'].map(type => [TYPE[type], state.accountingSettings[type + 'Tax']]);
  return panel(tr('الإعدادات الافتراضية'), tr('تظهر القيم المقترحة في النماذج الجديدة ويمكن تغييرها لكل مستند.'),
    table(heads, rows.map(([name, rate]) => [E(name), rate === '' ? '—' : E(rate)])),
    btn(tr('تعديل'), 'acc-settings', '', 'primary', 'edit'));
}

export function render(ctx, exporting) {
  const { tr, TYPE, state, view, btn, panel, table, link, E, csv, M } = ctx;
  const type = definitions[view];
  const section = type === 'tax_template' ? ctx.params?.get('section') : null;
  if (section==='sales-tax-template' || section==='purchase-tax-template') return salesTax.render(ctx,exporting);
  if (section==='item-tax-template') {
    const templates=itemTemplates.render(ctx,exporting);
    if (exporting) return templates;
    return templates+taxDefinitions(ctx,'item-tax',false)+itemTaxes(ctx);
  }
  if (section==='tax-rule') {
    const definitions=taxDefinitions(ctx,'tax-rule',exporting);
    return exporting ? definitions : definitions+taxDefaults(ctx);
  }
  const withholding=section==='tax-withholding-category';
  if (withholding && exporting && wh.useCategoryExport(ctx)) return wh.render(ctx,true);
  const categories=withholding && !exporting ? wh.render(ctx,false) : '';
  const appliesTo = taxScopes.get(section);
  if (type === 'statement_template') return statement(ctx,exporting);
  const rows = (type==='tax_template' ? invoiceTemplates(state) : state.setup)
    .filter(row => row.type === type && (!appliesTo || row.appliesTo === appliesTo));
  if (type === 'cost_center') return costCenterChart(ctx, rows, exporting);
  const tag = type === 'finance_book' ? 'book' : '';
  const movements = tag ? ctx.periodRows(state.journal).filter(row => row.periodClosing !== true).flatMap(dimensionEntries) : [];
  const journal = type === 'journal_template';
  const title = categories ? tr('قوالب الاستقطاع الثابتة') : appliesTo ? TYPE[appliesTo] : menu(tr)[2][view];
  const heads = [tr('المرجع'),tr('تاريخ الحركة'),tr('الاسم'),tr('التفاصيل')];
  if (tag) heads.push(tr('الإيرادات'),tr('المصروفات'),tr('صافي النتيجة'));
  const data = rows.map(r => {
    let detail = r.note;
    if (type === 'payment_mode') detail = [
      paymentTypes(tr).find(([id]) => id === (r.isCheque?'cheque':r.modeType))?.[1],
      r.defaultAccount && r.defaultAccount + ' · ' + state.accounts[r.defaultAccount][0], r.note,
    ].filter(Boolean).join(' · ');
    if (journal) detail = r.lines.map(l => [l.account, state.accounts[l.account][0], scopeLabel(state,r,l)].filter(Boolean).join(' · ') +
      ' ' + (Number(l.debit) ? tr('مدين') + ' ' + l.debit : tr('دائن') + ' ' + l.credit)).join(' / ');
    if (type === 'payment_term') detail = paymentTermDetails(r,tr);
    if (type === 'tax_template') detail = TYPE[r.appliesTo] + ' · ' + (r.complex ? tr('الضرائب والرسوم')+' · '+r.rows.length : r.percent + '%') +
      (r.journalThreshold ? ' · '+tr('حد الاستقطاع للقيد')+' '+r.journalThreshold : '');
    const values = [r.ref,r.date,r.name,detail || '—'];
    if (tag) {
      let income = 0, expense = 0;
      for (const j of movements) if (j[tag] === r.ref) for (const l of j.lines) {
        const group = state.accounts[l.account][1];
        if (group === 'income') income += l.credit-l.debit;
        if (group === 'expense') expense += l.debit-l.credit;
      }
      values.push(income,expense,income-expense);
    }
    return values;
  });
  if (exporting) return csv(appliesTo ? section : view,heads,data.map(row => row.map(v => typeof v === 'number' ? v / moneyScale(state) : v)));
  const add = btn(TYPE[type],journal ? 'acc-journal' : 'acc-setup-'+type,journal ? 'template' : appliesTo || '','primary','plus');
  return categories+panel(title,tag ? tr('تقتصر نتيجة الشهر على القيود المرتبطة بالتعريف. افتح الاسم لعرض حركته.') : '',
    table([...heads,''],data.map((row,i) => [btn(row[0],rows[i].version ? (rows[i].appliesTo==='sale'?'acc-stax-edit':'acc-ptpl-edit') : 'detail',row[0],'small ghost'),E(row[1]),
      tag ? link('general-ledger',row[2],{[tag]:row[0]}) : E(row[2]),E(row[3]),...row.slice(4).map(M),
      journal ? btn(tr('إنشاء قيد'),'acc-journal','use:'+row[0],'small') : ''])),add);
}

export function open(ctx, action, appliesTo = '') {
  const { state, tr, TYPE, sf, tf, df, nf, noteField, dialog, formHTML, defaultDate, newRef, E } = ctx;
  const type = action.slice('acc-setup-'.length);
  if (type==='tax_template' && appliesTo==='purchase') return salesTax.open(ctx,'acc-ptpl-new','');
  if (type==='tax_template' && appliesTo==='sale') return salesTax.open(ctx,'acc-stax-new','');
  const fields = [df('date',tr('تاريخ الحركة'),defaultDate(type)),tf('ref',tr('المرجع'),newRef(type)),tf('name',tr('الاسم'))];
  if (type === 'payment_mode') fields.push(
    sf('modeType',tr('النوع'),paymentTypes(tr),appliesTo==='cheque'?'cheque':'cash'),
    sf('defaultAccount',tr('الحساب النقدي الافتراضي'),state.chartOfAccounts.filter(a=>a.cash)
      .map(a=>[a.code,a.code + ' · ' + a.name]),'',false));
  let extra = '';
  if (type === 'payment_term') extra = installmentEditor(ctx, fields);
  if (type === 'tax_template') {
    const operations = [...taxScopes.values()].filter(t => !appliesTo || t === appliesTo);
    fields.push(sf('appliesTo',tr('العملية'),operations.map(t => [t,TYPE[t]]),appliesTo),
      { ...nf('percent',tr('النسبة المئوية'), '', '0.01'), max:appliesTo === 'pay' ? 99.99 : 100 });
    if (operations.includes('pay')) fields.push({...nf('journalThreshold',tr('حد الاستقطاع للقيد')),required:false});
  }
  if (type === 'statement_template') {
    const categories=state.professional?.filter(c=>c.kind==='account-category' && !c.disabled && !c.deleted);
    if (categories?.length) {
      extra='<fieldset class="acc-choices"><legend>'+E(tr('تصنيف الحساب'))+'</legend>'+
        categories.map((c,i)=>`<label class="checkbox-row"><input type="checkbox" name="category${i}" value="${E(c.code)}">
          ${E(c.name)} · ${c.accounts.length}</label>`).join('')+'</fieldset>'+
        '<p class="caption">'+E(tr('يتبع القالب الحسابات المرتبطة بالتصنيف، ويحسب كل حساب مرة واحدة.'))+'</p>';
    }
    extra += '<fieldset class="acc-choices"><legend>'+E(tr('الحسابات'))+'</legend>' +
      state.trial.map((a,i) => `<label class="checkbox-row"><input type="checkbox" name="include${i}" value="${E(a.account)}">
        ${E(a.account)} · ${E(a.name)}</label>`).join('') + '</fieldset>';
  }
  fields.push(noteField(false));
  dialog(TYPE[type],state.name,formHTML(action,fields,extra));
  if (type==='tax_template') {
    const f = document.getElementById(action).elements;
    const change = ()=>{
      f.percent.max = f.appliesTo.value==='pay'?99.99:100;
      if (f.journalThreshold)
        f.journalThreshold.disabled = f.journalThreshold.closest('.field').hidden = f.appliesTo.value!=='pay';
    };
    f.appliesTo.addEventListener('change',change);
    change();
  }
  if (type === 'payment_term') bindInstallments(document.getElementById(action),tr);
}

export function payload(form,raw) {
  const type = form.id.slice('acc-setup-'.length);
  if (type === 'payment_term') return ['event', { event:paymentTermPayload(raw) }];
  const event = { ...raw,type };
  if (type==='payment_mode' && raw.modeType==='cheque') {
    event.modeType='bank';
    event.isCheque=true;
  }
  if (type === 'statement_template') {
    event.accounts=[];
    const categories=[];
    for (const el of form.querySelectorAll('input:checked')) {
      if (el.name?.startsWith('category')) categories.push(el.value);
      else event.accounts.push(el.value);
      delete event[el.name];
    }
    if (categories.length) event.categories=categories;
  }
  return ['event',{event}];
}

export { menu };
