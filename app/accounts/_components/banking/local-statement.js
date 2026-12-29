import { baseCurrency, currencyPrecision } from '../../../../public/base-currency.js';
import { focusDialogField } from '../../../../public/dialog-focus.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { invoiceCutoff } from '../parties/statements.js';
import { cells, validDay, walletMinor } from './statements.js';
import { validReference } from './statement-import.js';
import { mountStatementPreview } from './statement-preview.js';

export function localAccounts({state,tr}) {
  const currency = baseCurrency(state), precision = currencyPrecision(state);
  const label = tr('كشف البنك المحلي');
  const cash = state.chartOfAccounts.filter(a=>a.cash && !a.isGroup).map(a=>({
    manual:true,key:a.code,cashAccount:a.code,currency,precision,
    label:[label,currency,a.code,a.name || state.accounts?.[a.code]?.[0]].filter(Boolean).join(' · '),
  }));
  const accounts = cash.concat((state.fx?.accounts ?? []).map(a=>({
    manual:true,key:'fx:'+a.ref,fxAccount:a.ref,currency:a.currency,precision:a.precision,start:a.date,
    label:[label,a.currency,a.ref,a.fxName].join(' · '),
  })));
  const profiles=new Map((state.bankDirectory?.accounts || []).filter(a=>a.isCompanyAccount)
    .map(a=>[a.fxAccount?'fx:'+a.fxAccount:a.cashAccount,a]));
  for (const c of accounts) {
    const profile=profiles.get(c.key);
    if (!profile) continue;
    c.label+=' · '+profile.accountName+' - '+profile.bank;
    c.disabled=profile.disabled;
  }
  return accounts.sort((a,b)=>Number(!!profiles.get(b.key)?.isDefault)-Number(!!profiles.get(a.key)?.isDefault));
}

const headings = ['date','reference','amount'];
const editors = new WeakMap();
const lines = form => [...form.querySelectorAll('[data-statement-row]')];

export function localStatementRows(text,precision,from,to,tr) {
  const invalid = () => Error(tr('راجع تنسيق CSV وترتيب الأعمدة وأدخل من حركة واحدة إلى 100 حركة.'));
  const records = text.replace(/^\uFEFF/,'').split(/\r\n?|\n/).filter(s=>s.trim());
  if (records.length<2 || records.length>101) throw invalid();
  const header = cells(records.shift(),invalid);
  if (header.length!==3 || header.some((h,i)=>h!==headings[i])) throw invalid();
  const seen = new Set();
  return records.map(line=>{
    const values = cells(line,invalid);
    if (values.length!==3) throw invalid();
    const [date,ref,value] = values;
    const reference = ref.trim();
    if (!validReference(reference) || seen.has(reference)) throw Error(tr('راجع مرجع كشف البنك وتأكد من عدم تكراره.'));
    if (!validDay(date) || date<from || date>to) throw Error(tr('تاريخ المطابقة غير متاح'));
    seen.add(reference);
    const amount = walletMinor(value,precision);
    if (!amount) throw Error(tr('راجع المبلغ وإشارته'));
    return {date,reference,direction:amount<0 ? 'payment' : 'receipt',amount:value.replace(/^[+-]/,'').split('.').map(
      (part,i)=>i ? part.slice(0,precision) : part).filter(Boolean).join('.')};
  });
}

export function captureStatement(form) {
  const previous = Object.fromEntries(new FormData(form));
  const rows = lines(form).map(line => {
    const i = line.dataset.statementRow;
    return Object.fromEntries(['reference','date','direction','amount','memo'].map(k=>[k,previous[k+i]]));
  });
  return () => {
    const next = document.getElementById(form.id);
    if (next && next!==form) editors.get(next)?.(previous.account,rows);
  };
}

