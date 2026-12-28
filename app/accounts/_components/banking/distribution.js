import { currencyPrecision, baseCurrency } from '../../../../public/base-currency.js';
import { suggestBankDistribution } from '../../../../public/bank-fx.js';
import { referencePeriod } from '../../../../public/bank-filters.js';
import { minorUnits } from '../../../../public/invoice-currency.js';

export const bankRemaining = row => row.remainingAmount ?? (row.clearanceRef ? 0 : Math.abs(row.amount));
export const lineLabel = (tr,ref,lineNo) => lineNo ? ref + ' · ' + tr('رقم البند') + ' ' + lineNo : ref;
const voucherKey = m => JSON.stringify(m.lineNo ? [m.ref,m.lineNo] : [m.ref]);
const parts = form => [...form.querySelectorAll('[data-bank-part]')];
const editors = new WeakMap();

function controls(part) {
  const i = part.dataset.bankPart;
  const fields = part.closest('form').elements;
  return {bank:fields['bankRow'+i],voucher:fields['voucher'+i],portion:fields['portion'+i]};
}

// Retain explicit selections when a language change replaces the dialog.
// Rebuild choices from the latest account instead of reusing stale balances.
export function capture(form) {
  const suggested = !!form.querySelector('[data-bank-revert]');
  const previous = parts(form).map(part => {
    const {bank,voucher,portion} = controls(part);
    return {id:bank.value,key:voucher.value,value:portion.value,ref:part.dataset.ref};
  });
  return () => {
    const next = document.getElementById(form.id);
    if (next && next !== form) editors.get(next)?.(previous,suggested);
  };
}

function suggestionReason(tr,reason) {
  switch (reason) {
    case 'reference': return tr('تطابق المرجع الوارد في كشف البنك');
    case 'exact': return tr('تطابق المبلغ المتبقي');
    case 'combination': return tr('مجموع أرصدة السندات يطابق متبقي الحركة');
    case 'partial': return tr('توزيع جزئي حسب المبالغ المتبقية');
    case 'ambiguous': return tr('يوجد أكثر من توزيع محتمل. اختر السندات يدويًا.');
    default: return tr('تعذّر اقتراح توزيع. راجع الحركة واختر السندات يدويًا.');
  }
}

// Subtract every other line from both sides before proposing a portion.
// Vouchers and bank rows may each recur, but a pair occurs once per save.
export function allocationLimits(lines) {
  const byBank = new Map(), byVoucher = new Map(), seen = new Set();
  const total = (map,k,n) => map.set(k,(map.get(k) ?? 0) + n);
  for (const l of lines) {
    if (!l.movement || !l.row) continue;
    total(byBank,l.row.id,l.value);
    total(byVoucher,l.key,l.value);
  }
  return lines.map(({row,movement,key,value}) => {
    if (!row || !movement) return null;
    const pair = JSON.stringify([row.id,key]);
    const duplicate = seen.has(pair);
    seen.add(pair);
    const bankLeft = bankRemaining(row) - byBank.get(row.id);
    const voucherLeft = movement.remainingAmount - byVoucher.get(key);
    return {bankLeft,voucherLeft,duplicate,max:Math.min(bankLeft,voucherLeft)+value};
  });
}

