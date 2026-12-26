import { setupMenu as menu } from '../extension-menus.js';
import { suggestTax, taxDefinitions } from './professional-tax.js';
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

export function setupFields(type,{ state, sf, tr }) {
  const fields = [];
  function pick(name, definition, condition=true) {
    if (!condition) return;
    const options = state.setup?.filter(r => r.type === definition && (!r.appliesTo || r.appliesTo === type))
      .map(r => [r.ref,r.name + ' · ' + r.ref]);
    if (options?.length) fields.push(sf(name, types(tr)[definition],options,'',false));
  }
  pick('center','cost_center',['sale','purchase','expense','journal','asset','asset_add','flock','dispose','pay','receive'].includes(type));
  pick('book','finance_book',type === 'journal');
  pick('paymentMode','payment_mode',['pay','receive'].includes(type));
  pick('taxTemplate','tax_template',['purchase','sale','pay'].includes(type));
  pick('termRef','payment_term',['sale','purchase'].includes(type));
  pick('noticeType','dunning_type',type === 'dunning');
  return fields;
}

export function templateInput(el,state) {
  const elements = el.form.elements;
  const tax = elements.taxRate ?? elements.withholdingRate;
  if (el.name === 'taxTemplate') {
    const preset = state.setup.find(row => row.ref === el.value);
    if (preset) tax.value = preset.percent;
    else tax.value = state.accountingSettings?.[el.form.dataset.type+'Tax'] ?? '';
  }
  if (el === tax && elements.taxTemplate) elements.taxTemplate.value = '';
  if (['item','party','date','product','taxTemplate','taxRate'].includes(el.name))
    suggestTax(el.form, state, elements, el.name);
  if (el.name === 'dueDate' && elements.termRef) elements.termRef.value = '';
  if ((el.name === 'date' || el.name === 'termRef') && elements.termRef && elements.date.value) {
    const term = state.setup.find(row => row.ref === elements.termRef.value);
    if (term) {
      const day = Date.parse(elements.date.value+'T00:00:00Z') + term.days*86400000;
      elements.dueDate.value = new Date(day).toISOString().slice(0,10);
      elements.dueDate.dataset.edited = 'yes';
    } else if (el.name === 'termRef') {
      delete elements.dueDate.dataset.edited;
      elements.dueDate.value = '';
    }
  }
}

function statement(ctx, rows, exporting) {
  const { state, tr, E, panel, table, csv, params, M, btn, view, link } = ctx;
  const template = rows.find(r => r.ref === params.get('template')) ?? rows[0];
  const heads = [tr('الحساب'),tr('مدين'),tr('دائن'),tr('صافي الرصيد')];
  const lines = template?.accounts.map(account => {
    const b = state.balances[account];
    return [account,Math.max(b,0),Math.max(-b,0),b];
  }) ?? [];
  const totals = [1,2,3].map(i => lines.reduce((sum,r) => sum+r[i],0));
  const label = account => account + ' · ' + state.accounts[account][0];
  if (exporting) return csv(view,heads,[...lines.map(([id,...v]) => [label(id),...v.map(n => n/100)]),
    [tr('الإجمالي'),...totals.map(n => n/100)]]);
  const picker = rows.length ? `<select class="select-top" data-acc-filter="template" aria-label="${E(tr('قالب قائمة مالية'))}">
    ${rows.map(r => `<option value="${E(r.ref)}" ${template === r ? 'selected' : ''}>${E(r.name)} · ${E(r.ref)}</option>`).join('')}</select>` : '';
  return panel(template?.name ?? tr('القوائم المالية المخصصة'),tr('رصيد الحسابات المختارة حتى نهاية الفترة. الرصيد الدائن سالب.'),
    table(heads,lines.map(([id,...v]) => [link('general-ledger',label(id),{account:id}),...v.map(M)]),
      {total:[tr('الإجمالي'),...totals.map(M)], hint:tr('أنشئ قالبًا لاختيار الحسابات.')}),
    picker + btn(tr('قالب قائمة مالية'),'acc-setup-statement_template','','primary','plus'));
}

