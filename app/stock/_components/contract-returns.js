import {stockControls} from './shared.js';
import {mountTracking,readTracking} from './tracking.js';
import {outputLabels} from './outputs.js';
import {currencyPrecision} from '../../../public/base-currency.js';
import {minorUnits} from '../../../public/invoice-currency.js';
import {remainingAccepted,remainingRejected,productReturnPlan} from '../../../public/stock-contract-rejections.js';
import {trackingSlice} from '../../../public/stock-assembly-stock.js';

const units=value=>minorUnits(value,3) ?? 0;
const decimal=qty=>String(qty/1000);
const cards=form=>[...form.querySelectorAll('[data-return-part]')];
const labelLots=lots=>(lots ?? []).map(lot=>[lot.batch,lot.serials?.join('، '),lot.qty].filter(Boolean).join(' · ')).join(' / ');

// Keep both warehouse legs and any co-products on the same receipt.
// A partial return from another receipt must never donate its serials.
export function contractReturnEditor(ui,order,action,title) {
  const {model:{state},fields:{dialog,formHTML,tf,sf,df,nf,defaultDate},widgets:{itemName,locName},
    format:{E,M,Q,today},i18n:{tr}}=ui;
  const rejectedOnly=action==='return-rejected';
  const receipts=order.operations.filter(op=>op.action==='receive' && !op.cancelled).map(receipt=>({
    receipt,accepted:remainingAccepted(order,receipt),rejected:remainingRejected(order,receipt),
  })).filter(({accepted,rejected})=>rejected.available || !rejectedOnly && accepted.available);
  if (!receipts.length) return;
  const choices=receipts.map(({receipt,accepted,rejected})=>[receipt.ref,[receipt.ref,receipt.date,
    !rejectedOnly && tr('الكمية المقبولة')+' '+decimal(accepted.available),
    tr('الكمية المرفوضة')+' '+decimal(rejected.available)].filter(Boolean).join(' · ')]);
  const min=order.operations.findLast(op=>!op.cancelled).date,day=defaultDate('transfer');
  const item=state.items.find(i=>i.code===order.item);
  const step=item?.wholeUnit || item?.hasSerialNo?'1':'0.001';
  const quantity=(name,label)=>nf(name,label+' · '+order.unit,'0',step,0);
  const controls=[{...sf('receipt',tr('استلام من المورّد'),choices,choices[0][0]),full:true},
    {...df('date',tr('تاريخ الحركة'),day<min?min:day),min,max:today(),full:!rejectedOnly},
    ...(rejectedOnly?[quantity('qty',tr('الكمية المرفوضة'))]:
      [quantity('qty',tr('مرتجع المقبول')),quantity('rejectedQty',tr('مرتجع المرفوضات'))]),
    {...tf('reason',tr('السبب')),full:true,maxLength:500}];
  const hint=rejectedOnly?tr('تُعاد حصة المواد إلى عهدة المقاول بقيمة صفرية دون أجرة إضافية.'):
    tr('حدّد الكميتين في سند واحد أو أدخل صفرًا للجزء الذي لا تريد إرجاعه. تتبع المنتجات الثانوية حصة المقبول.');
  const id='stock-production-'+action;
  dialog(title,order.code+' · '+order.supplier,formHTML(id,controls,`<section class="stock-order-preview">
    <div class="stock-order-heading"><strong>${E(itemName(order.item))}</strong><span data-return-credit aria-live="polite"></span></div>
    <p class="caption">${E(hint)}</p><div data-return-source></div><div data-return-lines></div>
    <p class="caption" data-return-warning role="alert" hidden></p></section>`,stockControls(ui).attrs(order)));
  const form=document.getElementById(id),body=form.querySelector('[data-return-lines]');
  const current=()=>receipts.find(r=>r.receipt.ref===form.elements.receipt.value);
  const names=outputLabels(tr);
  const card=(kind,name,product,location,amount,lots,previous)=>{
    if (!amount) return;
    const section=document.createElement('section');
    section.className='stock-order-material';
    section.dataset.returnPart=kind;
    section.dataset.item=product;
    section.dataset.trackType='stock_issue';
    section.dataset.trackQty=decimal(amount);
    section.dataset.trackSource=location;
    if (kind==='rejected') section.dataset.rejectionTracking='';
    section.rejectedLots=lots;
    const unit=state.items.find(i=>i.code===product)?.unit ?? '';
    section.innerHTML=`<div class="stock-order-heading"><strong>${E(name)} · ${E(itemName(product))}</strong>
      <span>${Q(amount)} ${E(unit)} · ${E(locName(location))}</span></div>`;
    if (lots.length) {
      const info=document.createElement('small');
      info.textContent=labelLots(lots);
      section.append(info);
    }
    body.append(section);
    const old=previous.find(c=>c.dataset.returnPart===kind && c.dataset.item===product && c.dataset.trackQty===decimal(amount));
    mountTracking(section,{state,tr,E},()=>product,old?readTracking(old):trackingSlice(lots,0,amount));
    if (!section.querySelector('[data-track-line]')) return;
    const receipt=current().receipt;
    const line=kind==='secondary'?receipt.secondary.find(l=>l.item===product):receipt;
    const validate=()=>{
      const rows=readTracking(section);
      const selected=rows.map(l=>({...l,qty:l.qty || (rows.length===1?decimal(amount):''),
        serials:l.serials.split(/[\s,،]+/u).filter(Boolean)}));
      const valid=selected.every(l=>units(l.qty)>0 && (!l.serials.length || l.serials.length*1000===units(l.qty))) &&
        selected.reduce((n,l)=>n+units(l.qty),0)===amount && (kind==='rejected'?
          remainingRejected(order,receipt,selected):remainingAccepted(order,receipt,selected,line));
      section.querySelector('[data-track-qty]').setCustomValidity(valid?'':tr('اختر دفعات وأرقامًا تسلسلية من هذا الاستلام تطابق الكمية المرتجعة.'));
    };
    for (const event of ['input','change','click']) section.addEventListener(event,validate);
    validate();
  };

  const update=(reset=false,previous=form)=>{
    const selected=current();
    const {qty,rejectedQty}=form.elements;
    const bad=rejectedOnly?qty:rejectedQty;
    const old=reset?[]:cards(previous);
    body.replaceChildren();
    const source=form.querySelector('[data-return-source]');
    const credit=form.querySelector('[data-return-credit]');
    const warning=form.querySelector('[data-return-warning]');
    credit.textContent=source.textContent=warning.textContent='';
    warning.hidden=true;
    qty.setCustomValidity('');
    if (!selected) return;
    const {receipt,accepted,rejected}=selected;
    const setLimit=(field,max)=>{
      field.max=decimal(max);
      field.readOnly=!max;
      if (reset || !max) field.value=field.max;
    };
    if (!rejectedOnly) setLimit(qty,accepted.available);
    setLimit(bad,rejected.available);
    const a=rejectedOnly?0:units(qty.value),b=units(bad.value);
    source.innerHTML=[!rejectedOnly && E(locName(order.target))+' · '+E(tr('المتبقي'))+' '+Q(accepted.available),
      receipt.rejectedLocation && E(locName(receipt.rejectedLocation))+' · '+E(tr('المتبقي'))+' '+Q(rejected.available),
      E(receipt.rejectionReason || '')].filter(Boolean).join('<br>');
    const invalidate=msg=>{
      (qty.readOnly?bad:qty).setCustomValidity(msg);
      warning.hidden=false;
      warning.textContent=msg;
    };
    bad.setCustomValidity('');
    if (!a && !b) return invalidate(tr('أدخل كمية موجبة للإرجاع من أحد المستودعين.'));
    if (a>accepted.available || b>rejected.available || !qty.validity.valid || !bad.validity.valid) return;
    const plan=a?productReturnPlan(order,receipt,a):{secondary:[],serviceCredit:'0'};
    if (!plan) return invalidate(tr('عدّل الكمية لتطابق وحدات المنتجات الثانوية وأرقامها التسلسلية.'));
    if (!rejectedOnly) {
      const amount=minorUnits(plan.serviceCredit,currencyPrecision(state));
      credit.innerHTML=E(tr('الأجرة المستردة'))+' '+M(amount)+' '+E(state.baseCurrency);
      const invoice=receipt.expenseRef && state.invoices.find(i=>i.ref===receipt.expenseRef);
      if (invoice && amount>invoice.balance) {
        const deposit=amount-invoice.balance;
        credit.innerHTML+='<small>'+E(tr('الخصم من فاتورة المصروف'))+' '+M(invoice.balance)+' · '+
          E(tr('رصيد لدى المقاول'))+' '+M(deposit)+'</small>';
        if (deposit>invoice.paid) invalidate(tr('تتجاوز الأجرة المستردة الرصيد المتبقي في فاتورة المصروف.'));
      }
    }
    card('accepted',tr('مرتجع المقبول'),order.item,order.target,a,accepted.tracking,old);
    card('rejected',tr('مرتجع المرفوضات'),order.item,receipt.rejectedLocation,b,rejected.tracking,old);
    for (const line of plan.secondary) {
      const product=receipt.secondary.find(p=>p.item===line.item);
      card('secondary',names[product.type],line.item,line.location,units(line.qty),line.availableTracking,old);
    }
  };
  form.addEventListener('change',({target})=>{
    if (target.name==='receipt') update(true);
    if (target.name==='date') update();
  });
  form.addEventListener('input',({target})=>{
    if (['qty','rejectedQty'].includes(target.name)) update();
  });
  form.restoreReturn=previous=>form.addEventListener('draft-restored',()=>update(false,previous),{once:true});
  update(true);
}