export function openDistribution(ctx,c,source,rows,candidates,{target,batch}={}) {
  const {state,tr,E,dialog,formHTML,field,sf,nf,newRef,F} = ctx;
  const digits = c.fxAccount ? c.precision : currencyPrecision(state);
  const scale = 10 ** digits;
  const code = c.fxAccount ? c.currency : baseCurrency(state);
  // Keep the exact final minor unit even for large whole numbers.
  function decimal(n) {
    const text = String(n).padStart(digits+1,'0');
    return digits ? text.slice(0,-digits) + '.' + text.slice(-digits) : text;
  }
  const format = n => F(n / scale,digits) + ' ' + code;
  const money = n => '<bdi dir="ltr" class="num">' + E(format(n)) + '</bdi>';
  const banks = new Map(rows.map(r => [r.id,r]));
  const options = rows.map(r => [r.id,[r.date,format(bankRemaining(r)),r.description,r.id.slice(-8)].filter(Boolean).join(' · ')]);
  const movements = new Map();
  function forRow(id) {
    if (!banks.has(id)) return new Map();
    if (!movements.has(id)) movements.set(id,new Map(candidates(banks.get(id)).map(m=>[voucherKey(m),m])));
    return movements.get(id);
  }
  const button = (attr,label) => '<button type="button" class="btn small" '+attr+'>'+E(label)+'</button>';
  const name = c.fxAccount ? 'fxAccount' : 'cashAccount';
  const body = '<input type="hidden" name="'+name+'" value="'+E(c[name])+'">' +
    '<p class="caption">'+E(tr('اختر سندًا وعدّل مبلغ المطابقة. أضف سطرًا لتوزيع الحركة على عدة سندات أو جمع حركات لنفس السند.'))+'</p>' +
    '<div data-bank-suggestion role="status"></div>' +
    '<div data-bank-parts></div>' + button('data-bank-add',tr('إضافة سطر')) +
    '<div class="acc-line-totals" data-bank-totals role="status"></div>';
  const action = 'acc-feed-allocate';
  dialog(tr('توزيع المطابقة'),c.label + ' · ' + (source.amount > 0 ? tr('قبض') : tr('دفع')),
    formHTML(action,[],body,'data-precision="'+digits+'"' + (source.manual ? ' data-manual="1"' : '')));
  const form = document.getElementById(action);
  const container = form.querySelector('[data-bank-parts]');
  const suggestion = form.querySelector('[data-bank-suggestion]');
  const add = form.querySelector('[data-bank-add]');
  const save = form.querySelector('[type=submit]');
  const refs = new Set((state.events ?? []).map(e=>e.ref));
  let counter = 0;

  function chooseBank(part,key='') {
    const {bank,voucher,portion} = controls(part);
    voucher.options.length = 1;
    for (const [value,m] of forRow(bank.value)) {
      const label = [lineLabel(tr,m.ref,m.lineNo),format(m.remainingAmount),m.date,m.book,m.desc].filter(Boolean).join(' · ');
      voucher.add(new Option(label,value));
    }
    voucher.value = key;
    portion.value = '';
  }

  function snapshot() {
    return parts(form).map(part => {
      const {bank,voucher,portion} = controls(part);
      const row = banks.get(bank.value), key = voucher.value;
      return {part,row,key,movement:forRow(bank.value).get(key),portion,value:minorUnits(portion.value,digits) ?? 0};
    });
  }

  // Only a single blank line can receive a suggestion. Edits remove the
  // undo action, so reverting a suggestion can never discard a later draft.
  function showSuggestion(lines,applied) {
    suggestion.replaceChildren();
    delete suggestion.dataset.reason;
    const row = lines[0]?.row;
    if (!row || (!applied && (lines.length !== 1 || lines[0].key || lines[0].portion.value))) return;
    const {reason,allocations} = suggestBankDistribution(state,row,referencePeriod(ctx.params));
    if (applied && (lines.length !== allocations.length || lines.some((l,i) =>
      l.row !== row || l.key !== voucherKey(allocations[i].movement) || l.value !== allocations[i].allocatedAmount))) return;
    suggestion.dataset.reason = reason;
    const message = E(suggestionReason(tr,reason));
    if (!allocations.length) {
      suggestion.innerHTML = '<p class="callout">'+message+'</p>';
      return;
    }
    const total = allocations.reduce((n,a)=>n+a.allocatedAmount,0);
    const count = new Set(allocations.map(a=>a.movement.ref)).size;
    const control = applied ? button('data-bank-revert',tr('إلغاء الاقتراح')) :
      button('data-bank-suggest',tr('اقتراح التوزيع'));
    suggestion.innerHTML = '<div class="acc-line-totals"><strong>'+message+'</strong>' +
      '<span>'+E(tr('عدد السندات'))+' · '+count+'</span>' +
      '<span>'+E(tr('المبلغ المقترح'))+' · '+money(total)+'</span>'+control+
      '<span class="caption">'+E(tr('يمكنك تعديل الاقتراح. لا تُحفظ المطابقة حتى تضغط «حفظ واعتماد».'))+'</span></div>';
    suggestion.querySelector('button').onclick = () => {
      const draft = applied ? [{id:row.id,key:'',value:''}] :
        allocations.map(a=>({id:row.id,key:voucherKey(a.movement),value:decimal(a.allocatedAmount)}));
      fill(draft,!applied);
      controls(container.firstElementChild).voucher.focus({preventScroll:true});
    };
  }

  function update(suggest,applied=false) {
    const lines = snapshot(), limits = allocationLimits(lines);
    let total = 0, valid = true;
    const left = new Map();
    for (const [index,l] of lines.entries()) {
      const {part,portion,row,value} = l;
      const limit = limits[index];
      const status = part.querySelector('[data-bank-balance]');
      part.querySelector('legend').textContent = tr('رقم البند') + ' ' + (index + 1);
      part.querySelector('[data-bank-remove]').disabled = lines.length === 1;
      portion.disabled = !limit;
      status.textContent = '';
      if (!limit) {
        if (row) status.innerHTML = E(tr('متبقي الحركة')) + ' ' + money(bankRemaining(row));
        valid = false;
        continue;
      }
      const {bankLeft,voucherLeft,duplicate,max} = limit;
      if (suggest === part && !duplicate && max > 0) {
        portion.value = decimal(max);
        return update();
      }
      portion.max = decimal(Math.max(0,max));
      const error = duplicate ? tr('اختر سندًا أو حركة أخرى لهذا السطر.') :
        bankLeft < 0 || voucherLeft < 0 ? tr('يتجاوز التوزيع المتبقي من الحركة أو السند.') :
          !value && portion.value ? tr('راجع المبلغ وإشارته') : '';
      portion.setCustomValidity(error);
      if (error || !value) valid = false;
      if (error) status.textContent = error;
      else status.innerHTML = E(tr('متبقي الحركة')) + ' ' + money(bankLeft) + ' · ' +
        E(tr('متبقي السند')) + ' ' + money(voucherLeft);
      left.set(row.id,bankLeft);
      total += value;
    }
    const residual = [...left.values()].reduce((a,b)=>a+b,0);
    form.querySelector('[data-bank-totals]').innerHTML = '<strong>'+ E(tr('مبلغ المطابقة')) + ' ' + money(total) +
      '</strong>' + (valid ? '<span>' + E(tr('متبقي الحركات المحددة')) + ' ' + money(residual) + '</span>' : '');
    save.disabled = !valid || form.dataset.stale === 'yes';
    add.disabled = lines.length >= 100;
    showSuggestion(lines,applied);
  }

  function append(previous) {
    const i = counter++;
    const base = previous?.ref || newRef('BANK');
    let ref = base;
    for (let n=1; !previous?.ref && refs.has(ref); n++) ref = base + '-' + n;
    refs.add(ref);
    const block = '<fieldset class="acc-invoice-row" data-bank-part="'+i+'" data-ref="'+E(ref)+'"><legend></legend>' +
      '<div class="form-grid">' +
      field({...sf('bankRow'+i,tr('الحركة البنكية'),options,previous?.id ?? source.id),full:true}) +
      field({...sf('voucher'+i,tr('مرجع الحركة'),[]),full:true}) +
      field(nf('portion'+i,tr('مبلغ المطابقة')+' · '+code,'',decimal(1),decimal(1))) +
      '</div><div class="acc-row-foot"><small data-bank-balance></small>' +
      button('data-bank-remove',tr('إزالة')) + '</div></fieldset>';
    container.insertAdjacentHTML('beforeend',block);
    const part = container.lastElementChild;
    chooseBank(part,previous?.key);
    const {bank,voucher,portion} = controls(part);
    if (previous) portion.value = previous.value;
    bank.onchange = () => { chooseBank(part); update(); };
    voucher.onchange = () => { portion.value = ''; update(part); };
    portion.oninput = () => update();
    part.querySelector('[data-bank-remove]').onclick = () => { part.remove(); update(); };
    return bank;
  }
  function fill(previous,applied) {
    container.replaceChildren();
    counter = 0;
    for (const saved of previous) append(saved);
    update(null,applied);
  }
  editors.set(form,fill);
  add.onclick = () => {
    if (parts(form).length >= 100) return;
    const bank = append();
    update();
    bank.focus();
  };
  if (target) fill([{id:source.id,key:voucherKey(target),value:decimal(Math.min(bankRemaining(source),target.remainingAmount))}]);
  else if (batch) fill(rows.map(row=>({id:row.id,key:'',value:''})));
  else { append(); update(); }
}
