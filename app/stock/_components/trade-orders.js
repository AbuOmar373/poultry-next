import {applyStandardFields,mountCustomFields,mountCustomItem,readCustomFields,renderCustomFields,standardLabel,standardText} from './custom-fields.js';
import {stockControls} from './shared.js';
import {dimensionFields,dimensionText,readDimensions} from './dimension-fields.js';
import {invoiceLink} from './fulfilments.js';
import {tradeAmount,tradeFinance,tradeTerms} from './trade-finance.js';
import {activePurchaseHolds} from '../../accounts/_components/parties/matching.js';
import {minorUnits} from '../../../public/invoice-currency.js';
import {openOrder as open} from '../../../public/stock-trade-orders.js';
import {currencyPrecision} from '../../../public/base-currency.js';

const prefix='stock-trade-';
const units=n=>minorUnits(n,3) ?? 0;
const mutable=r=>!r.futureActivity && !!r.version;
const canBill=r=>mutable(r) && open(r) && r.lines.some(l=>units(l.directAvailable)>0);
const pendingMovement=r=>r.lines.some(l=>units(l.awaitingQty)>0);
const matchedRefs=note=>[...new Set(note.lines.flatMap(l=>(l.prebilled ?? []).map(b=>b.ref)))];
const cards=form=>[...form.querySelectorAll('[data-trade-line]')];
const read=card=>({...Object.fromEntries(['item','location','qty','price'].map(k=>[k,card.tradeField(k).value])),
  ...(card.tradeField('dueDate').value && {dueDate:card.tradeField('dueDate').value}),
  ...readDimensions(card),...(card.automatic && card.priceRevision && {priceRevision:card.priceRevision}),
  ...(!card.automatic && card.tradeField('price').form.elements.priceList?.value && {priceRevision:'manual'})});
const tableOptions={mobileLabels:true};

