import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {discountedBill,installmentSettlement} from '../../../../public/installment-settlement.js';
import {decimal,installmentLimit,outstanding} from './allocation.js';

export const automaticLabel=tr=>tr('تلقائي حسب أقدم استحقاق');

export const paymentLine=(bill,entry)=>({...bill,installmentNo:Number(entry?.installmentNo) || undefined,
  entryAmount:entry?.amount ?? ''});
export const lineKey=(invoice,number)=>JSON.stringify([invoice,Number(number) || 0]);
export const openParts=bill=>(bill?.paymentSchedule ?? []).flatMap((part,i)=>outstanding(part)>0?[i+1]:[]);

// Keep display rows separate from invoice snapshots. Multiple references
// to the same invoice must all name distinct, open installments.
export function partSelections(rows) {
  const taken=new Map();
  let valid=true;
  for (const row of rows) {
    const selected=taken.get(row.ref) ?? new Set();
    const n=row.installmentNo;
    if (selected.size && (!n || selected.has(undefined) || selected.has(n))) valid=false;
    selected.add(n);
    taken.set(row.ref,selected);
  }
  function options(row,select) {
    const selected=taken.get(row.ref);
    for (const option of select.options) {
      const n=Number(option.value);
      option.disabled=n ? n!==row.installmentNo && selected.has(n) || !installmentLimit(row,n) : selected.size>1;
    }
  }
  function spare(row) {
    const selected=taken.get(row.ref);
    return openParts(row).filter(n=>!selected.has(n));
  }
  return {valid,options,spare,canAdd:row=>spare(row).length>(row.installmentNo?0:1)};
}

// Convert a single automatic reference to explicit rows before appending
// another one. Preserve every entered unit, including a partial last row.
export function addPaymentPart(rows,index,precision) {
  const row=rows[index];
  const free=partSelections(rows).spare(row);
  const inserted=[];
  if (row.installmentNo) {
    if (!free.length) return false;
    inserted.push(row,paymentLine(row,{installmentNo:free[0]}));
  } else {
    if (free.length<2) return false;
    let remaining=minorUnits(row.entryAmount || '0',precision);
    if (remaining==null || remaining>outstanding(row)) return false;
    for (const n of free) {
      const gross=Math.min(remaining,installmentLimit(row,n));
      inserted.push(paymentLine(row,{installmentNo:n,amount:gross?decimal(gross,precision):''}));
      remaining-=gross;
      if (!remaining && inserted.length>=2) break;
    }
  }
  rows.splice(index,1,...inserted);
  return true;
}

export function fillPaymentLines(rows,entries) {
  const values=new Map(entries.map(e=>[lineKey(e.invoice,e.installmentNo),e.amount]));
  for (const row of rows) row.entryAmount=values.get(lineKey(row.ref,row.installmentNo)) ?? '';
}

export function fillOpenParts(rows,index,precision) {
  const bill=rows[index];
  const start=rows.findIndex(r=>r.ref===bill.ref);
  const scheduled=openParts(bill).map(n=>paymentLine(bill,{installmentNo:n,
    amount:decimal(installmentLimit(bill,n),precision)}));
  return [...rows.slice(0,start),...scheduled,...rows.slice(start).filter(r=>r.ref!==bill.ref)];
}

// Build every index before restoring a translated draft. An unavailable or
// settled installment must not turn into a payment against another one.
export function installmentField(state,sf,tr,bills,advance=false) {
  const count=bills.reduce((n,bill)=>Math.max(n,bill.paymentSchedule?.length || 0),0);
  if (!count) return [];
  const options=Array.from({length:count},(_,i)=>[String(i+1),String(i+1)]);
  const help=advance?tr('لا يُطبق خصم السداد المبكر عند مطابقة دفعة مقدمة.'):tr('المبلغ قبل خصم السداد المبكر');
  return [{...sf('installmentNo',tr('القسط'),options,'',false,help),
    emptyLabel:automaticLabel(tr),full:true}];
}

export function installmentLabel({state,tr,F},bill,n,advance=false) {
  const part=bill?.paymentSchedule?.[n-1];
  if (!part) return '';
  const precision=bill.foreign?.precision ?? currencyPrecision(state);
  const currency=bill.foreign?.currency ?? baseCurrency(state);
  const fields=[tr('القسط')+' '+n,part.date,F(outstanding(part)/10**precision,precision)+' '+currency];
  const data=part.foreign ?? part;
  if (!advance && part.discountDate && !data.discounted) {
    fields.push(part.discount+(part.discountType==='percentage'?'%':' '+currency),tr('آخر يوم للخصم')+' '+part.discountDate);
  }
  return fields.join(' · ');
}

export function installmentOptions(ctx,bill,selected) {
  const options=[];
  for (const [i,part] of (bill.paymentSchedule ?? []).entries()) {
    if (outstanding(part)>0) options.push([String(i+1),installmentLabel(ctx,bill,i+1)]);
  }
  if (selected && !installmentLimit(bill,selected))
    options.push([String(selected),ctx.tr('غير متاح')+' · '+selected]);
  return options;
}

export function quickInstallment(form,ctx,bill,changed) {
  const {state,tr,F}=ctx;
  const {installmentNo:select,amount,date}=form.elements;
  if (!select) return;
  if (changed==='invoice') select.value='';
  const number=Number(select.value) || undefined;
  const active=!!bill?.paymentSchedule?.length;
  const field=select.closest('.field');
  field.hidden=select.disabled=!active && !number;
  select.setCustomValidity('');
  amount.removeAttribute('max');
  if (select.disabled) return;
  if (!changed || changed==='invoice') {
    for (const option of select.options) {
      if (!option.value) continue;
      const label=installmentLabel(ctx,bill,Number(option.value));
      option.hidden=option.disabled=!label || !installmentLimit(bill,option.value);
      option.textContent=option.disabled?tr('غير متاح')+' · '+option.value:label;
    }
  }
  const limit=active?installmentLimit(bill,number):0;
  const precision=bill?.foreign?.precision ?? currencyPrecision(state);
  const currency=bill?.foreign?.currency || baseCurrency(state);
  const format=n=>F(n/10**precision,precision)+' '+currency;
  if (limit) {
    amount.max=decimal(limit,precision);
    if (changed==='installmentNo') amount.value=amount.dataset.suggested=amount.max;
  }
  const gross=minorUnits(amount.value,precision);
  const plan=active && gross && installmentSettlement(bill,{amount:gross,date:date.value,installmentNo:number,
    basePrecision:currencyPrecision(state)});
  const message=!limit || gross>limit ? tr('راجع القسط ورصيده المتبقي.') :
    gross && date.value && !plan ? tr('يجب أن يبقى مبلغ موجب بعد خصم السداد المبكر.') : '';
  select.setCustomValidity(message);
  const help=field.querySelector('small');
  help.dataset.installmentPreview='';
  help.classList.toggle('bad',!!message);
  const details=[tr('المبلغ قبل خصم السداد المبكر')+' · '+currency];
  if (plan) {
    if (plan.discounted) details.push(tr('خصم السداد المبكر')+' '+format(plan.discounted));
    details.push(tr('المسدد بعد الخصم')+' '+format(plan.net),tr('الرصيد بعد السند')+' '+format(outstanding(bill)-gross));
  }
  help.textContent=message || details.join(' · ');
  return plan && {net:plan.net,bill:discountedBill(bill,gross,plan.discounted)};
}
