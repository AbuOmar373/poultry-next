import { currencyPrecision, currencyStep, moneyScale } from '../../../public/base-currency.js';
import { minorUnits } from '../../../public/invoice-currency.js';
import { landedExpenses, landedOffsets, landedShares } from '../../../public/stock-reports.js';
import { stockControls } from './shared.js';

export function createLandedCost(ui) {
  const {model, i18n:{tr}, permissions:{finance}, format:{E,F,M,Q}, fields, widgets} = ui;
  const {header, panel, table, list, btn, pill, itemName, locName, refText} = widgets;
  const {df,tf,nf,sf,noteField,formHTML,newRef} = fields;
  const {rows,filters,matches,attrs,asOf} = stockControls(ui);
  const vouchers = () => rows('landed-cost');
  const methods = () => ({value:tr('قيمة الاستلام'),qty:tr('الكمية'),manual:tr('توزيع يدوي')});
  const accountLabel = id => id + ' · ' + (model.state.accounts[id]?.[0] ?? '');
  const chargeList = row => row.charges ?? [row];
  const accountsLabel = row => [...new Set(chargeList(row).map(c=>accountLabel(c.account)))].join(' / ');
  const billsLabel = row => chargeList(row).map(c=>c.expenseRef).filter(Boolean).join(' / ');
  const hint = () => tr('تُضاف التكلفة بتاريخ الاستلام ويعاد تقييم الحركات اللاحقة دون تعديل ذمة المورد أو الضريبة.');
  const actionButton = (name,title,id='',kind='small',icon='') => btn(title,'stock-cost-'+name,id,kind,icon);
  const cancellable = row => !row.cancelled && !row.partial && !row.lines.some(line=>line.date <= model.state.closedThrough);
  const cancelButton = row => cancellable(row) ? actionButton('cancel',tr('إلغاء'),row.code,'small danger') : '';
  const ledger = row => ui.stock.link('stock-ledger',row.ref,{item:row.item,from:row.date,to:row.date,ref:row.ref},'stock-text');
  const statuses = () => ({active:tr('معتمدة'),cancelled:tr('ملغاة')});

  function render(view,params=new URLSearchParams(),exporting=false) {
    if (!finance()) return '';
    const {state} = model;
    const data = vouchers().filter(row=>
      (!params.get('status') || params.get('status') === (row.cancelled?'cancelled':'active')) &&
      matches(params,row.code,row.note,billsLabel(row),row.journalRef,accountsLabel(row),
        ...row.lines.flatMap(l=>[l.ref,l.item,itemName(l.item)]))
    ).sort((a,b)=>b.date.localeCompare(a.date));
    const heads = [tr('المرجع'),tr('التاريخ'),tr('طريقة التوزيع'),tr('حساب مقابل'),tr('فاتورة المصروف'),
      tr('عدد البنود'),tr('المبلغ'),tr('الحالة')];
    const method = methods(), status = statuses();
    const label = row => row.partial ? tr('أثر الفترة') : row.cancelled ? status.cancelled : status.active;
    if (exporting) return widgets.csv(view,heads,data.map(row=>[row.code,row.date,method[row.method],
      accountsLabel(row),billsLabel(row),row.lines.length,row.amount/moneyScale(state),label(row)]));
    const actions = actionButton('new',tr('سند جديد'),'','primary','plus') +
      ui.stock.link('landed-cost',tr('تكلفة الوصول')) +
      (data.length ? actionButton('export',tr('تصدير CSV'),'','','download') : '');
    const total = data.reduce((sum,row)=>row.cancelled ? sum : sum+row.amount,0);
    return header(tr('سند تكلفة الوصول'),state.name+' · '+state.baseCurrency,actions) +
      filters(params,status) + panel(tr('سندات تكلفة الوصول')+' · '+F(data.length),hint(),
        table([...heads,tr('الإجراءات')],data.map(row=>[
          actionButton('detail',row.code,row.code,'small ghost'),E(row.date),E(method[row.method]),
          E(accountsLabel(row)),refText(billsLabel(row) || '—'),F(row.lines.length),M(row.amount),
          pill(label(row),row.cancelled?'neutral':'closed'),cancelButton(row) || '—',
        ]),{empty:tr('لا توجد نتائج'),hint:tr('اختر بنود الاستلام لتوزيع التكلفة عليها.'),
          total:[E(tr('الإجمالي')),'','','','','',M(total),'','']}));
  }

  function detail(row) {
    const facts = [[tr('الشركة'),E(model.state.name)], [tr('المرجع'),refText(row.code)], [tr('التاريخ'),E(row.date)],
      [tr('طريقة التوزيع'),E(methods()[row.method])], [tr('حساب مقابل'),E(accountsLabel(row))],
      [tr('المبلغ'),M(row.amount)+' '+E(model.state.baseCurrency)]];
    if (row.expenseRef) facts.push([tr('فاتورة المصروف'),refText(row.expenseRef)]);
    if (row.note) facts.push([tr('ملاحظة'),E(row.note)]);
    if (row.cancelled) facts.push([tr('سبب الإلغاء'),E(row.reason)]);
    if (row.partial) facts.push([tr('الحالة'),E(tr('أثر الفترة'))]);
    const charges = row.charges ? panel(tr('التكاليف الإضافية'),model.state.baseCurrency,
      table([tr('حساب مقابل'),tr('فاتورة المصروف'),tr('المبلغ')],row.charges.map(c=>
        [E(accountLabel(c.account)),refText(c.expenseRef || '—'),M(c.amount)]))) : '';
    const lines = table([tr('الاستلام'),tr('التاريخ'),tr('الصنف'),tr('المستودع'),tr('الكمية'),
      tr('قيمة الاستلام'),tr('التكلفة الموزعة')],row.lines.map(l=>[
        ledger(l)+(l.lineNo?' · '+F(l.lineNo):''),E(l.date),E(itemName(l.item)),E(locName(l.location)),Q(l.qty),M(l.value),M(l.amount),
      ]));
    const journal = row.cancelled ? '' : panel(tr('القيد المحاسبي'),row.journalRef,
      table([tr('التاريخ'),tr('الحساب'),tr('مدين'),tr('دائن')],model.state.journal
        .filter(entry=>entry.ref===row.journalRef)
        .flatMap(entry=>entry.lines.map(l=>[E(entry.date),E(accountLabel(l.account)),M(l.debit),M(l.credit)]))));
    fields.dialog(tr('سند تكلفة الوصول'),row.code,
      `<article class="stock-paper"><h2>${E(tr('سند تكلفة الوصول'))}</h2>${list(facts)}${charges}${lines}${journal}</article>`+
      btn(tr('طباعة'),'stock-print','','','audit')+cancelButton(row));
  }

  function chargeFields(suffix,expenses) {
    const {state} = model;
    const accounts = landedOffsets(state.chartOfAccounts).map(a=>[a.code,accountLabel(a.code)]);
    const eligible = [...expenses.values()].filter(e=>e.remaining>0 && accounts.some(([code])=>code===e.account));
    const decimals = currencyPrecision(state), step = currencyStep(state);
    const options = eligible.map(e=>[e.ref,[e.ref,e.party,e.category,F(e.remaining/moneyScale(state),decimals)].join(' · ')]);
    return [
      {...sf('expenseRef'+suffix,tr('فاتورة المصروف'),options,'',false),emptyLabel:tr('اختيار حساب مقابل'),full:true},
      sf('account'+suffix,tr('حساب مقابل'),accounts),nf('amount'+suffix,tr('المبلغ')+' · '+state.baseCurrency,'',step,step),
    ];
  }
  function addCharge(form,id) {
    const {state} = model;
    const controls = chargeFields(id,landedExpenses(state.events,state,state.stockRecords));
    form.querySelector('[data-extra-costs]').insertAdjacentHTML('beforeend',
      `<fieldset class="stock-line" data-charge="${E(id)}">${controls.map(fields.field).join('')}
       ${actionButton('remove',tr('حذف التكلفة'),'','small ghost','trash')}</fieldset>`);
  }
  const suffixes = form => ['',...[...form.querySelectorAll('[data-charge]')].map(el=>el.dataset.charge)];
  function restore(form,previous) {
    form.elements.code.value = previous.elements.code.value;
    for (const index of suffixes(previous).slice(1)) addCharge(form,index);
    for (const index of suffixes(previous)) {
      const key = 'expenseRef'+index;
      const ref = previous.elements[key].value;
      if (ref && ![...form.elements[key].options].some(option=>option.value===ref)) previous.dataset.stale='yes';
    }
    for (const box of previous.querySelectorAll('[data-cost-line]:checked')) {
      if (form.elements.namedItem(box.name)?.dataset.costLine !== box.dataset.costLine) previous.dataset.stale='yes';
    }
  }
  function editor() {
    const {state} = model;
    const receipts = state.materialMoves.filter(m=>!m.rejected && !m.recoveredFrom && ['purchase','stock_receipt'].includes(m.type) && !(m.date<=state.closedThrough)).reverse();
    if (!receipts.length) return fields.dialog(tr('سند جديد'),'',widgets.empty(tr('لا توجد حركات مطابقة'),
      tr('اختر بنود الاستلام لتوزيع التكلفة عليها.')));
    const expenses = landedExpenses(state.events,state,state.stockRecords);
    const decimals = currencyPrecision(state), step = currencyStep(state);
    const controls = [
      {...tf('code',tr('المرجع'),newRef('COST')),maxLength:50},
      {...df('date',tr('التاريخ'),asOf()),min:state.start,max:asOf()},
      ...chargeFields('',expenses),
      sf('method',tr('طريقة التوزيع'),Object.entries(methods()),'value'),noteField(),
    ];
    const choose = table([tr('الاستلام'),tr('الصنف'),tr('الكمية'),tr('قيمة الاستلام'),tr('التكلفة الموزعة')],
      receipts.map(m=>{
        const key = E(JSON.stringify([m.ref,m.lineNo ?? 0]));
        const line = {ref:m.ref,lineNo:m.lineNo ?? 0,expectedQty:m.qty,expectedValue:(m.acquisitionValue??m.value)-(m.landedCost??0),
          expectedDate:m.date,expectedItem:m.item,expectedLocation:m.location};
        const label = m.ref + (m.lineNo?' · '+m.lineNo:'');
        return [`<label><input type="checkbox" name="receipt-${key}" data-cost-line="${E(JSON.stringify(line))}"> ${E(label)}</label><br>${E(m.date)}`,
          E(itemName(m.item))+'<br>'+E(locName(m.location)),Q(m.qty)+' '+E(state.inventory.find(i=>i.code===m.item)?.unit),
          M(line.expectedValue),`<span data-share>—</span><input type="number" name="share-${key}" aria-label="${E(label)}" step="${step}" min="0" data-manual hidden disabled>`];
      }),{compact:true});
    const extra = `<div data-extra-costs></div>${actionButton('add',tr('إضافة تكلفة أخرى'),'','small','plus')}
      <div class="stock-documents"><h3>${E(tr('اختر بنود الاستلام لتوزيع التكلفة عليها.'))}</h3>
      <input type="search" data-cost-search aria-label="${E(tr('بحث'))}" placeholder="${E(tr('بحث'))}">${choose}
      <div class="total-row" aria-live="polite" data-cost-preview></div></div>`;
    fields.dialog(tr('سند تكلفة الوصول'),hint(),formHTML('stock-cost-new',controls,extra,attrs()));
    const form = document.getElementById('stock-cost-new');
    const inputs = [...form.querySelectorAll('[data-cost-line]')].map(box=>{
      const row = box.closest('tr');
      return {row,box,line:JSON.parse(box.dataset.costLine),share:row.querySelector('[data-share]'),
        manual:row.querySelector('[data-manual]')};
    });
    function update() {
      const {method} = form.elements;
      const indices = suffixes(form);
      const used = new Set(indices.map(id=>form.elements['expenseRef'+id].value).filter(Boolean));
      form.querySelector('[data-action="stock-cost-add"]').disabled = indices.length >= 50;
      let total = 0;
      for (const id of indices) {
        const ref = form.elements['expenseRef'+id];
        const amount = form.elements['amount'+id];
        const account = form.elements['account'+id];
        const expense = expenses.get(ref.value);
        for (const option of ref.options) option.disabled = option.value !== ref.value && used.has(option.value);
        account.disabled = !!expense;
        if (expense) {
          account.value = expense.account;
          amount.max = String(expense.remaining/moneyScale(state));
        } else amount.removeAttribute('max');
        total += minorUnits(amount.value,decimals) ?? 0;
      }
      const manual = method.value==='manual';
      const selected = inputs.filter(i=>i.box.checked);
      const parts = landedShares(total,method.value,selected.map(i=>({qty:i.line.expectedQty,value:i.line.expectedValue,
        amount:minorUnits(i.manual.value,decimals)})));
      let index = 0;
      for (const entry of inputs) {
        const active = entry.box.checked;
        entry.manual.hidden = entry.manual.disabled = !active || !manual;
        entry.manual.required = active && manual;
        entry.share.hidden = active && manual;
        entry.share.innerHTML = active && parts ? M(parts[index++]) : '—';
      }
      const preview = form.querySelector('[data-cost-preview]');
      const sum = manual ? selected.reduce((n,i)=>n+(minorUnits(i.manual.value,decimals)??0),0) : parts?total:0;
      preview.innerHTML = E(tr('التكلفة الموزعة'))+' · '+F(selected.length)+' '+M(sum)+' / '+M(total);
    }
    form.querySelector('[data-cost-search]').addEventListener('input',event=>{
      const term = event.target.value.trim().toLowerCase();
      for (const {row} of inputs) row.hidden = !row.textContent.toLowerCase().includes(term);
    });
    form.addEventListener('input',update);
    form.addEventListener('draft-restored',()=>{
      for (const entry of inputs) entry.manual = entry.row.querySelector('[data-manual]');
      update();
    });
    update();
  }

  function dialog(name,id) {
    if (!finance()) return;
    if (name==='stock-cost-new') return editor();
    const row = vouchers().find(r=>r.code===id);
    if (!row) return;
    if (name==='stock-cost-detail') return detail(row);
    if (name==='stock-cost-cancel' && cancellable(row))
      fields.dialog(tr('إلغاء'),row.code,formHTML(name,[{...tf('reason',tr('سبب الإلغاء')),maxLength:500}], '',attrs(row)));
  }
  function action(name,id,el) {
    if (!finance()) return;
    if (name==='stock-cost-add' || name==='stock-cost-remove') {
      const form = el.form;
      if (name==='stock-cost-remove') el.closest('[data-charge]').remove();
      else {
        const indices = suffixes(form);
        if (indices.length >= 50) return;
        addCharge(form,String(Number(indices.at(-1))+1));
        form.querySelector('[data-charge]:last-child select').focus();
      }
      form.dispatchEvent(new Event('input'));
      return;
    }
    if (name==='stock-cost-export') return render('landed-cost-voucher',new URLSearchParams(model.stockPath.split('?')[1]),true);
    return ui.dialogs.openDialog(name,id);
  }
  function submit(form,raw) {
    if (!finance()) return;
    const kind = 'stock-landed-cost';
    if (form.id==='stock-cost-cancel') return ui.stock.save({kind,code:form.dataset.original,
      version:Number(form.dataset.version),values:{action:'cancel',reason:raw.reason}});
    const {code,date,expenseRef,account,amount,method,note} = raw;
    const lines = [...form.querySelectorAll('[data-cost-line]:checked')].map(box=>({
      ...JSON.parse(box.dataset.costLine),
      ...(method==='manual' && {amount:box.closest('tr').querySelector('[data-manual]').value}),
    }));
    const indices = suffixes(form);
    const offsets = indices.length===1 ? {expenseRef,account,amount} : {charges:indices.map(id=>({
      expenseRef:raw['expenseRef'+id],account:raw['account'+id],amount:raw['amount'+id],
    }))};
    return ui.stock.save({kind,code,version:0,values:{action:'submit',date,...offsets,method,note,lines}});
  }
  return {render,dialog,action,submit,restore};
}