export function createTradeOrders(ui,fulfilments) {
  const {model,widgets,fields,permissions:{finance},format:{E,F,Q},i18n:{tr}}=ui;
  const {header,panel,btn,table,list,pill,itemName,locName,csv}=widgets;
  const {field,tf,df,sf,nf,flag,noteField,newRef,formHTML,defaultDate}=fields;
  const {rows,filters,matches,locations,chooseItems,attrs,asOf,settings}=stockControls(ui);
  const view=()=>ui.stock.active();
  const purchase=()=>view()==='purchase-order';
  const target=()=>purchase()?'purchase-receipt':'delivery-note';
  const party=()=>purchase()?tr('المورد'):tr('العميل');
  const title=()=>purchase()?tr('أوامر الشراء'):tr('أوامر البيع');
  const create=()=>purchase()?tr('أمر شراء جديد'):tr('أمر بيع جديد');
  const newNote=()=>purchase()?tr('استلام المشتريات'):tr('إشعار التسليم');
  const dueLabel=()=>purchase()?tr('موعد الاستلام'):tr('موعد التسليم');
  const actual=()=>purchase()?tr('صافي المستلم'):tr('صافي المسلّم');
  const status=()=>({draft:tr('مسودة'),submitted:tr('معتمد'),partial:tr('منفّذ جزئيًا'),'to-bill':tr('بانتظار الفوترة'),
    completed:tr('مكتمل'),stopped:tr('متوقف'),closed:tr('مغلق'),cancelled:tr('ملغاة')});
  const labels=()=>({draft:tr('حفظ مسودة'),submit:tr('اعتماد المستند'),reserve:tr('حجز المخزون'),release:tr('تحرير الحجز'),
    stop:tr('إيقاف'),resume:tr('استئناف'),close:tr('إقفال الأمر'),cancel:tr('إلغاء الأمر'),
    bill:fulfilments.directTitle(purchase()),'cancel-bill':tr('إلغاء الفاتورة')});
  const badge=r=>pill(status()[r.status],r.status==='completed'?'closed':open(r)?'open':'neutral');
  const button=(key,label,code='',style='small')=>btn(label,prefix+key,code,style);
  const print=()=>button('export',tr('تصدير CSV'))+btn(tr('طباعة'),'stock-print','','small','print');
  const pricing=tradeFinance(ui);
  const amount=(r,lines=r.lines)=>tradeAmount(lines,model.state,r.precision);
  const money=r=>pricing.money(r,amount(r),minorUnits(r.baseAmount,currencyPrecision(model.state)));
  const unit=item=>model.state.inventory.find(i=>i.code===item)?.unit ?? '';
  const due=(r,line)=>{
    const date=line.dueDate || r.dueDate;
    return open(r) && units(line.remaining)>0 && date<asOf()?pill(date,'bad'):E(date);
  };
  const details=r=>ui.stock.link(view(),r.code,{ref:r.code},'stock-text');
  const fulfil=r=>mutable(r) && open(r)?btn(newNote(),'stock-fulfil-from-order',r.code,'small primary'):'';
  const invoice=r=>canBill(r)?button('bill',fulfilments.directTitle(purchase()),r.code):'';
  const pendingLabel=()=>purchase()?tr('مفوتر بانتظار الاستلام'):tr('مفوتر بانتظار التسليم');
  const edit=r=>mutable(r) && r.status==='draft'?button('edit',tr('تعديل'),r.code):'';
  const notes=r=>rows(target()).filter(n=>n.order===r.code);
  const work=r=>purchase()?[]:rows('work-order').filter(o=>o.salesOrder===r.code && !o.cancelled && o.status!=='cancelled');

  function supplyPlans(row) {
    if (!purchase()) return [];
    return [...rows('work-order'),...rows('subcontract-order')].flatMap(order=>{
      if (order.cancelled || order.status==='draft') return [];
      const links=order.lines.flatMap(line=>(line.incoming ?? []).filter(source=>
        source.kind===row.kind && source.code===row.code));
      return links.length?[{order,links}]:[];
    });
  }

  function operations(row,linked,production) {
    if (!mutable(row)) return [];
    const plans=supplyPlans(row);
    const held=production.some(o=>!['completed','closed'].includes(o.status)) ||
      plans.some(p=>p.links.some(l=>units(l.qty)+units(l.offset)>units(row.lines[l.index].fulfilled)));
    const pending=linked.some(n=>n.status==='draft');
    const keys=[];
    if (open(row)) {
      if (!purchase()) keys.push(row.reserve?'release':'reserve');
      if (!held) keys.push('stop');
    }
    if (row.status==='stopped') keys.push('resume');
    if (['partial','stopped'].includes(row.status) && !held && !pending && !pendingMovement(row) &&
        row.lines.some(l=>units(l.fulfilled))) keys.push('close');
    if (['draft','submitted','stopped'].includes(row.status) && !production.length && !plans.length &&
        !linked.some(n=>!n.cancelled) && !row.directInvoices?.some(b=>!b.cancelled)) keys.push('cancel');
    return keys;
  }

  function cancellable(row,bill,posting) {
    return mutable(row) && !row.cancelled && row.status!=='closed' && bill && !bill.cancelled &&
      !bill.lines.some(l=>units(l.matchedQty)) && posting && posting.total===posting.balance &&
      bill.date>(model.state.closedThrough || '');
  }

  function invoices(row) {
    if (!row.directInvoices?.length) return '';
    const postings=new Map(model.state.invoices.map(b=>[b.ref,b]));
    const held=activePurchaseHolds(model.state);
    const body=table([tr('الفاتورة'),tr('التاريخ'),tr('البنود'),tr('الضريبة'),tr('الإجمالي'),tr('الرصيد المستحق'),tr('الإجراءات')],
      row.directInvoices.map(bill=>{
        const posting=!bill.cancelled && postings.get(bill.ref);
        const deadline=posting?.dueDate || bill.dueDate;
        const small=value=>value?'<small>'+E(value)+'</small>':'';
        const reference=invoiceLink(E,bill.ref,bill.date,bill.cancelled)+
          standardText(ui,bill,'bill_no',bill.supplierBill,tr('رقم فاتورة المورد'))+
          standardText(ui,bill,'remarks',bill.note)+renderCustomFields(ui,bill);
        const dates=E(bill.date)+small(bill.billDate && tr('تاريخ فاتورة المورد')+' · '+bill.billDate)+
          small(deadline && tr('تاريخ الاستحقاق')+' · '+deadline)+small(bill.actor);
        const lines=bill.lines.map((l,i)=>{
          const source=row.lines[l.index],tax=posting?.lines?.[i]?.taxRate ?? l.taxRate;
          const label=E(itemName(source.item))+' · '+E(locName(source.location))+' · '+Q(units(l.qty))+' '+E(source.unit)+
            ' × '+E(l.price)+(tax!=null?' · '+E(tax)+'%':'');
          return label+(bill.cancelled?'':'<small>'+E(tr('الكمية المطابقة'))+' · '+Q(units(l.matchedQty))+' / '+Q(units(l.qty))+'</small>');
        }).join('<br>');
        const tools=[];
        if (posting?.balance && mutable(row) && !held.has(bill.ref))
          tools.push(btn(purchase()?tr('سداد'):tr('قبض'),'settle',bill.ref,'small'));
        if (cancellable(row,bill,posting))
          tools.push(button('cancel-bill',tr('إلغاء الفاتورة'),JSON.stringify([row.code,bill.ref]),'small ghost danger'));
        const value=key=>posting?pricing.money(bill,(posting.foreign ?? posting)[key],posting[key]):'—';
        const balance=bill.cancelled?pill(tr('ملغاة'))+small(bill.reason):!posting?'—':
          posting.balance?value('balance'):pill(tr('مسددة'),'closed');
        return [reference,dates+pricing.invoiceInfo(bill,posting),lines,value('tax'),value('total'),balance,tools.join('') || '—'];
      }),tableOptions);
    return panel(tr('فواتير الأمر'),tr('تُطابق الكميات تلقائيًا مع أقدم فواتير الأمر. يمكن فوترة الكمية الزائدة من الإشعار.'),body);
  }

  function detail(row) {
    const linked=notes(row),production=work(row);
    const bills=new Set(rows('bom').filter(b=>!b.cancelled).map(b=>b.item));
    const ops=operations(row,linked,production).map(op=>button(op,labels()[op],row.code,op==='cancel'?'small danger':'small')).join('');
    const caption=(key,label,item=false)=>standardLabel(row,key,label,item);
    const deadline=purchase()?'schedule_date':'delivery_date';
    const facts=[[tr('الحالة'),badge(row)],[caption(purchase()?'supplier':'customer',party()),E(row.party)],
      [caption('transaction_date',tr('تاريخ الأمر')),E(row.date)],[caption(deadline,dueLabel()),E(row.dueDate)],
      [tr('قبل الضريبة'),money(row)],[tr('العملة'),E(pricing.caption(row))]];
    const plans=supplyPlans(row);
    if (plans.length) facts.push([tr('خطة الإنتاج'),plans.map(({order})=>ui.stock.link(
      order.kind==='stock-work-order'?'work-order':'subcontracting-order',order.code,{ref:order.code},'stock-text')).join(' · ')]);
    if (row.priceList) facts.push([tr('قائمة الأسعار'),E(row.priceList)]);
    if (row.note) facts.push([caption('remarks',tr('ملاحظة')),standardText(ui,row,'remarks',row.note,'',false)]);
    const manufacture=(line,index)=>{
      const orders=production.filter(o=>o.salesOrderLine===index);
      const links=orders.map(o=>ui.stock.link('work-order',o.code,{ref:o.code},'stock-text')).join(' · ');
      const launch=open(row) && mutable(row) && !row.reserve && units(line.remaining)>units(line.plannedQty) && bills.has(line.item);
      return (links?'<small>'+links+'</small>':'')+(launch?
        btn(tr('أمر تصنيع جديد'),'stock-production-from-sale',JSON.stringify([row.code,index]),'small'):'');
    };
    const lines=table([caption('item_code',tr('الصنف'),true),caption('warehouse',tr('المستودع'),true),
      caption(deadline,dueLabel(),true),caption('qty',tr('المطلوب'),true),actual(),tr('المرتجع'),purchase()?tr('المرفوض'):tr('المحجوز'),
      tr('المتبقي'),tr('المفوتر'),caption('rate',tr('سعر الوحدة'),true),tr('قبل الضريبة')],row.lines.map((l,i)=>[
      E(itemName(l.item))+'<small>'+E(l.item)+' · '+E(l.unit ?? unit(l.item))+'</small>'+(purchase()?'':manufacture(l,i)),
      E(locName(l.location))+(l.inventoryDimensions?'<small>'+E(dimensionText(ui,l))+'</small>':''),
      due(row,l),Q(units(l.qty)),Q(units(l.fulfilled)),Q(units(l.returned)),Q(units(purchase()?l.rejectedQty:l.reservedQty)),
      Q(units(l.remaining)),Q(units(l.billed))+(units(l.awaitingQty)>0?
        '<small>'+E(pendingLabel())+' · '+Q(units(l.awaitingQty))+'</small>':''),E(l.price),pricing.money(row,amount(row,[l]))]),tableOptions);
    const actions=fulfilments.noteActions(purchase()),statuses=fulfilments.status();
    const references=(entries,matched=[])=>(entries ?? []).filter(r=>!r.cancelled).map(r=>E(r.ref)).concat(matched.map(E)).join(' · ') || '—';
    const documents=linked.length?panel(newNote(),'',table([tr('المرجع'),tr('التاريخ'),tr('الحالة'),tr('الفواتير'),tr('المرتجعات'),tr('الإجراءات')],
      linked.map(n=>[ui.stock.link(target(),n.code,{ref:n.code},'stock-text'),E(n.date),E(statuses[n.status]),references(n.invoices,matchedRefs(n)),
        references(n.returns),btn(tr('التفاصيل'),'stock-fulfil-view',n.code,'small')+actions(n)]),tableOptions),ui.stock.link(target(),tr('جميع الإشعارات'),{order:row.code})):'';
    const history=table([tr('التاريخ'),tr('الإجراء'),tr('اسم المستخدم'),tr('السبب')],row.history.map(h=>
      [E(h.date),E(labels()[h.action] ?? h.action)+(h.ref?'<small>'+E(h.ref)+'</small>':''),E(h.actor),E(h.reason || '—')]),tableOptions);
    const message=!mutable(row)?tr('انتقل إلى شهر آخر حركة لفتح إجراءات المستند.'):'';
    return header(row.code,title()+' · '+model.state.name,ui.stock.link(view(),tr('رجوع'))+edit(row)+fulfil(row)+invoice(row)+print())+
      panel(tr('تفاصيل الأمر'),message,list(facts)+renderCustomFields(ui,row),ops)+panel(tr('البنود'),row.currency || model.state.baseCurrency,lines)+
      pricing.schedule(row,amount(row),null,true)+invoices(row)+documents+
      panel(tr('سجل الأمر'),'',history);
  }

  function download(records) {
    const safe=x=>typeof x==='string' && /^[\s\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(x)?"'"+x:x;
    return csv(view(),[tr('المرجع'),tr('تاريخ الأمر'),dueLabel(),dueLabel()+' · '+tr('البند'),party(),tr('الحالة'),tr('رمز الصنف'),tr('الصنف'),tr('الوحدة'),
      tr('المستودع'),tr('أبعاد المخزون'),tr('المطلوب'),actual(),tr('المرتجع'),purchase()?tr('المرفوض'):tr('المحجوز'),tr('المتبقي'),
      tr('المفوتر'),pendingLabel(),tr('سعر الوحدة'),tr('العملة'),tr('سعر الصرف'),tr('مرجع سعر الصرف'),tr('نموذج شروط الدفع')],
      records.flatMap(r=>r.lines.map(l=>[r.code,r.date,r.dueDate,l.dueDate || r.dueDate,r.party,
        status()[r.status],l.item,itemName(l.item),l.unit ?? unit(l.item),locName(l.location),dimensionText(ui,l),l.qty,l.fulfilled,l.returned,
        purchase()?l.rejectedQty:l.reservedQty,l.remaining,l.billed,l.awaitingQty ?? '0',l.price,r.currency || model.state.baseCurrency,
        r.fxRate || '1',r.invoiceRateRef || '',r.termRef || ''].map(safe))));
  }

  function render(path,params,exporting=false) {
    if (!finance()) return '';
    const data=rows(path),ref=params.get('ref');
    if (ref) {
      const selected=data.find(r=>r.code===ref);
      if (selected) return exporting?download([selected]):'<div class="stock-trade">'+detail(selected)+'</div>';
    }
    const selected=data.filter(r=>{
      const refs=r.directInvoices?.map(b=>[b.ref,b.supplierBill].join(' ')).join(' ');
      return (!ref || r.code===ref) && (!params.get('status') || params.get('status')===r.status) &&
        (!params.get('supplier') || params.get('supplier')===r.party) && r.lines.some(l=>
          (!params.get('item') || l.item===params.get('item')) && (!params.get('location') || l.location===params.get('location')) &&
          matches(params,r.code,r.party,r.note,refs,l.item,itemName(l.item),locName(l.location),dimensionText(ui,l)));
    })
      .sort((a,b)=>b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
    if (exporting) return download(selected);
    const parties=[...new Set(data.map(r=>r.party))].sort().map(p=>[p,p]);
    const register=table([tr('المرجع'),party(),dueLabel(),tr('الصنف'),tr('المتبقي'),tr('قبل الضريبة'),tr('الحالة'),tr('الإجراءات')],
      selected.map(r=>[details(r)+'<small>'+E(r.date)+'</small>',E(r.party),r.lines.map(l=>due(r,l)).join('<br>'),
        r.lines.map(l=>E(itemName(l.item))).join('<br>'),r.lines.map(l=>Q(units(l.remaining))+' '+E(l.unit ?? unit(l.item))).join('<br>'),
        money(r),badge(r),edit(r)+fulfil(r)+invoice(r)]),{...tableOptions,empty:tr('لا توجد أوامر مطابقة'),hint:create()});
    return '<div class="stock-trade">'+header(title(),model.state.name+' · '+model.month,
      button('edit',create(),'','primary')+ui.stock.link(target(),newNote())+
      (ui.permissions.owner()?ui.stock.link('custom-fields',tr('تخصيص النماذج'),{type:'stock-'+view()}):'')+(selected.length?print():''))+
      filters(params,status(),[sf('supplier',party(),parties,params.get('supplier'),false),
        sf('item',tr('الصنف'),chooseItems(),params.get('item'),false),sf('location',tr('المستودع'),locations(),params.get('location'),false)])+
      panel(title()+' · '+F(selected.length),tr('العملة الأساسية')+' · '+model.state.baseCurrency,register)+'</div>';
  }

  function editor(saved) {
    const p=purchase(),type=p?'purchase':'sale',id=prefix+'edit';
    const sourceParty=saved?.partyRef && model.state.invoices?.find(r=>r.ref===saved.partyRef);
    const day=saved?.date ?? defaultDate(type);
    const payment=pricing.editor(type,saved);
    const main=[{...tf('code',tr('رقم المستند'),saved?.code ?? newRef(p?'PO':'SO')),maxLength:50,readOnly:!!saved},
      {...tf('party',party(),saved?.party),partyType:type,partyKey:sourceParty?.partyKey},
      df('date',tr('تاريخ الأمر'),day),{...df('dueDate',dueLabel(),saved?.dueDate ?? day),min:day},...payment.controls];
    if (!p) main.push({...flag('reserve',tr('حجز المخزون عند الاعتماد'),saved?.reserve?'yes':'no'),full:true});
    const extra=`${payment.links}<div data-trade-lines></div><div class="stock-fulfil-bar">
      <button type="button" data-trade-add class="btn small">${E(tr('إضافة بند'))}</button>
      <strong data-trade-total aria-live="polite"></strong></div>${payment.scheduleSlot}${field({...noteField(),value:saved?.note ?? ''})}`;
    fields.dialog(saved?tr('تعديل')+' · '+saved.code:create(),model.state.name,formHTML(id,main,extra,attrs(saved)));
    const form=document.getElementById(id);
    mountCustomFields(ui,form,'stock-'+view(),saved);
    payment.mount(form);
    const host=form.querySelector('[data-trade-lines]'),add=form.querySelector('[data-trade-add]');
    const draft=document.createElement('button');
    draft.type='submit';
    draft.className='btn';
    draft.textContent=tr('حفظ مسودة');
    draft.dataset.draft='yes';
    form.querySelector('button[type=submit]').after(draft);
    const masters=new Map(model.state.items.map(m=>[m.code,m]));
    const items=chooseItems().filter(([code])=>{
      const m=masters.get(code);
      return !m?.disabled && m?.[p?'isPurchaseItem':'isSalesItem']!==false;
    });
    const rejects=new Set(rows('warehouse').filter(w=>w.isRejected || w.isGroup || w.disabled).map(w=>w.code));
    const sites=locations().filter(([code])=>!rejects.has(code));
    const site=sites.some(([code])=>code===settings().location)?settings().location:sites[0]?.[0];
    let number=0;
    function refresh() {
      const lines=cards(form);
      add.disabled=lines.length>=50;
      for (const [index,card] of lines.entries()) {
        card.querySelector('legend').textContent=tr('البند')+' '+F(index+1);
        card.querySelector('[data-remove]').disabled=lines.length===1;
        const date=card.tradeField('dueDate');
        date.min=form.elements.date.value;
        card.querySelector('[data-trade-due]').textContent=date.value?'':tr('تلقائي')+' · '+form.elements.dueDate.value;
      }
      payment.preview(form,form.querySelector('[data-trade-total]'),lines.map(read));
    }
    function append(line={}) {
      if (host.childElementCount>=50) return;
      const index=number++;
      const card=document.createElement('fieldset');
      card.className='stock-fulfil-line';
      card.dataset.tradeLine='';
      const controls=[sf('item_'+index,tr('الصنف'),items,line.item),
        sf('location_'+index,tr('المستودع'),sites,line.location ?? site),nf('qty_'+index,tr('الكمية'),line.qty,'0.001','0.001'),
        nf('price_'+index,tr('سعر الوحدة'),line.price,'0.0001','0.0001')];
      card.innerHTML=`<legend></legend><div class="stock-fulfil-grid">${controls.map(field).join('')}</div>
        <small data-trade-price class="caption"></small>
        <div class="stock-trade-due">${field(df('dueDate_'+index,dueLabel(),line.inheritedDue?'':line.dueDate ?? '',false))}
          <small data-trade-due class="caption"></small></div>${dimensionFields(ui,line,index,false,true)}
        <button type="button" class="btn small ghost danger" data-remove>${E(tr('حذف البند'))}</button>`;
      host.append(card);
      mountCustomItem(form,card,index,{values:line.customItem});
      card.tradeField=key=>card.querySelector('[name="'+key+'_'+index+'"]');
      const item=card.tradeField('item'),qty=card.tradeField('qty'),price=card.tradeField('price');
      card.automatic=line.automatic ?? (!line.price || !!line.priceRevision && line.priceRevision!=='manual');
      card.quote=(initial=false)=>{
        const master=masters.get(item.value);
        qty.step=qty.min=master?.wholeUnit || master?.hasSerialNo?'1':'0.001';
        const offer=payment.quote({item:item.value,qty:qty.value,
          party:form.partyPicker?.selected()?.party ?? form.elements.party.value});
        if (initial===true && card.automatic && line.priceRevision && line.priceRevision!==offer?.revision) {
          card.priceRevision=line.priceRevision;
          card.querySelector('[data-trade-price]').textContent=tr('تغيّر سعر القائمة. حدّث الفاتورة وراجع السعر قبل الترحيل.');
          return;
        }
        card.priceRevision=offer?.revision;
        if (card.automatic) price.value=offer?.rate ?? '';
        card.querySelector('[data-trade-price]').textContent=offer?offer.list+' · '+offer.rate+' '+offer.currency:'';
      };
      item.onchange=()=>{card.automatic=true;card.quote();refresh();};
      price.oninput=()=>{card.automatic=false;};
      qty.oninput=card.quote;
      card.querySelector('[data-remove]').onclick=()=>{card.remove();refresh();};
      card.quote(true);
    }
    function fill(lines) {
      host.replaceChildren();
      number=0;
      lines.forEach(append);
      refresh();
    }
    form.restoreLines=prior=>fill(cards(prior).map(card=>({...read(card),automatic:card.automatic,customItem:card.customItemValues?.()})));
    add.onclick=()=>{append();refresh();};
    function sync() {
      const {date,dueDate}=form.elements;
      if (dueDate.value===dueDate.min || dueDate.value<date.value) dueDate.value=date.value;
      dueDate.min=date.value;
      for (const card of cards(form)) card.quote();
      refresh();
    }
    form.addEventListener('input',e=>{
      if (['currency','priceList'].includes(e.target.name)) for (const card of cards(form)) card.automatic=true;
      if (['date','party','currency','invoiceRateRef','priceList'].includes(e.target.name)) sync();
      else refresh();
    });
    form.addEventListener('draft-restored',sync);
    fill(saved?.lines ?? [{}]);
  }

  function dialog(name,value) {
    if (!finance()) return;
    const op=name.slice(prefix.length);
    const [id,ref]=op==='cancel-bill'?JSON.parse(value):[value];
    const row=rows(view()).find(r=>r.code===id);
    if (op==='edit' && (!id || row?.status==='draft' && mutable(row))) return editor(row);
    if (!row) return;
    const linked=notes(row);
    const min=linked.filter(n=>!n.cancelled).flatMap(n=>[n,...n.invoices,...n.returns])
      .reduce((day,n)=>!n.cancelled && n.date>day?n.date:day,row.history.at(-1)?.date ?? row.date);
    if (op==='bill' && canBill(row)) return fulfilments.billOrder(row,purchase(),min);
    if (op==='cancel-bill') {
      const bill=row.directInvoices?.find(b=>b.ref===ref);
      const posting=model.state.invoices.find(b=>b.ref===ref);
      if (!cancellable(row,bill,posting)) return;
    } else if (!operations(row,linked,work(row)).includes(op)) return;
    const day=defaultDate('stock');
    const reason=['stop','close','cancel','cancel-bill'].includes(op);
    const hints={reserve:tr('سيُحجز كامل المتبقي من بنود الأمر.'),release:tr('سيُحرّر المخزون المحجوز لهذا الأمر.'),
      stop:tr('يتوقف التنفيذ وتُحرّر الحجوزات. يمكن استئناف الأمر لاحقًا.'),
      resume:tr('سيُستأنف تنفيذ الأمر دون إعادة الحجز تلقائيًا.'),
      'cancel-bill':tr('تُلغى الفاتورة كاملة وتتاح كمياتها للفوترة من الأمر مجددًا.'),
      close:tr('سيُقفل الأمر بالكمية المنجزة ولن يمكن تنفيذ الباقي.'),cancel:tr('سيُلغى الأمر وتُحرّر حجوزاته.')};
    fields.dialog(labels()[op],[row.code,row.party,ref].filter(Boolean).join(' · '),formHTML(name,[
      {...df('date',tr('تاريخ الحركة'),day<min?min:day),min},
      {...tf('reason',tr('السبب'),'',reason),type:'textarea',full:true},
    ],'<p class="caption">'+E(hints[op])+'</p>',attrs(row)+(ref?` data-ref="${E(ref)}"`:'')));
    document.getElementById(name).querySelector('button[type=submit]').textContent=labels()[op];
  }
  function submit(form,raw,submitter) {
    if (!finance() || form.dataset.stale) return;
    const save=values=>ui.stock.save({kind:'stock-'+view(),code:form.dataset.original || raw.code,
      version:Number(form.dataset.version),values:applyStandardFields(form,{...values,...readCustomFields(form)})});
    const action=form.id.slice(prefix.length);
    if (action==='bill') return save({action,date:raw.date,ref:raw.ref,note:raw.note,lines:fulfilments.directLines(form),
      ...tradeTerms(form),...(!raw.termRef && raw.dueDate && {dueDate:raw.dueDate}),...(raw.supplierBill && {supplierBill:raw.supplierBill})});
    if (action!=='edit') return save({action,date:raw.date,reason:raw.reason,...(action==='cancel-bill' && {ref:form.dataset.ref})});
    form.partyPicker?.prepare(raw);
    return save({action:submitter?.dataset.draft?'draft':'submit',date:raw.date,dueDate:raw.dueDate,party:raw.party,
      ...(raw.partyRef && {partyRef:raw.partyRef}),note:raw.note,...(!purchase() && {reserve:raw.reserve==='yes'}),
      ...tradeTerms(form),lines:cards(form).map(read)});
  }
  function action(name,value) {
    if (name===prefix+'export') return render(view(),new URLSearchParams(model.stockPath.split('?')[1]),true);
    return ui.dialogs.openDialog(name,value);
  }
  return {render,dialog,submit,action,restore:(form,previous)=>form.restoreLines?.(previous)};
}