export function render(ctx, exporting) {
  const { tr, TYPE, state, view, btn, panel, table, link, E, csv, M } = ctx;
  const type = definitions[view];
  const section = type === 'tax_template' ? ctx.params?.get('section') : null;
  if (section === 'item-tax-template' || section === 'tax-rule')
    return taxDefinitions(ctx, section === 'item-tax-template' ? 'item-tax' : 'tax-rule', exporting);
  const rows = state.setup.filter(row => row.type === type);
  if (type === 'statement_template') return statement(ctx,rows,exporting);
  const tag = type === 'cost_center' ? 'center' : type === 'finance_book' ? 'book' : '';
  const journal = type === 'journal_template';
  const title = menu(tr)[2][view];
  const heads = [tr('المرجع'),tr('تاريخ الحركة'),tr('الاسم'),tr('التفاصيل')];
  if (tag) heads.push(tr('الإيرادات'),tr('المصروفات'),tr('صافي النتيجة'));
  const data = rows.map(r => {
    let detail = r.note;
    if (journal) detail = r.lines.map(l => l.account + ' · ' + state.accounts[l.account][0] +
      ' ' + (Number(l.debit) ? tr('مدين') + ' ' + l.debit : tr('دائن') + ' ' + l.credit)).join(' / ');
    if (type === 'payment_term') detail = tr('مهلة السداد بالأيام') + ' · ' + r.days;
    if (type === 'tax_template') detail = TYPE[r.appliesTo] + ' · ' + r.percent + '%';
    const values = [r.ref,r.date,r.name,detail || '—'];
    if (tag) {
      let income = 0, expense = 0;
      for (const j of ctx.periodRows(state.journal)) if (j[tag] === r.ref) for (const l of j.lines) {
        const group = state.accounts[l.account][1];
        if (group === 'income') income += l.credit-l.debit;
        if (group === 'expense') expense += l.debit-l.credit;
      }
      values.push(income,expense,income-expense);
    }
    return values;
  });
  if (exporting) return csv(view,heads,data.map(row => row.map(v => typeof v === 'number' ? v/100 : v)));
  const links = type === 'tax_template' ?
    link(view, tr('قالب ضريبة الصنف'), {desk:'professional', section:'item-tax-template'}, 'btn small') +
    link(view, tr('القاعدة الضريبية'), {desk:'professional', section:'tax-rule'}, 'btn small') : '';
  const add = btn(TYPE[type],journal ? 'acc-journal' : 'acc-setup-'+type,journal ? 'template' : '','primary','plus');
  return panel(title,tag ? tr('تقتصر نتيجة الشهر على القيود المرتبطة بالتعريف. افتح الاسم لعرض حركته.') : '',
    table([...heads,''],data.map(row => [btn(row[0],'detail',row[0],'small ghost'),E(row[1]),
      tag ? link('general-ledger',row[2],{[tag]:row[0]}) : E(row[2]),E(row[3]),...row.slice(4).map(M),
      journal ? btn(tr('إنشاء قيد'),'acc-journal','use:'+row[0],'small') : ''])),links + add);
}

export function open(ctx, action, appliesTo = '') {
  const { state, tr, TYPE, sf, tf, df, nf, noteField, dialog, formHTML, defaultDate, newRef, E } = ctx;
  const type = action.slice('acc-setup-'.length);
  const fields = [df('date',tr('تاريخ الحركة'),defaultDate(type)),tf('ref',tr('المرجع'),newRef(type)),tf('name',tr('الاسم'))];
  let extra = '';
  if (type === 'payment_term') fields.push({ ...nf('days',tr('مهلة السداد بالأيام'),'30','1'), max:3650 });
  if (type === 'tax_template') fields.push(sf('appliesTo',tr('العملية'),['sale','purchase','pay'].map(t => [t,TYPE[t]]),appliesTo),
    { ...nf('percent',tr('النسبة المئوية')), max:100 });
  if (type === 'statement_template') {
    extra = '<fieldset class="acc-choices"><legend>'+E(tr('الحسابات'))+'</legend>' +
      state.trial.map((a,i) => `<label class="checkbox-row"><input type="checkbox" name="include${i}" value="${E(a.account)}">
        ${E(a.account)} · ${E(a.name)}</label>`).join('') + '</fieldset>';
  }
  fields.push(noteField(false));
  dialog(TYPE[type],state.name,formHTML(action,fields,extra));
}

export function payload(form,raw) {
  const type = form.id.slice('acc-setup-'.length);
  const event = { ...raw,type };
  if (type === 'statement_template') event.accounts = [...form.querySelectorAll('input:checked')].map(el => el.value);
  return ['event',{event}];
}

export { menu };
