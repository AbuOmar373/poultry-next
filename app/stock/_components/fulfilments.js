import { applyStandardFields,mountCustomFields,mountCustomItem,readCustomFields,renderCustomFields,standardLabel,standardText } from './custom-fields.js';
import { stockControls } from './shared.js';
import { mountTracking,readTracking } from './tracking.js';
import { dimensionFields, dimensionText, readDimensions } from './dimension-fields.js';
import { minorUnits } from '../../../public/invoice-currency.js';
import { tradeFinance,tradeTerms } from './trade-finance.js';
import { isTradeOrder, openOrder, orderForNote } from '../../../public/stock-trade-orders.js';
import { stockURL } from '../../../public/stock-routes.js';
import { invoiceTax } from '../../../public/professional-tax.js';
import { invoiceTemplates } from '../../../public/sales-tax-templates.js';
import { draftTotals } from '../../accounts/_components/invoices/sales-editor.js';
import { movementKey } from '../../../public/stock-trace.js';

const prefix='stock-fulfil-';
const units=n=>minorUnits(n,3) ?? 0;
const due=(line,rejected=false)=>rejected
  ? units(line.rejectedQty)-units(line.rejectedReturned)
  : units(line.qty)-units(line.returned)-units(line.billed);
const entryRows=form=>[...form.querySelectorAll('[data-fulfil-line]')];
const part=(row,key)=>row.querySelector('[name^="'+key+'_"]');
const picked=form=>[...form.querySelectorAll('[data-fulfil-pick]')].filter(card=>card.querySelector('input[type=checkbox]').checked);
const kind=purchase=>purchase?'purchase-receipt':'delivery-note';
const orderPath=p=>p?'purchase-order':'sales-order';
const active=row=>!row.cancelled;
const allocations=row=>row.lines.flatMap(l=>l.prebilled ?? []);
const trackingLabel=entries=>(entries ?? []).map(r=>[r.batch,Array.isArray(r.serials)?r.serials.join(' '):r.serials,r.qty]
  .filter(Boolean).join(' · ')).join(' / ');

export function invoiceLink(E,ref,date,cancelled=false) {
  if (!date || cancelled) return E(ref);
  const query=new URLSearchParams({desk:'professional',day:date,voucher:ref,month:date.slice(0,7)});
  return `<a class="stock-text" href="/accounts/day-book?${E(query.toString())}">${E(ref)}</a>`;
}

