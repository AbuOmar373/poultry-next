import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {materialAccounts,periodicExpense,periodicEntries,stockAtDate} from '../../../../public/periodic-inventory.js';
import {decimal} from '../payments/allocation.js';

export function periodicPanel({state,tr,E,field,sf,offsets},source) {
  const accounts = materialAccounts.map(code=>[code,code+' · '+state.accounts?.[code]?.[0]]);
  const fields = [
    sf('stockAccount',tr('حساب المخزون'),[['all',tr('جميع حسابات المواد')],...accounts],source.stockAccount || 'all'),
    sf('differenceAccount',tr('حساب فرق المخزون'),[...offsets.ar,...offsets.ap],source.differenceAccount || periodicExpense),
  ];
  return '<fieldset class="je-periodic" disabled hidden><legend>'+E(tr('الجرد الدوري للمواد'))+'</legend>'+
    '<div class="form-grid">'+fields.map(field).join('')+'</div><div data-je-stock></div>'+
    '<p role="status" class="caption"></p><div class="je-footer">'+
    '<button type="button" class="btn small" data-je-periodic>'+E(tr('جلب أرصدة المخزون'))+'</button>'+
    '<button type="button" class="btn small ghost" data-je-reset-stock>'+E(tr('إزالة بنود التسوية'))+'</button></div></fieldset>';
}

export function attachPeriodic(ctx,form,generated,replaceLines) {
  const {state,tr,E,M,table} = ctx;
  const f = form.elements, panel = form.querySelector('.je-periodic');
  const generate = panel.querySelector('[data-je-periodic]');
  const reset = panel.querySelector('[data-je-reset-stock]');
  const info = panel.querySelector('[role=status]');
  const digits = currencyPrecision(state);
  const from = state.accountingSettings.periodicFrom;
  let expected = [];
  function lock(value) {
    form.dataset.periodic = value?'yes':'';
    if (value) f.voucherType.value = 'periodic';
    if (!form.dataset.writeOffSide) {
      for (const option of f.voucherType.options) option.disabled = value && option.value!=='periodic';
    }
  }
  lock(generated);
  generate.addEventListener('click',()=>{
    if (generate.disabled || !expected.length) return;
    if (f.journalTemplate) f.journalTemplate.value = '';
    lock(true);
    replaceLines(expected.map(([account,dr,cr])=>({account,[dr?'debit':'credit']:decimal(dr || cr,digits)})));
    form.querySelector('.je-preview').open = true;
  });
  reset.addEventListener('click',()=>{
    lock(false);
    replaceLines([{},{}]);
  });
  return function update(changed,indices) {
    if (changed && !['stockAccount','differenceAccount','date','voucherType'].includes(changed)) return;
    const active = f.voucherType.value==='periodic';
    panel.hidden = panel.disabled = !active;
    const applied = !!form.dataset.periodic;
    form.classList.toggle('je-periodic-active',active);
    if (f.journalTemplate) f.journalTemplate.disabled = active || !!form.dataset.writeOffSide;
    const draftButton = form.querySelector('[data-je-draft]');
    draftButton.disabled = active && !applied;
    f.stockAccount.setCustomValidity('');
    if (!active) return;
    const date = f.date.value;
    const rows = stockAtDate(state,date,f.stockAccount.value);
    expected = periodicEntries(rows,f.differenceAccount.value);
    const heads = [tr('حساب المخزون'),tr('قيمة المخزون'),tr('الرصيد الدفتري'),tr('الفرق')+' · '+baseCurrency(state)];
    panel.querySelector('[data-je-stock]').innerHTML = table(heads,rows.map(row=>[
      E(row.account+' · '+state.accounts[row.account][0]),M(row.value),M(row.ledger),M(row.difference)]),{compact:true});
    const error = !from || date<from ? tr('الجرد المستمر ساري في هذا التاريخ. لا يُسمح بقيد مخزون دوري.') :
      date.slice(0,7)>ctx.month ? tr('اختر شهر الترحيل من شريط الفترة أولًا.') :
      !f.differenceAccount.value ? tr('اختر حساب فروق صالحًا للمخزون الدوري.') :
      !expected.length ? tr('تتطابق أرصدة المواد مع الدفتر. لا يوجد فرق للترحيل.') : '';
    const same = !error && applied && indices.length===expected.length && indices.every((i,n)=>{
      const [account,debit,credit] = expected[n];
      return f['account'+i].value===account && minorUnits(f['debit'+i].value || '0',digits)===debit &&
        minorUnits(f['credit'+i].value || '0',digits)===credit;
    });
    generate.disabled = !!error || same;
    reset.hidden = !applied;
    const message = error || (same ? '' : applied ? tr('تغيّر فرق المخزون أو تمت تسويته. أعد احتساب الأرصدة قبل الاعتماد.') :
      tr('اجلب أرصدة المخزون لاستبدال البنود الحالية بفروق الجرد.'));
    f.stockAccount.setCustomValidity(message);
    info.textContent = message;
    info.classList.toggle('bad',!!error || applied && !same);
  };
}