export function removeLocalRow(ctx,c,row) {
  const {E,tr,dialog,formHTML,F,tf} = ctx;
  const fields = [{...tf('reason',tr('سبب الإلغاء')),maxLength:500,full:true}];
  const body = '<input type="hidden" name="account" value="'+E(c.key)+'">' +
    '<p class="callout">'+E([row.description,row.date,row.amount>0 ? tr('قبض') : tr('دفع'),
      F(Math.abs(row.amount) / 10 ** c.precision,c.precision),c.currency].join(' · '))+'</p>' +
    '<label class="checkbox-row"><input type="checkbox" name="confirm" required>'+E(tr('أؤكد إزالة هذه الحركة من كشف البنك المحلي.'))+'</label>';
  dialog(tr('إزالة الحركة'),c.label,formHTML('acc-feed-remove',fields,body,
    'data-remove-id="'+E(row.id)+'" data-precision="'+c.precision+'" data-currency="'+E(c.currency)+'"'));
}

export function openLocalStatement(ctx,key) {
  const {state,month,tr,E,F,dialog,formHTML,field,sf,nf,tf,df,csv} = ctx;
  const to = invoiceCutoff(ctx);
  const closed = state.closedThrough || '';
  const firstOpen = closed && new Date(Date.parse(closed)+86400000).toISOString().slice(0,10);
  const from = c => [state.start,firstOpen,c.start].filter(Boolean).sort().at(-1);
  const accounts = localAccounts(ctx).filter(c=>!c.disabled && from(c)<=to && to>closed);
  if (!accounts.length) return;
  const selected = key?accounts.find(c=>c.key===key):accounts[0];
  if (!selected) return;
  const fields = [{...sf('account',tr('الحساب'),accounts.map(c=>[c.key,c.label]),selected.key),full:true}];
  const button = (attr,label)=>'<button type="button" class="btn small" '+attr+'>'+E(label)+'</button>';
  const body = '<p class="caption">'+E(tr('راجع الحركات قبل الحفظ. يمكنك إضافة 100 حركة في المرة الواحدة.'))+'</p>' +
    '<details class="acc-options"><summary>'+E(tr('استيراد كشف البنك'))+' · CSV / TSV / XLSX / PDF</summary>' +
    '<div class="field"><label for="local-bank-password">'+E(tr('كلمة مرور PDF عند الحاجة'))+'</label>' +
    '<input type="password" autocomplete="off" id="local-bank-password" data-import-password></div>' +
    '<div data-saved-password-option hidden><label class="checkbox-row"><input type="checkbox" data-import-saved-password>'+
    E(tr('استخدام كلمة المرور المحفوظة لهذا الحساب إذا طلبها ملف PDF'))+'</label></div>'+
    '<div class="field"><label for="local-bank-file">'+E(tr('اختيار ملف الكشف'))+'</label>' +
    '<input type="file" id="local-bank-file" accept=".csv,.tsv,.txt,.xlsx,.pdf,text/csv,application/pdf">' +
    '<small>'+E(tr('تُقرأ الملفات على جهازك. راجع الأعمدة والتواريخ والمبالغ، خصوصًا في ملفات PDF النصية.'))+'</small>'+
    '<small dir="ltr">CSV / TSV ≤ 256 KB · XLSX ≤ 2 MB · PDF ≤ 8 MB</small></div>' +
    '<p class="caption"><bdi dir="ltr">'+headings.join(',')+'</bdi> · '+E(tr('المرجع من كشف البنك، والمبلغ موجب للقبض وسالب للدفع. راجع الحركات قبل الحفظ.'))+'</p>' +
    button('data-local-template',tr('تنزيل قالب CSV')) + '<div data-statement-preview hidden></div></details>' +
    '<div data-statement-rows></div>' + button('data-statement-add',tr('إضافة سطر')) +
    '<div class="acc-line-totals" data-statement-summary role="status"></div>';
  const id = 'acc-feed-statement';
  dialog(tr('إضافة حركات كشف البنك'),month,formHTML(id,fields,body));
  const form = document.getElementById(id);
  const container = form.querySelector('[data-statement-rows]');
  const add = form.querySelector('[data-statement-add]');
  const submit = form.querySelector('[type=submit]');
  const file = form.querySelector('[type=file]');
  const preview = form.querySelector('[data-statement-preview]');
  const error = form.querySelector('.form-error');
  const account = form.elements.account;
  const current = () => accounts.find(c=>c.key===account.value);
  let counter = 0;
  function update() {
    const c = current();
    const all = lines(form);
    add.disabled = !c || all.length>=100;
    submit.disabled = !c || !preview.hidden || file.disabled || form.dataset.stale==='yes';
    if (!c) return;
    form.dataset.currency = c.currency;
    form.dataset.precision = c.precision;
    const scale = 10 ** c.precision;
    const seen = new Set();
    let receipt = 0, payment = 0;
    for (const [order,line] of all.entries()) {
      const i = line.dataset.statementRow;
      const f = form.elements;
      line.querySelector('legend').textContent = tr('الحركة البنكية')+' '+(order+1);
      line.querySelector('[data-statement-remove]').disabled = all.length===1;
      f['date'+i].min = from(c);
      const amount = f['amount'+i];
      amount.min = amount.step = String(1/scale);
      amount.labels[0].textContent = tr('المبلغ')+' · '+c.currency+' *';
      const ref = f['reference'+i];
      const value = ref.value.trim();
      const invalid = value && (!validReference(value) || seen.has(value));
      ref.setCustomValidity(invalid ? tr('راجع مرجع كشف البنك وتأكد من عدم تكراره.') : '');
      if (value) seen.add(value);
      const n = minorUnits(amount.value,c.precision);
      if (f['direction'+i].value==='receipt') receipt += n || 0;
      else payment += n || 0;
    }
    const total = n=>F(n/scale,c.precision)+' '+c.currency;
    form.querySelector('[data-statement-summary]').textContent =
      [tr('الحركات')+' '+all.length,tr('قبض')+' '+total(receipt),tr('دفع')+' '+total(payment)].join(' · ');
  }
  function append(data={}) {
    const i = counter++;
    const html = '<fieldset class="acc-invoice-row" data-statement-row="'+i+'"><legend></legend>' +
      '<div class="form-grid">'+ field({...tf('reference'+i,tr('مرجع كشف البنك'),data.reference),maxLength:80}) +
      field({...df('date'+i,tr('التاريخ'),data.date ?? to),max:to}) +
      field(sf('direction'+i,tr('العملية'),[['receipt',tr('قبض')],['payment',tr('دفع')]],data.direction ?? 'receipt')) +
      field(nf('amount'+i,tr('المبلغ'),data.amount)) +
      field({...tf('memo'+i,tr('البيان'),data.memo || '',false),full:true,maxLength:250}) + '</div><div class="acc-row-foot">' +
      button('data-statement-remove',tr('إزالة'))+'</div></fieldset>';
    container.insertAdjacentHTML('beforeend',html);
    const line = container.lastElementChild;
    line.querySelector('[data-statement-remove]').onclick = () => {line.remove(); update();};
    return form.elements['reference'+i];
  }
  form.oninput = update;
  add.onclick = () => {
    if (lines(form).length>=100) return;
    const focus = append();
    update();
    focusDialogField(focus);
  };
  form.querySelector('[data-local-template]').onclick = () =>
    csv('bank-statement-local',headings,[[to,'BANK-001',100],[to,'BANK-002',-25]]);
  const closePreview=mountStatementPreview(ctx,form,{
    current,from,to,update,
    existing(c) {
      const references=new Map();
      for (const row of state.bankFeed?.rows ?? []) if (row.manual &&
          (c.fxAccount?row.fxAccount===c.fxAccount:!row.fxAccount && row.cashAccount===c.cashAccount))
        references.set(row.description,row);
      for (const line of lines(form)) {
        const i=line.dataset.statementRow;
        const ref=form.elements['reference'+i].value.trim();
        if (ref) references.set(ref,{});
      }
      return references;
    },
    accept(imported) {
      const existing=lines(form);
      const empty=existing.length===1 && !existing[0].querySelector('[name^=reference]').value &&
        !existing[0].querySelector('[name^=memo]').value && !existing[0].querySelector('[name^=amount]').value;
      if (!empty && existing.length+imported.length>100) {
        error.textContent=tr('راجع الحركات قبل الحفظ. يمكنك إضافة 100 حركة في المرة الواحدة.');
        return false;
      }
      if (empty) { container.replaceChildren(); counter=0; }
      for (const row of imported) append(row);
      error.textContent='';
      return true;
    },
  });
  account.onchange=closePreview;
  editors.set(form,(key,previous)=>{
    account.value = key;
    closePreview();
    container.replaceChildren();
    for (const row of previous) append(row);
    update();
  });
  append();
  update();
}