export function createFulfilments(ui) {
  const {model,format:{E,Q,F},i18n:{tr},permissions:{finance},widgets:{table,btn,itemName,locName,pill,panel,csv},
    fields:{dialog:open,formHTML,field,tf,df,sf,nf,newRef,noteField,defaultDate}}=ui;
  const {rows,attrs,locations,chooseItems,matches,settings}=stockControls(ui);
  const dimensionLabel=line=>line.inventoryDimensions?`<small>${E(dimensionText(ui,line))}</small>`:'';
  const isPurchase=()=>['purchase-receipt','purchase-order'].includes(ui.stock.active());
  const orderTitle=p=>p?tr('أمر الشراء'):tr('أمر البيع');
  const button=(action,label,id='',style='small')=>btn(label,prefix+action,id,style);
  const newTitle=p=>p?tr('استلام قبل الفوترة'):tr('تسليم قبل الفوترة');
  const party=p=>p?tr('المورد'):tr('العميل');
  const accepted=p=>p?tr('الكمية المقبولة'):tr('الكمية المسلّمة');
  const title=action=>action==='return'?tr('إرجاع كميات'):tr('إنشاء فاتورة');
  const directTitle=p=>p?tr('فاتورة قبل الاستلام'):tr('فاتورة قبل التسليم');
  const movementTitle=p=>p?tr('استلام المشتريات'):tr('إشعار التسليم');
  const combinedTitle=()=>tr('فاتورة مجمّعة');
  const pricing=tradeFinance(ui);
  const groupKey=row=>JSON.stringify([row.party,row.currency || model.state.baseCurrency]);
  const combineHint=()=>tr('حدّد إشعارين أو أكثر للطرف نفسه وبالعملة نفسها لإصدار فاتورة واحدة.');
  const status=()=>({draft:tr('مسودة'),unbilled:tr('غير مفوتر'),partial:tr('مفوتر جزئيًا'),
    billed:tr('مفوتر بالكامل'),returned:tr('مرتجع'),rejected:tr('مرفوض'),cancelled:tr('ملغاة')});
  const badge=row=>pill(status()[row.status],row.status==='billed'?'closed':row.status==='unbilled'?'open':'neutral');
  const unit=id=>model.state.inventory.find(i=>i.code===id)?.unit ?? '';
  const master=id=>model.state.items.find(i=>i.code===id);
  const sourceParty=row=>row?.partyRef && (model.state.invoices ?? []).find(b=>b.ref===row.partyRef);
  const create=p=>finance()?button('edit',newTitle(p),'','primary'):'';
  const rate=(name,value)=>nf(name,tr('سعر الوحدة'),value,'0.0001','0.0001');
  const tracker=(card,resolve,prior)=>mountTracking(card,{state:model.state,tr,E},resolve,prior ?? []);
  const trackDate=form=>{
    form.elements.date.addEventListener('change',()=>{
      for (const slot of form.querySelectorAll('[data-track-type]')) slot.trackingEditor?.();
    });
  };

  function qualityLookup(purchase) {
    const checks=new Map();
    for (const check of rows('quality').filter(active)) {
      const key=movementKey(check);
      if (!checks.has(key)) checks.set(key,[]);
      checks.get(key).push(check);
    }
    return line=>{
      const key=movementKey(line);
      const inspections=checks.get(key) ?? [];
      const returned=units(line.returned)+units(line.creditedQty);
      const rejected=inspections.reduce((sum,c)=>sum+(c.result==='rejected'?c.qty:0),0)>returned;
      const inspected=inspections.reduce((sum,c)=>sum+(c.result==='accepted'?c.qty:0),0);
      const pending=units(line.qty)-returned-inspected;
      const required=line.inspectionRequired ?? master(line.item)?.[purchase?'inspectionBeforePurchase':'inspectionBeforeDelivery'];
      const blocked=required && (rejected || pending>0);
      const label=rejected?tr('مرفوض'):pending>0?tr('بانتظار الفحص'):tr('مقبول');
      const progress=inspected>0?Q(inspected)+' / '+Q(units(line.qty)):'';
      const inspect=!rejected && pending>0 && (due(line)>0 || line.prebilled?.length)?
        btn(tr('فحص الجودة'),'stock-tool-inspect',key,'small'):'';
      const links=inspections.map(check=>btn(check.code,'stock-tool-detail',
        JSON.stringify(['quality',check.code]),'small ghost')).join('');
      const badge=inspections.length || required?pill(label,rejected || pending>0?'open':'closed'):'';
      return {blocked,summary:badge+progress+(blocked?inspect:''),detail:badge+progress+inspect+links};
    };
  }

  // Closing a partially fulfilled order fixes its quantities. The remaining
  // billable amounts on its posted notes can still be invoiced.
  let tradeRecords,tradeIndex;
  function linkedOrder(note) {
    if (!note.order) return;
    if (tradeRecords!==model.state.stockRecords) {
      tradeRecords=model.state.stockRecords;
      tradeIndex=new Map(tradeRecords.filter(r=>isTradeOrder(r.kind)).map(r=>[r.kind+':'+r.code,r]));
    }
    return tradeIndex.get(orderForNote(note.kind)+':'+note.order);
  }
  function actions(row,quality,inside=false) {
    if (row.cancelled || row.futureActivity) return '';
    const order=linkedOrder(row);
    const tools=[];
    if (row.status==='draft') {
      if (!row.order || openOrder(order) && !order.futureActivity) tools.push(button('edit',tr('تعديل'),row.code));
    } else {
      const openQty=row.lines.some(l=>due(l)>0);
      if (row.lines.some(l=>due(l)>0 && !quality(l).blocked)) tools.push(button('bill',title('bill'),row.code,'primary small'));
      if (order?.status!=='closed' && (openQty || row.lines.some(l=>due(l,true)>0))) tools.push(button('return',title('return'),row.code));
    }
    if (inside && order?.status!=='closed' && !row.invoices?.some(active) && !row.returns?.some(active))
      tools.push(button('cancel',tr('إلغاء المستند'),row.code,'small danger'));
    return tools.join('');
  }

  const canBill=(row,quality)=>row && !row.cancelled && !row.futureActivity && row.status!=='draft' &&
    row.lines.some(line=>due(line)>0 && !quality(line).blocked);
  const noteVersions=notes=>notes.length>1?
    ` data-additional="${E(JSON.stringify(notes.slice(1).map(({code,version})=>({code,version}))))}"`:'';
  function linkedNotes(row,event,p) {
    const all=new Map(rows(kind(p)).map(note=>[note.code,note]));
    return [row,...(event.notes ?? []).filter(code=>code!==row.code).map(code=>all.get(code))];
  }
  const locked=notes=>notes.some(note=>!note || note.futureActivity || note.cancelled);

  function register(p,params) {
    if (!finance()) return '';
    const quality=qualityLookup(p);
    const entries=rows(kind(p)).filter(row=>{
      const refs=[row.code,row.order,...(row.invoices ?? []).flatMap(r=>[r.ref,r.supplierBill]),...(row.returns ?? []).map(r=>r.ref),
        ...row.lines.flatMap(l=>[l.ref,l.rejectedRef]),...allocations(row).map(r=>r.ref)];
      return (!params.get('ref') || refs.includes(params.get('ref'))) &&
        (!params.get('order') || row.order===params.get('order')) &&
        (!params.get('status') || row.status===params.get('status')) &&
        row.lines.some(l=>(!params.get('item') || l.item===params.get('item')) &&
          (!params.get('location') || [l.location,l.rejectedLocation].includes(params.get('location'))) &&
          matches(params,...refs,row.party,row.note,l.item,itemName(l.item),locName(l.location),
            l.rejectedLocation && locName(l.rejectedLocation),l.inventoryDimensions && dimensionText(ui,l)));
    }).sort((a,b)=>b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
    const usable=entries.filter(row=>canBill(row,quality)),counts=new Map();
    for (const row of usable) counts.set(groupKey(row),(counts.get(groupKey(row)) ?? 0)+1);
    const groupable=new Set(usable.filter(row=>counts.get(groupKey(row))>1));
    const select=row=>groupable.has(row)?
      `<input type="checkbox" data-fulfil-select value="${E(row.code)}" aria-label="${E(combinedTitle()+' · '+row.code)}">`:'';
    const hint=groupable.size?'<p class="stock-fulfil-hint">'+E(combineHint())+'</p>':'';
    const body=table([tr('المرجع'),tr('التاريخ'),party(p),tr('الصنف'),tr('المتبقي للفوترة'),tr('الحالة'),tr('الإجراءات')],
      entries.map(row=>['<div class="stock-fulfil-select">'+select(row)+button('view',row.code,row.code,'small ghost')+'</div>'+
        (row.order?ui.stock.link(orderPath(p),orderTitle(p)+' · '+row.order,{ref:row.order},'stock-text'):''),E(row.date),
        E(row.party)+'<small>'+E(pricing.caption(row))+'</small>',
        row.lines.map(l=>E(itemName(l.item))+' · '+E(locName(l.location))+dimensionLabel(l)+
          (l.ref && !row.cancelled?'<small class="stock-fulfil-check">'+quality(l).summary+'</small>':'')).join('<br>'),
        row.lines.map(l=>row.cancelled || row.status==='draft'?'—':Q(due(l))+' '+E(unit(l.item))).join('<br>'),
        badge(row),actions(row,quality) || button('view',tr('عرض التفاصيل'),row.code)]),
      {mobileLabels:true,empty:tr('لا توجد مستندات مطابقة'),hint:newTitle(p)});
    return panel(newTitle(p)+' · '+F(entries.length),tr('تُرحّل الأصناف عند الاعتماد. يمكنك فوترة كل بند دفعة واحدة أو على مراحل.'),hint+body,
      (groupable.size?button('consolidate',combinedTitle(),'','primary small'):'')+
        ui.stock.link(orderPath(p),p?tr('أوامر الشراء'):tr('أوامر البيع'))+ui.stock.link('quality-inspection',tr('فحص الجودة')));
  }

  // Link to the original period even if the invoice is in a later month.
  function movement(ref,date,cancelled) {
    if (!ref || cancelled) return E(ref || '—');
    const path=stockURL('stock-ledger',{ref,from:date,to:date});
    return `<a class="stock-text" href="${E(path+'&month='+date.slice(0,7))}">${E(ref)}</a>`;
  }
  function history(row,billing,p) {
    const entries=billing?row.invoices:row.returns;
    if (!entries?.length) return '';
    const bills=new Map((model.state.invoices ?? []).map(doc=>[doc.ref,doc]));
    return panel(billing?tr('الفواتير'):tr('المرتجعات'),'',table(
      [tr('المرجع'),tr('التاريخ'),tr('البنود'),...(billing?[tr('الضريبة'),tr('الإجمالي')]:[]),
        tr('الحالة'),tr('الإجراءات')],entries.map(event=>{
        const bill=billing && !event.cancelled && bills.get(event.ref);
        const reference=billing?invoiceLink(E,event.ref,event.date,event.cancelled):E(event.ref);
        const supplier=event.supplierBill?'<small>'+standardText(ui,event,'bill_no',event.supplierBill,tr('رقم فاتورة المورد'))+'</small>':'';
        const deadline=bill?.dueDate ?? event.dueDate;
        const dates=E(event.date)+(event.billDate?'<small>'+E(tr('تاريخ فاتورة المورد'))+' · '+E(event.billDate)+'</small>':'')+
          (deadline?'<small>'+E(tr('تاريخ الاستحقاق'))+' · '+E(deadline)+'</small>':'');
        const details=event.lines.map((l,i)=>{
          const source=row.lines[l.index];
          const text=E(itemName(source.item))+' · '+Q(units(l.qty))+' '+E(unit(source.item));
          const tax=bill?.lines?.[l.lineNo?l.lineNo-1:i]?.taxRate ?? l.taxRate;
          return text+(billing?' × '+E(l.price ?? source.price)+(tax!=null?' · '+E(tax)+'%':''):
            (l.rejected?' · '+E(tr('مرفوض')):'')+' · '+movement(l.ref,event.date,event.cancelled))+dimensionLabel(source);
        });
        const id=JSON.stringify([row.code,event.ref]);
        const combined=event.notes?.length>1;
        const notice=combined?'<small>'+E(combinedTitle())+' · '+event.notes.map(E).join(' · ')+'</small>':'';
        const portion=key=>{
          if (!bill) return '—';
          const total=pricing.money(event,(bill.foreign ?? bill)[key],bill[key]);
          if (!combined) return total;
          const lines=event.lines.map(l=>bill.lines?.[l.lineNo-1]);
          const share=lines.reduce((n,l)=>n+((l?.foreign ?? l)?.[key] ?? 0),0);
          const book=lines.reduce((n,l)=>n+(l?.[key] ?? 0),0);
          return pricing.money(event,share,book)+'<small>'+E(tr('كامل الفاتورة'))+' · '+total+'</small>';
        };
        const amounts=billing?[portion('tax'),portion('total')]:[];
        return [reference+supplier+notice+renderCustomFields(ui,event),dates+(billing?pricing.invoiceInfo(event,bill):''),details.join('<br>'),...amounts,
          event.cancelled?pill(tr('ملغاة'))+'<small>'+E(event.reason)+'</small>':pill(tr('معتمدة'),'closed'),
          event.cancelled || !billing && linkedOrder(row)?.status==='closed' || locked(linkedNotes(row,event,p))?'—':button(billing?'cancel-bill':'cancel-return',tr('إلغاء'),id,'small ghost danger')];
      }),{mobileLabels:true}));
  }
  function detail(row,p,exporting=false) {
    const quality=qualityLookup(p);
    const matched=allocations(row).length>0;
    const dates=new Map((linkedOrder(row)?.directInvoices ?? []).map(r=>[r.ref,r.date]));
    const prior=line=>(line.prebilled ?? []).map(l=>
      '<small>'+invoiceLink(E,l.ref,dates.get(l.ref),row.cancelled)+' · '+Q(units(l.qty))+' '+E(unit(line.item))+'</small>').join('');
    const caption=(key,fallback)=>standardLabel(row,key,fallback,true);
    const heads=[caption('item_code',tr('الصنف')),caption('warehouse',tr('المستودع')),tr('وحدة المخزون'),
      caption('qty',accepted(p)),caption('rate',tr('سعر الوحدة')),
      tr('الكمية المفوترة'),tr('المرتجع'),tr('المتبقي للفوترة'),...(p?[tr('الكمية المرفوضة'),tr('مرتجع المرفوضات')]:[])];
    const ready=!row.cancelled && row.status!=='draft';
    const tagged=row.lines.some(line=>line.inventoryDimensions);
    if (exporting) return csv(kind(p)+'-'+row.code,
      [tr('رقم المستند'),tr('التاريخ'),party(p),tr('الحالة'),tr('رمز الصنف'),...heads,tr('المرجع'),tr('التتبع'),
        ...(p?[tr('مستودع مرفوضات'),tr('مرجع المرفوضات'),tr('تتبع المرفوضات')]:[]),...(tagged?[tr('أبعاد المخزون')]:[]),
        ...(matched?[tr('فواتير الأمر')]:[]),tr('العملة'),tr('سعر الصرف'),tr('مرجع سعر الصرف'),tr('نموذج شروط الدفع')],
      row.lines.map(l=>[row.code,row.date,row.party,status()[row.status],l.item,itemName(l.item),locName(l.location),unit(l.item),
        l.qty,l.price,l.billed ?? '0',l.returned ?? '0',ready?due(l)/1000:'',
        ...(p?[l.rejectedQty ?? '0',l.rejectedReturned ?? '0']:[]),l.ref,trackingLabel(l.tracking),
        ...(p?[l.rejectedLocation,l.rejectedRef,trackingLabel(l.rejectedTracking)]:[]),...(tagged?[dimensionText(ui,l)]:[]),
        ...(matched?[(l.prebilled ?? []).map(a=>tr('الفاتورة')+' '+a.ref+' · '+a.qty).join(' / ')]:[]),
        row.currency || model.state.baseCurrency,row.fxRate || '1',row.invoiceRateRef || '',row.termRef || '']));
    const body=table(heads,row.lines.map(l=>[
      E(itemName(l.item))+dimensionLabel(l)+'<small>'+E(trackingLabel(l.tracking))+'</small>'+
        (ready && l.ref?'<small class="stock-fulfil-check">'+quality(l).detail+'</small>':''),
      E(locName(l.location))+'<small>'+movement(l.ref,row.date,row.cancelled)+'</small>',
      E(unit(l.item)),Q(units(l.qty)),E(l.price),Q(units(l.billed))+prior(l),Q(units(l.returned)),ready?Q(due(l)):'—',
      ...(p?[l.rejectedQty?Q(units(l.rejectedQty))+'<small>'+E(locName(l.rejectedLocation))+' · '+
        movement(l.rejectedRef,row.date,row.cancelled)+' '+E(trackingLabel(l.rejectedTracking))+'</small>':'—',Q(units(l.rejectedReturned))]:[]),
    ]),{mobileLabels:true});
    open(row.code,row.party,`<article class="stock-paper stock-fulfil-paper">
      <h2>${E(model.state.name)} · ${E(matched?movementTitle(p):newTitle(p))}</h2>
      <p>${standardText(ui,row,'name',row.code)} · ${standardText(ui,row,'posting_date',row.date)} · ${standardText(ui,row,p?'supplier':'customer',row.party)} · ${E(pricing.caption(row))} ${badge(row)}</p>
      ${row.priceList?'<p>'+E(tr('قائمة الأسعار'))+' · '+E(row.priceList)+'</p>':''}
      ${row.order?'<p>'+E(orderTitle(p))+' · '+E(row.order)+'</p>':''}
      ${matched && !row.cancelled?'<p class="caption">'+E(tr('تظهر مراجع فواتير الأمر تحت الكمية المفوترة لكل بند.'))+'</p>':''}
      ${row.futureActivity?`<p class="caption">${E(tr('انتقل إلى شهر آخر حركة لفتح إجراءات المستند.'))}</p>`:''}
      ${renderCustomFields(ui,row)}${body}<p>${standardText(ui,row,'remarks',row.note)} ${E(row.reason)}</p>${history(row,true,p)}${history(row,false,p)}
      <div class="actions">${actions(row,quality,true)}${btn(tr('طباعة'),'stock-print','','small','print')}
        ${button('export',tr('تصدير CSV'),row.code)}</div></article>`);
  }

  function readEntry(row) {
    const value=k=>part(row,k)?.value;
    const tracking=readTracking(row.querySelector('[data-accepted]'));
    const line={item:value('item'),location:value('location'),qty:value('qty'),price:value('price'),
      ...(row.priceRevision && units(value('qty')) && {priceRevision:row.priceRevision}),
      ...readDimensions(row),...(tracking.length && {tracking})};
    if (row.orderSource) {
      line.orderLine=Number(row.dataset.orderLine);
      if (row.orderSource.inventoryDimensions) line.inventoryDimensions=row.orderSource.inventoryDimensions;
    }
    if (units(value('rejectedQty'))) {
      const rejectedTracking=readTracking(row.querySelector('[data-rejected]'));
      Object.assign(line,{rejectedQty:value('rejectedQty'),rejectedLocation:value('rejectedLocation'),
        ...(rejectedTracking.length && {rejectedTracking})});
    }
    return line;
  }

  function editor(saved,p,order) {
    const type=p?'purchase':'sale';
    const available=order?.lines.flatMap((line,orderLine)=>units(line.remaining)>0?
      [{...line,orderLine,qty:line.remaining,rejectedQty:''}]:[]);
    const min=order?.history.at(-1)?.date ?? order?.date;
    const date=saved?.date ?? defaultDate(type);
    const payment=pricing.editor(type,saved,order?[order]:[]);
    const header=[{...tf('code',tr('رقم المستند'),saved?.code ?? newRef(p?'PR':'DN')),maxLength:50,readOnly:!!saved},
      {...df('date',tr('تاريخ الحركة'),date<min?min:date),min},
      {...tf('party',party(p),order?.party ?? saved?.party),full:true,
        ...(order?{readOnly:true}:{partyType:type,partyKey:sourceParty(saved)?.partyKey})},...payment.controls];
    const prebilled=available?.some(l=>units(l.awaitingQty)>0);
    const help=prebilled?tr('تُطابق الكميات تلقائيًا مع أقدم فواتير الأمر. يمكن فوترة الكمية الزائدة من الإشعار.'):
      p?tr('سجّل الكمية المقبولة. أضف المرفوضات في مستودع منفصل دون إدراجها في الفاتورة.'):
      tr('يُصرف المخزون عند اعتماد التسليم. لا تُنشأ ذمة العميل حتى الفوترة.');
    const extra=`${payment.links}<p class="caption">${E(help)}</p><div data-fulfil-lines></div>
      <div class="stock-fulfil-bar"><button type="button" class="btn small" data-fulfil-add>${E(tr('إضافة بند'))}</button>
      <strong data-fulfil-total aria-live="polite"></strong></div>${payment.scheduleSlot}${field({...noteField(),value:saved?.note ?? ''})}`;
    const link=order?` data-order="${E(order.code)}" data-order-version="${order.version}"`:'';
    open(prebilled?movementTitle(p):newTitle(p),order?orderTitle(p)+' · '+order.code:model.state.name,formHTML(prefix+'edit',header,extra,attrs(saved)+link));
    const form=document.getElementById(prefix+'edit');
    mountCustomFields(ui,form,'stock-'+kind(p),saved,order?[order]:[]);
    payment.mount(form);
    const host=form.querySelector('[data-fulfil-lines]');
    const addButton=form.querySelector('[data-fulfil-add]');
    const saveDraft=document.createElement('button');
    saveDraft.type='submit';
    saveDraft.dataset.draft='yes';
    saveDraft.className='btn';
    saveDraft.textContent=tr('حفظ مسودة');
    form.querySelector('button[type=submit]').after(saveDraft);
    const items=chooseItems().filter(([code])=>{
      const item=master(code);
      return !item?.disabled && (p?item?.isPurchaseItem:item?.isSalesItem)!==false;
    });
    const places=locations();
    const rejects=new Set(rows('warehouse').filter(r=>r.isRejected).map(r=>r.code));
    const defaultBin=settings().location || places.find(([code])=>!rejects.has(code))?.[0];
    let number=0;
    const missing=()=>available?.find(line=>!entryRows(form).some(r=>Number(r.dataset.orderLine)===line.orderLine));
    const refresh=()=>{
      const cards=entryRows(form);
      addButton.disabled=cards.length>=50 || !!order && !missing();
      if (order) addButton.hidden=addButton.disabled;
      for (const [i,card] of cards.entries()) {
        card.querySelector('legend').textContent=order?tr('البند')+' '+F(Number(card.dataset.orderLine)+1)+
          ' · '+tr('المتبقي')+' '+Q(units(card.orderSource.remaining))+' '+unit(card.orderSource.item):tr('البند')+' '+F(i+1);
        if (units(card.orderSource?.awaitingQty)>0)
          card.querySelector('legend').textContent+=' · '+tr('مفوتر مسبقًا')+' '+Q(units(card.orderSource.awaitingQty));
        card.querySelector('[data-remove]').disabled=cards.length===1;
      }
      payment.preview(form,form.querySelector('[data-fulfil-total]'),
        cards.map(row=>({qty:part(row,'qty').value,price:part(row,'price').value})));
    };
    function append(line={}) {
      if (host.childElementCount>=50) return;
      const index=number++;
      const card=document.createElement('fieldset');
      card.dataset.fulfilLine='';
      card.className='stock-fulfil-line';
      const itemKey='item_'+index,locationKey='location_'+index;
      const source=order?.lines[line.orderLine];
      if (source) {
        card.orderSource=source;
        card.dataset.orderLine=String(line.orderLine);
        line={...line,item:source.item,location:source.location,price:source.price};
      }
      const controls=[sf(itemKey,tr('الصنف'),items,line.item),
        sf(locationKey,tr('المستودع'),places,line.location ?? defaultBin),
        nf('qty_'+index,accepted(p),line.qty,'0.001','0.001'),rate('price_'+index,line.price)];
      if (source) {
        controls[0].disabled=controls[1].disabled=true;
        controls[2].max=source.remaining;
        controls[3].readOnly=true;
      }
      const rejectsFields=p?`<div class="stock-fulfil-grid rejected-fields">
        ${field({...nf('rejectedQty_'+index,tr('الكمية المرفوضة'),line.rejectedQty ?? '','0.001'),required:false})}
        ${field(sf('rejectedLocation_'+index,tr('مستودع مرفوضات'),places,line.rejectedLocation))}
      </div><div data-rejected data-track-type="stock_receipt"></div>`:'';
      card.innerHTML=`<legend></legend><div data-accepted data-track-type="${p?'stock_receipt':'stock_issue'}">
        <div class="stock-fulfil-grid">${controls.map(field).join('')}</div><small class="caption" data-price-source></small></div>
        ${source?dimensionLabel(source):dimensionFields(ui,line,index,false,true)}
        ${rejectsFields}<button type="button" class="btn small ghost danger" data-remove>${E(tr('حذف البند'))}</button>`;
      host.append(card);
      mountCustomItem(form,card,index,{source:order,sourceIndex:line.orderLine,values:line.customItem});
      const item=part(card,'item'),loc=part(card,'location'),q=part(card,'qty'),price=part(card,'price');
      const good=card.querySelector('[data-accepted]'),bad=card.querySelector('[data-rejected]');
      const badQty=part(card,'rejectedQty'),badLoc=part(card,'rejectedLocation');
      card.querySelector('[data-remove]').onclick=()=>{card.remove();refresh();};
      let automatic=!line.price || line.price==='0' || !!line.priceRevision && line.priceRevision!=='manual';
      const quote=(reset=false,initial=false)=>{
        if (order) return;
        if (reset) automatic=true;
        const offer=payment.quote({item:item.value,qty:q.value,
          party:form.partyPicker?.selected()?.party ?? form.elements.party.value});
        if (initial && automatic && line.priceRevision && line.priceRevision!==offer?.revision) {
          card.priceRevision=line.priceRevision;
          card.querySelector('[data-price-source]').textContent=tr('تغيّر سعر القائمة. حدّث الفاتورة وراجع السعر قبل الترحيل.');
          return;
        }
        if (automatic) price.value=offer?.rate ?? '';
        card.priceRevision=automatic?offer?.revision:form.elements.priceList?.value && 'manual';
        card.querySelector('[data-price-source]').textContent=offer?offer.list+' · '+offer.rate+' '+offer.currency:'';
      };
      price.addEventListener('input',()=>{automatic=false;card.priceRevision=form.elements.priceList?.value && 'manual';});
      item.addEventListener('change',()=>{automatic=true;quote();refresh();});
      card.quote=quote;
      function sync() {
        const step=master(item.value)?.wholeUnit || master(item.value)?.hasSerialNo?'1':'0.001';
        q.step=step;
        q.min=p?'0':step;
        if (!p) return;
        badQty.step=step;
        if (source) badQty.max=String(Math.max(0,units(source.remaining)-units(q.value))/1000);
        badQty.setCustomValidity('');
        const has=units(badQty.value)>0;
        const onlyRejected=units(q.value)===0 && q.value!=='';
        badQty.required=onlyRejected;
        badQty.min=onlyRejected?step:'0';
        price.disabled=onlyRejected;
        price.required=!onlyRejected;
        badLoc.required=has;
        bad.hidden=badLoc.disabled=badLoc.closest('.field').hidden=!has;
        for (const option of badLoc.options) option.disabled=!!option.value && option.value===loc.value;
        if (badLoc.value===loc.value) badLoc.value='';
        if (has && !badLoc.value) badLoc.value=places.find(([key])=>rejects.has(key) && key!==loc.value)?.[0] ?? '';
        bad.dataset.trackSource=badLoc.value;
        bad.dataset.trackQty=badQty.value;
        if (has) bad.trackingEditor?.();
      }
      card.sync=sync;
      sync();
      quote(false,true);
      tracker(good,()=>price.disabled?'':item.value,line.tracking);
      if (p) tracker(bad,()=>item.value,line.rejectedTracking);
      card.addEventListener('input',e=>{
        if ([item,loc,badLoc,badQty].includes(e.target)) sync();
        if (e.target===q) {
          const previous=price.disabled;
          sync();
          if (previous!==price.disabled) good.trackingEditor?.();
          quote();
        }
      });
    }
    function fill(lines) {
      host.replaceChildren();
      number=0;
      lines.forEach(append);
      refresh();
    }
    form.restoreLines=prior=>fill(entryRows(prior).map(card=>({...readEntry(card),customItem:card.customItemValues?.()})));
    addButton.onclick=()=>{append(missing());refresh();};
    form.addEventListener('input',e=>{
      if (['date','party','currency','invoiceRateRef','priceList'].includes(e.target.name))
        for (const card of entryRows(form)) card.quote(['currency','priceList'].includes(e.target.name));
      refresh();
    });
    form.addEventListener('draft-restored',()=>{
      for (const card of entryRows(form)) {
        card.sync();
        for (const group of card.querySelectorAll('[data-track-type]')) group.trackingEditor?.();
      }
      refresh();
    });
    trackDate(form);
    fill(saved?.lines ?? available ?? [{}]);
  }

  function lineAction(card,billing) {
    const result={index:Number(card.dataset.fulfilPick),qty:part(card,'qty').value};
    if (billing) {
      result.price=part(card,'price').value;
      const rate=part(card,'taxRate').value;
      if (rate!=='') result.taxRate=rate;
    } else {
      if (card.dataset.rejected==='yes') result.rejected=true;
      const tracking=readTracking(card);
      if (tracking.length) result.tracking=tracking;
    }
    return result;
  }

  // Use the invoice editor's per-line rounding and tax rules for the subset
  // selected now. A zero overrides the rate. A blank follows defaults.
  function preview(form,notes,purchase,sources,payment) {
    const [row]=notes;
    const type=purchase?'purchase':'sale';
    const partyKey=notes.map(sourceParty).find(b=>b && !b.voided && b.party===row.party)?.partyKey;
    const event={type,date:form.elements.date.value,party:row.party,partyKey,...tradeTerms(form)};
    event.lines=picked(form).map(card=>{
      const entry=lineAction(card,true);
      const {item,location}=notes[Number(card.dataset.sourceIndex)].lines[entry.index];
      const line={...entry,item,location,...(!purchase && {product:'item'})};
      if (entry.taxRate!==undefined) return {...line,manualTax:'yes'};
      const match=invoiceTax(sources,event,line);
      return {...line,taxRate:match?.percent ?? '0',taxTemplate:match?.template};
    });
    const totals=draftTotals(model.state,event);
    const output=form.querySelector('[data-fulfil-total]');
    payment.preview(form,output,totals);
  }

  // Direct billing and billing of posted movements share the same tax
  // preview. The available quantity and the owner of the invoice differ.
  function process(row,p,action,notes=[row],minimum=row.date) {
    const billing=action==='bill';
    const direct=isTradeOrder(row.kind);
    const availableQty=direct?line=>units(line.directAvailable):due;
    const day=defaultDate('stock');
    const combined=notes.length>1;
    const min=notes.reduce((d,n)=>n.date>d?n.date:d,minimum);
    const header=[{...tf('ref',billing?tr('رقم الفاتورة'):tr('رقم المرتجع'),newRef(billing?(p?'PI':'SI'):'RET')),maxLength:50},
      {...df('date',tr('تاريخ الحركة'),day<min?min:day),min}];
    const payment=billing && pricing.editor(p?'purchase':'sale',null,notes,true);
    if (billing) header.push(...payment.controls,df('dueDate',tr('تاريخ الاستحقاق'),'',false));
    if (billing && p) header.push({...tf('supplierBill',tr('رقم فاتورة المورد'),'',false),maxLength:80},
      df('billDate',tr('تاريخ فاتورة المورد'),'',false));
    const options=[];
    const quality=!direct && qualityLookup(p);
    const pending=[];
    for (const [sourceIndex,note] of notes.entries()) for (const [index,line] of note.lines.entries()) {
      if (billing && quality && due(line)>0 && quality(line).blocked) {
        pending.push((combined?E(note.code)+' · ':'')+E(itemName(line.item))+' · '+E(locName(line.location)));
        continue;
      }
      if (availableQty(line)>0) options.push({sourceIndex,index,line,rejected:false});
      if (!billing && p && due(line,true)>0) options.push({sourceIndex,index,line,rejected:true});
    }
    if (!options.length) return;
    const entries=options.map(({sourceIndex,index,line,rejected},i)=>{
      const source=notes[sourceIndex];
      const section=combined && options[i-1]?.sourceIndex!==sourceIndex?
        `<h3 class="stock-fulfil-source">${E(source.code)}<small>${E(source.date)}</small></h3>`:'';
      const location=rejected?line.rejectedLocation:line.location;
      const available=availableQty(line,rejected);
      const label=(direct?E(tr('البند'))+' '+F(index+1)+' · ':'')+E(itemName(line.item))+' · '+E(locName(location))+
        (rejected?' · '+E(tr('مرفوض')):'')+(direct && line.dueDate?' · '+E(line.dueDate):'');
      const step=master(line.item)?.wholeUnit || master(line.item)?.hasSerialNo?'1':'0.001';
      const fields=[{...nf('qty_'+i,tr('الكمية'),billing?available/1000:'',step,step),max:available/1000}];
      if (billing) fields.push({...rate('price_'+i,line.price),readOnly:direct || !!source.order},
        {...nf('taxRate_'+i,tr('ضريبة القيمة المضافة (%)'),'','0.01'),max:100,required:false});
      const trace=!billing && trackingLabel(rejected?line.rejectedTracking:line.tracking);
      return `${section}<section class="stock-fulfil-line" data-fulfil-pick="${index}" data-source-index="${sourceIndex}" data-rejected="${rejected?'yes':'no'}"
        data-track-source="${E(location)}" data-track-type="return_item">
        <label class="stock-fulfil-choice"><input name="pick_${i}" type="checkbox" ${billing || i===0?'checked':''}>
          <b>${label}${dimensionLabel(line)}</b><span>${E(tr('المتبقي'))} ${Q(available)} ${E(unit(line.item))}</span></label>
        ${trace?`<small>${E(tr('التتبع'))} · ${E(trace)}</small>`:''}
        <div class="stock-fulfil-grid">${fields.map(field).join('')}</div>
      </section>`;
    }).join('');
    const hint=direct?tr('تُسجّل الفاتورة والذمة الآن. تتغير كمية المخزون عند اعتماد الإشعار المرتبط بالأمر.'):
      billing?tr('اختر البنود والكميات المطلوب فوترتها. تُسجل الفاتورة دون تكرار حركة المخزون.'):
      tr('أدخل الكميات المرتجعة من الرصيد غير المفوتر أو المرفوض وحدّد تتبّع الوحدات الأصلية.');
    const footer=billing?'<div class="stock-fulfil-bar"><strong data-fulfil-total aria-live="polite"></strong></div>'+payment.scheduleSlot:'';
    const waiting=pending.length?'<p class="caption">'+E(tr('بانتظار الفحص'))+' · '+pending.join('، ')+'</p>':'';
    const extra=`${billing?payment.links:''}<p class="caption">${E(hint)}</p>${waiting}${entries}${footer}${field(noteField())}`;
    const formId=direct?'stock-trade-bill':prefix+action;
    open(direct?directTitle(p):combined?combinedTitle():title(action),
      combined?row.party+' · '+F(notes.length)+' '+tr('إشعارات'):row.code+' · '+row.party,
      formHTML(formId,header,extra,attrs(row)+noteVersions(notes)));
    const form=document.getElementById(formId);
    if (billing) mountCustomFields(ui,form,p?'purchase':'sale',undefined,notes);
    if (billing) payment.mount(form);
    const cards=[...form.querySelectorAll('[data-fulfil-pick]')];
    // A linked note may change the order's available lines without changing
    // the order itself. Never restore draft quantities against different rows.
    if (direct) form.dataset.orderVersion=JSON.stringify(options.map(({index,line})=>[index,line.directAvailable]));
    const sources=billing && {...model.state,taxSources:invoiceTemplates(model.state)};
    for (const [i,card] of cards.entries()) {
      if (billing) {
        mountCustomItem(form,card,i,{source:notes[options[i].sourceIndex],sourceIndex:options[i].index});
        part(card,'taxRate').placeholder=tr('تلقائي');
      }
      else tracker(card,()=>options[i].line.item);
    }
    function update() {
      cards.forEach(card=>{
        const selected=card.querySelector('input[type=checkbox]').checked;
        for (const control of card.querySelectorAll('.stock-fulfil-grid input')) control.disabled=!selected;
        const custom=card.querySelector('[data-custom-item]');
        if (custom) custom.hidden=!selected;
        const tracking=card.querySelector('.stock-tracking');
        if (tracking) tracking.hidden=!selected;
      });
      if (billing) preview(form,notes,p,sources,payment);
    }
    form.restoreLines=previous=>{
      const prior=[...previous.querySelectorAll('[data-fulfil-pick]')];
      cards.forEach((card,i)=>card.trackingEditor?.(readTracking(prior[i])));
    };
    trackDate(form);
    form.addEventListener('input',update);
    form.addEventListener('draft-restored',update);
    update();
  }

  function dialog(name,value) {
    if (!finance()) return;
    const action=name.slice(prefix.length),p=isPurchase();
    if (action==='consolidate') {
      const byCode=new Map(rows(kind(p)).map(r=>[r.code,r]));
      const notes=JSON.parse(value).map(id=>byCode.get(id));
      const quality=qualityLookup(p);
      if (notes.length<2 || notes.some(note=>!canBill(note,quality) || groupKey(note)!==groupKey(notes[0])))
        return ui.widgets.toast(combineHint(),true);
      if (notes.length>50) return ui.widgets.toast(tr('لا يمكن أن تتجاوز الفاتورة 50 بندًا.'),true);
      return process(notes[0],p,'bill',notes);
    }
    const [id,ref]=['cancel-bill','cancel-return'].includes(action)?JSON.parse(value):[value];
    const row=rows(kind(p)).find(r=>r.code===id);
    if (action==='from-order' || action==='edit' && row?.order && row.status==='draft') {
      const saved=action==='edit'?row:null;
      const order=rows(orderPath(p)).find(o=>o.code===(saved?.order ?? id));
      if (!openOrder(order) || order.futureActivity || !order.version)
        return ui.widgets.toast(tr('الأمر غير متاح للتنفيذ. راجع حالته وتاريخ آخر حركة.'),true);
      return editor(saved,p,order);
    }
    if (action==='edit' && (!id || row?.status==='draft')) return editor(row,p);
    if (!row) return;
    if (action==='view' || action==='export') return detail(row,p,action==='export');
    if (row.futureActivity || ['cancel','return','cancel-return'].includes(action) && linkedOrder(row)?.status==='closed') return;
    if (action==='bill' || action==='return') return process(row,p,action);
    if (['cancel','cancel-bill','cancel-return'].includes(action)) {
      const name=action==='cancel'?tr('إلغاء المستند'):action==='cancel-bill'?tr('إلغاء الفاتورة'):tr('إلغاء المرتجع');
      const doc=action==='cancel-bill' && row.invoices.find(b=>!b.cancelled && b.ref===ref);
      const notes=doc?linkedNotes(row,doc,p):[row];
      if (locked(notes)) return;
      const warning=notes.length>1?
        `<p class="stock-fulfil-hint">${E(tr('تُلغى الفاتورة كاملة وتُعاد الكميات المتاحة للفوترة إلى جميع الإشعارات المرتبطة.'))}
          <b>${notes.map(n=>E(n.code)).join(' · ')}</b></p>`:'';
      open(name,[row.code,row.party,ref].filter(Boolean).join(' · '),
        formHTML(prefix+action,[{...tf('reason',tr('سبب الإلغاء')),full:true}],warning,attrs(row)+noteVersions(notes)+` data-ref="${E(ref)}"`));
    }
  }

  async function submit(form,raw,submitter) {
    if (!finance() || form.dataset.stale) return;
    const action=form.id.slice(prefix.length);
    const additional=form.dataset.additional && JSON.parse(form.dataset.additional);
    const save=values=>ui.stock.save({kind:'stock-'+kind(isPurchase()),code:form.dataset.original || raw.code,
      version:Number(form.dataset.version),values:applyStandardFields(form,{...values,...readCustomFields(form),...(additional && {additional})})});
    if (action==='edit') {
      form.partyPicker?.prepare(raw);
      const lines=entryRows(form).map(readEntry);
      const order=form.dataset.order && rows(orderPath(isPurchase())).find(o=>o.code===form.dataset.order);
      if (order) raw.partyRef=order.partyRef;
      return save({action:submitter?.dataset.draft?'draft':'submit',date:raw.date,party:raw.party,
        ...tradeTerms(form),...(raw.partyRef && {partyRef:raw.partyRef}),note:raw.note,lines,
        ...(form.dataset.order && {order:form.dataset.order,orderVersion:Number(form.dataset.orderVersion)})});
    }
    if (action==='bill' || action==='return') {
      const selected=picked(form);
      if (action==='bill' && selected.length>50) throw Error(tr('لا يمكن أن تتجاوز الفاتورة 50 بندًا.'));
      const lines=[];
      for (const note of additional ?? []) note.lines=[];
      for (const card of selected) {
        const index=Number(card.dataset.sourceIndex);
        const group=index?additional[index-1].lines:lines;
        group.push(lineAction(card,action==='bill'));
      }
      if (additional && (!lines.length || additional.some(n=>!n.lines.length)))
        throw Error(tr('اختر بندًا واحدًا على الأقل من كل إشعار.'));
      if (!lines.length) throw Error(tr('اختر بندًا واحدًا على الأقل.'));
      return save({action,date:raw.date,ref:raw.ref,note:raw.note,lines,...(action==='bill' && tradeTerms(form)),
        ...(!raw.termRef && raw.dueDate && {dueDate:raw.dueDate}),
        ...(raw.supplierBill && {supplierBill:raw.supplierBill})});
    }
    return save({action,reason:raw.reason,...(form.dataset.ref && {ref:form.dataset.ref})});
  }
  return {create,register,dialog,submit,status,directTitle,
    billOrder:(order,p,min)=>process(order,p,'bill',[order],min),
    directLines:form=>{
      const lines=picked(form).map(card=>{
        const {index,qty,taxRate}=lineAction(card,true);
        return {index,qty,...(taxRate!==undefined && {taxRate})};
      });
      if (!lines.length) throw Error(tr('اختر بندًا واحدًا على الأقل.'));
      return lines;
    },
    noteActions:p=>{
      const quality=qualityLookup(p);
      return row=>actions(row,quality);
    },
    restore:(form,previous)=>form.restoreLines?.(previous),
    action:(name,value)=>{
      if (name===prefix+'export') return dialog(name,value);
      if (name===prefix+'consolidate') {
        const selected=[...document.querySelectorAll('.stock-workspace [data-fulfil-select]:checked')];
        value=JSON.stringify(selected.map(input=>input.value));
      }
      return ui.dialogs.openDialog(name,value);
    }};
}
