import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {focusDialogField} from '../../../../public/dialog-focus.js';
import {collectDimensions,collectRowDimensions} from '../../../../public/accounting-dimensions.js';
import {journalIndices} from '../../_api/ledger.js';
import {draftSubmit} from '../invoices/sales-editor.js';
import {updateRowDimensions} from '../ledger/custom-dimensions.js';
import {journalForm,journalRow,editorContext,populateLine} from './form.js';
import {balancingLine,journalTotals} from './amounts.js';
import {journalPreview} from './details.js';
import {attachWriteOff} from './write-off.js';
import {attachPeriodic} from './periodic.js';
import {attachDisposal} from './disposal.js';
import {withholdingOptions,updateWithholding,withholdingTotals} from './withholding.js';

const headerFields = ['book','center','project','journalTemplate','paymentMode','referenceNo','referenceDate','party','billNo','billDate','dueDate'];
const lineFields = ['account','debit','credit','remark','party','reference','rateRef','invoiceAmount'];
function readLine(raw,i) {
  const line = collectRowDimensions(raw,i);
  for (const key of lineFields) if (raw[key+i]) line[key] = raw[key+i];
  return line;
}

export function journalPayload(form,raw) {
  const {originalRef,version,savingDraft,amendedFrom} = form.dataset;
  const {ref,date,note,voucherType} = raw;
  const lines = journalIndices(form).map(i=>readLine(raw,i));
  const event = {ref,date,note,type:'journal',voucherType,lines,...collectDimensions(raw)};
  if (voucherType==='intercompany' && raw.otherCompany) {
    event.target=raw.otherCompany;
    event.grantVersion=form.companyVersions.get(event.target);
  }
  if (form.dataset.writeOffSide) event.writeOffSide = form.dataset.writeOffSide;
  if (voucherType==='asset_disposal') {
    event.asset = raw.asset;
    event.lossAccount = raw.lossAccount;
    event.assetVersion = form.disposal?.versionRef;
  }
  if (voucherType==='periodic') {
    event.stockAccount = raw.stockAccount;
    event.differenceAccount = raw.differenceAccount;
  }
  const withholding = withholdingOptions(raw,journalIndices(form));
  if (withholding) event.withholding = withholding;
  if (amendedFrom) event.amendedFrom = amendedFrom;
  for (const name of headerFields) if (raw[name]) event[name] = raw[name];
  const action = savingDraft==='yes'?'save':'submit';
  return ['accounting/journal-entry',{action,originalRef,version:Number(version || 0),event}];
}

// Keep the DOM row numbers stable across language and live state refreshes.
// IDs can be sparse after rows are removed, and order matters to bank matching.
function restoreLines(previous,source) {
  if (!previous) {
    const lines = source.lines?.length ? source.lines.slice() : [];
    while (lines.length<2) lines.push({});
    return lines.map((line,index)=>({index,line}));
  }
  const raw = Object.fromEntries(new FormData(previous));
  return journalIndices(previous).map(index=>({index,line:readLine(raw,index)}));
}