export function contractReturnValues(form,raw,action) {
  const values={action,ref:raw.receipt,date:raw.date,qty:raw.qty,reason:raw.reason};
  if (action==='return-products') values.rejectedQty=raw.rejectedQty;
  for (const card of cards(form)) {
    const tracking=readTracking(card);
    if (!card.querySelector('[data-track-line]')) continue;
    if (card.dataset.returnPart==='secondary') (values.secondary ??= []).push({item:card.dataset.item,tracking});
    else if (card.dataset.returnPart==='rejected' && action==='return-products') values.rejectedTracking=tracking;
    else values.tracking=tracking;
  }
  return values;
}

export function contractReturnSlip(ui,order,op) {
  const {model:{state},fields:{dialog},widgets:{table,list,btn,itemName,locName,pill},format:{E,Q,M},i18n:{tr}}=ui;
  const source=order.operations.find(r=>r.ref===op.receipt);
  const names=outputLabels(tr),onlyRejected=op.action==='return-rejected';
  const rows=[];
  function line(role,item,location,qty,tracking) {
    if (!units(qty)) return;
    const unit=state.items.find(i=>i.code===item)?.unit ?? '';
    rows.push([E(role),E(itemName(item)),E(locName(location)),Q(units(qty))+' '+E(unit),E(labelLots(tracking) || '—')]);
  }
  line(tr('مرتجع المقبول'),order.item,order.target,op.goodQty,op.tracking);
  line(tr('مرتجع المرفوضات'),order.item,source.rejectedLocation,onlyRejected?op.qty:op.rejectedQty,
    onlyRejected?op.tracking:op.rejectedTracking);
  for (const l of op.secondary ?? []) line(names[l.type] || tr('منتج ثانوي'),l.item,l.location,l.goodQty,l.tracking);
  for (const l of op.lines) line(tr('مواد مستردة'),l.item,order.wip,l.qty,l.tracking);
  const facts=[[tr('المرجع'),E(op.ref)],[tr('التاريخ'),E(op.date)],[tr('المورّد'),E(order.supplier)],
    [tr('أمر التعاقد'),E(order.code)],[tr('استلام من المورّد'),E(source.ref)],[tr('السبب'),E(op.note)],
    [tr('الأجرة المستردة'),M(minorUnits(op.serviceCredit ?? '0',currencyPrecision(state)))+' '+E(state.baseCurrency)],
    ...(source.expenseRef?[[tr('فاتورة المصروف'),E(source.expenseRef)]]:[]),
    ...(op.creditRef?[[tr('مرجع استرداد الأجرة'),E(op.creditRef)]]:[]),
    ...(Number(op.supplierCredit)?[[tr('الخصم من فاتورة المصروف'),M(minorUnits(op.serviceCredit,currencyPrecision(state))-
      minorUnits(op.supplierCredit,currencyPrecision(state)))],[tr('رصيد لدى المقاول'),M(minorUnits(op.supplierCredit,currencyPrecision(state)))]]:[]),
    ...(op.cancelled?[[tr('سبب الإلغاء'),E(op.reason)]]:[])];
  dialog(tr('سند مرتجع المقاول'),op.ref,`<article class="stock-paper stock-fulfil-paper">
    <h2>${E(state.name)} · ${E(tr('سند مرتجع المقاول'))}</h2>
    ${op.cancelled?pill(tr('ملغاة')):pill(tr('معتمد'),'closed')}${list(facts)}
    ${table([tr('العملية'),tr('الصنف'),tr('المستودع'),tr('الكمية'),tr('التتبع')],rows,{mobileLabels:true})}
    <div class="actions">${btn(tr('طباعة'),'stock-print','','small','print')}</div></article>`);
}