export function journalEditor(context,action,row,value='') {
  const ctx = editorContext(context);
  const {state,E,tr,F,M,dialog} = ctx;
  const previous = document.querySelector('dialog[open] #acc-journal[data-journal-entry]');
  const setup = new Map((state.setup ?? []).map(def=>[def.ref,def]));
  const template = value.startsWith('use:') && setup.get(value.slice(4));
  const source = row?.event ?? (template ? {journalTemplate:template.ref,note:template.note || template.name,lines:template.lines} : {});
  const draft = action==='draft';
  const amendedFrom = action==='amend'?source.ref:draft && source.amendedFrom;
  const lines = restoreLines(previous,source);
  const writeOffSide = previous?.dataset.writeOffSide ?? source.writeOffSide ?? '';
  const periodic = previous ? !!previous.dataset.periodic : source.voucherType==='periodic';
  const disposal = previous ? previous.disposal : source.voucherType==='asset_disposal' &&
    {asset:source.asset,date:source.date,lossAccount:source.lossAccount,versionRef:source.assetVersion};
  const title = draft ? tr('تعديل المسودة') : action==='amend' ? tr('تعديل بعد الإلغاء') :
    action==='copy'?tr('نسخة من'):tr('قيد يومية جديد');
  const base = baseCurrency(state), precision = currencyPrecision(state);
  dialog(title+(source.ref?' · '+source.ref:''),
    [state.professional?.find(r=>r.kind==='company')?.name || state.name,base,
      state.mode==='demo'?tr('وضع التدريب'):tr('بيانات المزرعة الفعلية')].join(' · '),
    journalForm(ctx,{...source,writeOffSide,periodic,disposal},lines,action));
  const form = document.getElementById('acc-journal');
  if (draft) {
    form.dataset.originalRef = source.ref;
    form.dataset.version = source.version;
  }
  if (amendedFrom) form.dataset.amendedFrom = amendedFrom;
  const f = form.elements;
  form.companyVersions=new Map(state.journalAutomation?.targets?.map(t=>[t.id,t.version]));
  const container = form.querySelector('.acc-lines');
  const hint = form.querySelector('[data-je-hint]');
  const balance = form.querySelector('[data-je-balance]');
  const preview = form.querySelector('.je-preview');
  const policy = state.professional?.find(p=>p.kind==='policy');
  const accounts = new Map(state.chartOfAccounts.map(a=>[a.code,a]));
  const rates = new Map((state.fx?.rates ?? []).map(r=>[r.ref,r]));
  const currencies = new Set(state.fx?.accounts?.map(account=>account.currency));
  const references = new Map((state.events ?? []).filter(e=>!e.voided).map(e=>[e.ref,e]));
  const closingHint = tr('اختر بنود إيرادات أو مصروفات مع حساب حقوق ملكية بعملة الشركة، دون أطراف أو مراجع أو استقطاع.');
  let totals, withholding;
  function renderPreview() {
    if (!preview.open) return;
    const [,request] = journalPayload(form,Object.fromEntries(new FormData(form)));
    if (withholding) request.event.postedWithholding = withholding;
    preview.querySelector('div').innerHTML = totals.rows.some(row=>row.invalid) ?
      E(tr('راجع مبلغ بند القيد وسعر صرفه.')) : journalPreview(ctx,request.event,withholdingTotals(totals,withholding),rates,setup);
  }
  preview.addEventListener('toggle',renderPreview);
  for (const {index,line} of lines) populateLine(form,index,line);
  if (previous) for (const details of previous.querySelectorAll('details[open]')) {
    const field = details.querySelector('[name]');
    const target = field && f.namedItem(field.name)?.closest('details');
    if (target) target.open = true;
  }
  form.querySelector('[type=submit]').insertAdjacentHTML('afterend',
    '<button type="button" class="btn" data-je-draft>'+E(tr('حفظ كمسودة'))+'</button>');

  const lineControl = (key,i)=>f.namedItem(key+i);
  const rowInput = i=>({account:lineControl('account',i).value,credit:lineControl('credit',i).value,
    debit:lineControl('debit',i).value,rateRef:lineControl('rateRef',i)?.value});
  const label = (field,caption)=>{
    const text = caption+(field.required?' *':'');
    const el = field.closest('.field').querySelector('label');
    if (el.textContent!==text) el.textContent = text;
  };
  function updateHeader(changed) {
    const type = f.voucherType.value;
    const company = f.otherCompany;
    company.closest('.je-company').hidden = company.disabled = type!=='intercompany';
    company.setCustomValidity(company.value && !form.companyVersions.has(company.value) ? tr('لا يوجد تفويض ساري.') : '');
    const mode = setup.get(f.paymentMode?.value);
    const isBank = type==='bank' || mode?.modeType==='bank';
    const cheque = isBank || !!(f.referenceNo.value.trim() || f.referenceDate.value);
    if (cheque) form.querySelector('.je-bank').open = true;
    f.referenceNo.required = f.referenceDate.required = cheque;
    label(f.referenceNo,tr('رقم الشيك أو المرجع'));
    label(f.referenceDate,tr('تاريخ المرجع'));
    const bill = !!(f.billNo.value.trim() || f.billDate.value);
    f.billDate.required = f.billNo.required = bill;
    label(f.billNo,tr('رقم الفاتورة'));
    label(f.billDate,tr('تاريخ الفاتورة'));
    f.dueDate.min = f.billDate.value || f.date.value;
    if (changed==='voucherType') {
      if (type==='opening') {
        f.date.dataset.prior = f.date.value;
        f.date.value = state.start;
      } else if (f.date.readOnly) f.date.value = f.date.dataset.prior || ctx.defaultDate('journal');
    }
    f.date.readOnly = type==='opening';
    if (['voucherType','paymentMode'].includes(changed) && ['bank','cash','contra'].includes(type)) {
      const rows = journalIndices(form);
      if (rows.every(i=>!lineControl('account',i).value))
        lineControl('account',rows[0]).value = mode?.defaultAccount || state.accountingSettings.cashAccount;
    }
  }
  function eligible(rate) {
    if (!rate || !currencies.has(rate.currency) || rate.date>f.date.value) return false;
    return !policy?.enforceFreshRates ||
      Date.parse(f.date.value)-Date.parse(rate.sourceDate || rate.date)<=policy.staleDays*86400000;
  }
  function invalidAccount(account) {
    const type = f.voucherType.value;
    return type==='contra' && !account?.cash ||
      type==='opening' && !['asset','liability','equity'].includes(account?.group) ||
      type==='period_closing' && !['income','expense','equity'].includes(account?.group);
  }
  function closingFields(indices) {
    const closing = f.voucherType.value==='period_closing';
    // Keep any existing foreign rate visible and invalid until explicitly
    // cleared. Changing type must never reinterpret a foreign amount.
    for (const el of [
      f.journalTemplate,f.paymentMode,f.referenceNo,f.referenceDate,f.party,f.billNo,f.billDate,f.dueDate,
      ...indices.flatMap(i=>['party','reference','rateRef'].map(key=>lineControl(key,i))),
    ]) {
      if (!el) continue;
      if (closing) {
        el.disabled = !el.value;
        el.dataset.closing = 'yes';
        el.setCustomValidity(el.value?closingHint:'');
      } else if (el.dataset.closing) {
        delete el.dataset.closing;
        el.disabled = false;
        el.setCustomValidity('');
      }
    }
    for (const css of ['.je-bank','.je-more']) {
      const section = form.querySelector(css);
      section.hidden = closing && !section.querySelector('input:enabled');
    }
  }
  function refreshOptions(i) {
    const picker = lineControl('rateRef',i);
    if (picker) for (const option of picker.options) {
      if (!option.value) continue;
      const invalid = !eligible(rates.get(option.value));
      // Retain the original quote in a draft until the user replaces it.
      option.hidden = option.disabled = invalid && !option.selected;
    }
    const account = lineControl('account',i);
    for (const opt of account.options ?? []) if (opt.value) {
      opt.hidden = opt.disabled = invalidAccount(accounts.get(opt.value)) && !opt.selected;
    }
  }
  function updateRow(node,i,row,refresh) {
    if (refresh) refreshOptions(i);
    const account = lineControl('account',i);
    const a = accounts.get(account.value);
    const bad = invalidAccount(a);
    if (!form.dataset.writeOffSide) account.setCustomValidity(account.value && bad ? tr('راجع الحساب ونوع القيد.') : '');
    let text = '';
    const amount = state.balances[account.value];
    if (policy?.showBalances!==false && amount!=null)
      text = tr('الرصيد الدفتري')+' · '+ctx.monthName(ctx.month)+' · '+F(Math.abs(amount)/10**precision,precision)+' '+base+
        (amount?' '+(amount>0?tr('مدين'):tr('دائن')):'');
    node.querySelector('[data-je-account]').textContent = text;
    const rate = lineControl('rateRef',i);
    const closing = f.voucherType.value==='period_closing';
    const stale = rate?.value && (closing || !eligible(rates.get(rate.value)));
    rate?.setCustomValidity(stale?(closing?closingHint:tr('اختر سعر صرف ساريًا بتاريخ الترحيل.')):'');
    const reference = lineControl('reference',i);
    const doc = references.get(reference.value.trim());
    reference.setCustomValidity(closing && reference.value ? closingHint : reference.value.trim() && (!doc || doc.date>f.date.value) ?
      tr('اختر مستندًا متاحًا بتاريخ الترحيل.'):'');
    const debit = lineControl('debit',i), credit = lineControl('credit',i);
    debit.step = credit.step = String(10**-row.precision);
    const unit = form.dataset.writeOffSide ? base : rate?.value ? row.currency : '';
    label(debit,tr('مدين')+(unit?' · '+unit:''));
    label(credit,tr('دائن')+(unit?' · '+unit:''));
    const summary = node.querySelector('[data-je-amount]');
    summary.textContent = stale ? rate.validationMessage : row.invalid ? tr('أدخل مبلغًا مدينًا أو دائنًا واحدًا لكل سطر.') :
      rate?.value && !row.blank ? F((row.debit || row.credit)/10**precision,precision)+' '+base : '';
    summary.classList.toggle('bad',!!(stale || row.invalid));
  }
  function redraw(changed='') {
    updateHeader(changed);
    const indices = journalIndices(form);
    if (f.voucherType.value==='period_closing' || changed==='voucherType') closingFields(indices);
    const locked = !!form.dataset.writeOffSide || !!form.dataset.periodic || !!form.disposal;
    updateWriteOff(changed,indices);
    updatePeriodic(changed,indices);
    updateDisposal(changed);
    if (f.voucherType.value==='period_closing' && f.journalTemplate) f.journalTemplate.disabled = !f.journalTemplate.value;
    totals = journalTotals(state,indices.map(rowInput),f.date.value);
    withholding = updateWithholding(ctx,form,indices,totals,setup,changed);
    renderPreview();
    const refresh = !changed || ['date','voucherType','paymentMode'].includes(changed) || changed.startsWith('rateRef');
    if (refresh || ['center','book','project'].includes(changed) || changed.startsWith('dimension-')) updateRowDimensions(form,ctx);
    container.querySelectorAll('[data-line]').forEach((node,n)=>{
      updateRow(node,indices[n],totals.rows[n],refresh);
      node.querySelector('[data-action="acc-remove"]').disabled = locked || indices.length<=2;
      node.querySelector('[data-je-duplicate]').disabled = locked || indices.length>=100;
    });
    form.querySelector('[data-je-count]').textContent = indices.length+' / 100';
    form.querySelector('[data-action="acc-add"]').disabled = locked || indices.length>=100;
    balance.disabled = locked || !balancingLine(totals,precision);
    const net = withholdingTotals(totals,withholding);
    form.querySelector('.acc-line-totals').innerHTML = '<span>'+E(tr('مدين'))+' '+M(net.debit)+'</span>'+
      '<span>'+E(tr('دائن'))+' '+M(net.credit)+'</span><strong class="'+(totals.valid?'good':'bad')+'">'+
      E(tr('الفرق'))+' '+M(totals.difference)+' '+E(base)+'</strong>';
    hint.textContent = f.voucherType.value==='period_closing' ? closingHint :
      totals.difference ? tr('تضع الموازنة الفرق بالعملة الأساسية في آخر بند فارغ أو تضيف بندًا.') :
      tr('يمكن تكرار الحساب النقدي ومطابقة كل بند على حدة. يجب أن يتساوى مجموع المدين والدائن.');
  }
  function add(line={}) {
    const indices = journalIndices(form);
    if (indices.length>=100) return;
    const index = Math.max(...indices)+1;
    container.insertAdjacentHTML('beforeend',journalRow(ctx,index,line));
    populateLine(form,index,line);
    return index;
  }
  function changeRows(action,button) {
    if (action==='acc-add') {
      const index = add();
      if (index!=null) lineControl('account',index).focus();
    } else if (action==='acc-remove' && journalIndices(form).length>2) button.closest('[data-line]').remove();
    redraw();
  }
  function replaceLines(next,keepScopes=false) {
    if (keepScopes) {
      const raw = Object.fromEntries(new FormData(form));
      const prior = new Map(journalIndices(form).map(i=>[raw['account'+i],
        {...collectRowDimensions(raw,i),remark:raw['remark'+i]}]));
      next = next.map(line=>({...prior.get(line.account),...line}));
    }
    const kind = form.disposal?'asset_disposal':form.dataset.periodic?'periodic':form.dataset.writeOffSide;
    container.innerHTML = next.map((line,index)=>journalRow(ctx,index,line,kind)).join('');
    next.forEach((line,index)=>populateLine(form,index,line));
    redraw();
  }
  const updateWriteOff = attachWriteOff(ctx,form,writeOffSide,replaceLines);
  const updatePeriodic = attachPeriodic(ctx,form,periodic,replaceLines);
  const updateDisposal = attachDisposal(ctx,form,disposal,replaceLines);
  form.journalEditor = {changeRows};
  form.addEventListener('input',event=>{
    const el = event.target;
    if (el.tagName==='SELECT') return;
    if (el.name?.startsWith('reference') && el.closest('[data-line]')) {
      const doc = references.get(el.value);
      const i = el.closest('[data-line]').dataset.line;
      const party = lineControl('party',i);
      if (doc?.party && !party.value) party.value = doc.party;
    }
    redraw(el.name);
  });
  form.addEventListener('change',event=>{
    const name = event.target.name;
    if (name==='journalTemplate' && f.journalTemplate.value) {
      const definition = setup.get(f.journalTemplate.value);
      if (definition?.type==='journal_template') {
        f.note.value = definition.note || definition.name;
        return replaceLines(definition.lines);
      }
    }
    redraw(name);
  });
  form.addEventListener('click',event=>{
    if (event.target.closest('[data-je-draft]')) return draftSubmit(form);
    if (event.target.closest('[data-je-balance]')) {
      const fill = balancingLine(totals,precision);
      if (!fill) return;
      const index = journalIndices(form)[fill.index] ?? add();
      if (index==null) return;
      const rate = lineControl('rateRef',index);
      if (rate) rate.value = '';
      lineControl('debit',index).value = lineControl('credit',index).value = '';
      lineControl(fill.side,index).value = fill.amount;
      redraw();
      const account = lineControl('account',index);
      focusDialogField(account.value?lineControl(fill.side,index):account);
    }
    const duplicate = event.target.closest('[data-je-duplicate]');
    if (duplicate) {
      const line = readLine(Object.fromEntries(new FormData(form)),duplicate.dataset.jeDuplicate);
      const index = add(line);
      redraw();
      if (index!=null) lineControl('account',index).focus();
    }
  });
  form.addEventListener('invalid',event=>{
    const details = event.target.closest('details');
    if (details) details.open = true;
  },true);
  form.addEventListener('draft-restored',()=>redraw());
  redraw();
}
