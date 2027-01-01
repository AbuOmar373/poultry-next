import { contractReturnEditor,contractReturnValues,contractReturnSlip } from './contract-returns.js';
import { stockControls } from './shared.js';
import { creditIndex,feeBalances,feeDialog,feePanel,submitFee } from './contract-refunds.js';
import { outputLabels } from './outputs.js';
import { mountTracking,readTracking } from './tracking.js';
import { currencyPrecision,currencyStep,moneyScale } from '../../../public/base-currency.js';
import { minorUnits } from '../../../public/invoice-currency.js';
import { productionDimensionFields,readDimensions,dimensionText } from './dimension-fields.js';
import { remainingRejected,openRework } from '../../../public/stock-contract-rejections.js';
import { splitQuantity,processed,outputSplit,estimatedLoss } from '../../../public/stock-production.js';
import { productOptions,mountProducts,additionalProducts } from './plan-products.js';
import { expandBom,assemblySequence } from '../../../public/stock-bom-parts.js';
import { sourcingPlan,contractorEnd,incomingReady } from '../../../public/stock-plan-sourcing.js';
import { assemblyStock } from '../../../public/stock-assembly-stock.js';
import { scheduleRoute } from '../../../public/stock-schedule.js';

const prefix='stock-production-';
const units=qty=>minorUnits(qty,3) ?? 0;
const decimal=n=>String(n/1000);
const flowing=r=>['submitted','in_progress'].includes(r.status);
const operations=r=>r.operations ?? [];
const latest=r=>operations(r).filter(o=>!o.cancelled).at(-1);
const balances=r=>{
  if (r.skipTransfer) {
    const remaining=units(r.qty)-processed(r);
    return {transfer:0,receive:remaining,return:0,pending:remaining};
  }
  const staged=units(r.transferred)-units(r.returned);
  return {pending:units(r.qty)-staged,transfer:units(r.qty)-staged,receive:staged-processed(r),return:staged-processed(r)};
};

// A BOM may describe a batch of several finished units. Don't silently
// round component quantities that the server would be unable to post.
function materialUnits(amount,output,basis) {
  const factor=BigInt(units(basis));
  const numerator=BigInt(units(amount))*BigInt(units(output));
  if (!factor || !numerator || numerator%factor || numerator/factor>BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(numerator/factor);
}

export function createProduction(ui) {
  const {model,fields,widgets,permissions:{finance},i18n:{tr},format:{E,F,M,Q,today}}=ui;
  const {header,panel,btn,table,list,pill,csv,itemName,locName,refText}=widgets;
  const {tf,df,sf,nf,flag,noteField,newRef,defaultDate,formHTML}=fields;
  const {rows,attrs,locations,chooseItems,filters,asOf,matches}=stockControls(ui);
  const external=()=>ui.stock.active()==='subcontracting-order';
  const kind=()=>external()?'stock-subcontract-order':'stock-work-order';
  const orders=()=>rows(external()?'subcontract-order':'work-order');
  const bills=()=>rows('bom').filter(b=>!b.cancelled);
  const routes=()=>rows('routing').filter(r=>!r.disabled);
  const find=code=>orders().find(r=>r.code===code);
  // A separately entered contract can share a code with a work order.
  // Resolve dependencies by plan before choosing the destination screen.
  const contracted=o=>o?.kind==='stock-subcontract-order';
  let snapshot,plans;
  function group(row) {
    if (snapshot!==model.state.stockRecords) {
      snapshot=model.state.stockRecords;
      plans=new Map();
      for (const o of snapshot) {
        if (o.kind!=='stock-work-order' && !(contracted(o) && o.rootOrder)) continue;
        const key=o.rootOrder || o.code;
        if (!plans.has(key)) plans.set(key,new Map());
        plans.get(key).set(o.code,o);
      }
    }
    return contracted(row) && !row.rootOrder?undefined:plans.get(row.rootOrder || row.code);
  }
  const orderLink=(code,isContract=false)=>ui.stock.link(isContract?'subcontracting-order':'work-order',code,{ref:code},'stock-text');
  const planLink=(r,code)=>orderLink(code,contracted(group(r)?.get(code)));
  const parents=r=>r.allocations?.map(a=>planLink(r,a.parent)+' × '+Q(units(a.qty))).join(' · ') ||
    (r.parentOrder?planLink(r,r.parentOrder):'—');
  const ready=r=>!r.childOrders?.length || r.childOrders.every(id=>{
    const child=group(r)?.get(id);
    return child?.status==='completed' && units(child.produced)>=units(child.requiredQty);
  });
  const title=()=>external()?tr('أوامر التعاقد من الباطن'):tr('أوامر التصنيع');
  const create=()=>external()?tr('أمر تعاقد جديد'):tr('أمر تصنيع جديد');
  const stage=()=>external()?tr('مستودع المورّد'):tr('مستودع الإنتاج تحت التشغيل');
  const stageName=r=>r.skipTransfer?tr('صرف مباشر من المصدر'):locName(r.wip);
  const cost=()=>external()?tr('أجرة المورّد للوحدة'):tr('تكلفة التشغيل للوحدة');
  const unit=id=>model.state.inventory.find(i=>i.code===id)?.unit ?? '';
  const button=(key,label,id='',style='small')=>btn(label,prefix+key,id,style);
  const tracking=(records=[])=>records.map(r=>[r.batch,Array.isArray(r.serials)?r.serials.join('، '):r.serials,r.qty]
    .filter(Boolean).join(' · ')).filter(Boolean).join(' / ');
  const statuses=()=>({draft:tr('مسودة'),submitted:tr('معتمد'),in_progress:tr('قيد التنفيذ'),
    completed:tr('مكتمل'),stopped:tr('موقوف'),closed:tr('مقفل'),cancelled:tr('ملغاة')});
  const labels=()=>({transfer:external()?tr('إرسال المواد للمورّد'):tr('نقل المواد للتصنيع'),
    receive:external()?tr('استلام من المورّد'):tr('إتمام التصنيع'),return:tr('إعادة المواد المتبقية'),
    'return-rejected':tr('إرجاع المرفوضات للمقاول'),'return-products':tr('إرجاع منتجات المقاول'),
    stop:tr('إيقاف الأمر'),resume:tr('استئناف الأمر'),close:tr('إقفال الأمر'),
    reserve:tr('حجز المواد'),release:tr('تحرير حجز المصدر'),
    cancel:tr('إلغاء الأمر'),reverse:tr('عكس آخر حركة')});
  const money=v=>M(minorUnits(v ?? '0',currencyPrecision(model.state)));
  function progress(r) {
    const done=processed(r)-units(r.pendingRejected),total=units(r.qty);
    return `<div class="stock-order-progress"><span>${Q(done)} / ${Q(total)} ${E(r.unit || unit(r.item))}</span>
      <progress aria-label="${E(tr('نسبة الإنجاز'))}" value="${done}" max="${total}"></progress>
      ${units(r.pendingRejected)?`<small>${E(tr('مرفوضات بانتظار الإرجاع'))} ${Q(units(r.pendingRejected))}</small>`:''}
      ${units(r.lossQty)?`<small>${E(tr('صافي الإنتاج'))} ${Q(units(r.produced))} · ${E(tr('فاقد التصنيع'))} ${Q(units(r.lossQty))}</small>`:''}</div>`;
  }
  const status=r=>pill(statuses()[r.status],['completed','closed'].includes(r.status)?'closed':flowing(r)?'open':'neutral');
  function actions(r,all) {
    if (r.futureActivity) return '';
    const buttons=[],amounts=balances(r),names=labels(),last=latest(r);
    if (r.status==='draft') buttons.push(button('edit',tr('تعديل'),r.code,'small primary'));
    if (flowing(r)) {
      const assembled=ready(r),supplied=incomingReady(r);
      if (!assembled) buttons.push(pill(tr('بانتظار التجميعات الفرعية'),'neutral'));
      if (!supplied) buttons.push(pill(tr('بانتظار التوريدات'),'neutral'));
      if (units(r.pendingRejected)) buttons.push(button('return-rejected',names['return-rejected'],r.code,'small primary'));
      for (const op of ['receive','transfer','return']) if ((assembled && supplied || op==='return') && amounts[op]>0 && (all || !buttons.length))
        buttons.push(button(op,names[op],r.code,buttons.length?'small':'small primary'));
      if (all && amounts.pending>0) {
        const command=r.reserve?'release':'reserve';
        buttons.push(button(command,names[command],r.code));
      }
      if (all) buttons.push(button('stop',names.stop,r.code));
    }
    if (contracted(r) && (flowing(r) || r.status==='completed') && units(r.produced) && (all || !buttons.length))
      buttons.push(button('return-products',names['return-products'],r.code));
    if (r.status==='stopped') buttons.push(button('resume',names.resume,r.code));
    if (all && !['closed','cancelled'].includes(r.status)) {
      if (!r.rootOrder && ['in_progress','stopped'].includes(r.status) && processed(r) && !amounts.return && !units(r.pendingRejected))
        buttons.push(button('close',names.close,r.code));
      if (!last && !r.rootOrder) buttons.push(button('cancel',names.cancel,r.code,'small danger'));
      else if (last && r.status!=='stopped') buttons.push(button('reverse',names.reverse,r.code,'small danger'));
    }
    return buttons.join('');
  }
  function register(params,download=false) {
    const filter=params.get('status');
    const credits=external() && creditIndex(model.state);
    const refundAmounts=r=>{
      const {total,collected,matched,open}=feeBalances(r,credits);
      return [total,collected,matched,open].map(n=>n/moneyScale(model.state));
    };
    const filtered=orders().filter(r=>(filter==='rejected'?units(r.pendingRejected)>0:!filter || r.status===filter) &&
      (!params.get('item') || r.item===params.get('item')) && (!params.get('location') ||
      [r.source,r.wip,r.target].includes(params.get('location')) ||
      operations(r).some(o=>o.rejectedLocation===params.get('location'))) &&
      matches(params,r.code,r.item,itemName(r.item),r.bom,r.supplier,r.note,stageName(r),r.parentOrder,r.rootOrder,...(r.parentOrders ?? []),
        ...operations(r).flatMap(o=>[o.ref,o.supplierBill,o.expenseRef,o.creditRef,o.rejectedRef,o.rejectionReason,o.receipt])))
      .sort((a,b)=>b.date.localeCompare(a.date)||b.code.localeCompare(a.code));
    const heads=[tr('المرجع'),tr('التاريخ'),tr('الصنف'),...(external()?[tr('المورّد')]:[]),stage(),tr('نهاية مخططة')];
    if (download) return csv(ui.stock.active()+'-'+asOf(),
      [...heads,tr('قائمة مواد'),tr('وحدة المخزون'),tr('المطلوب'),tr('المنقول'),tr('المُعاد'),tr('المنجز'),tr('صافي الإنتاج'),tr('فاقد التصنيع'),
        ...(external()?[tr('مرتجع المقبول'),tr('الكمية المرفوضة'),tr('إرجاع المرفوضات'),tr('مرفوضات بانتظار الإرجاع')]:[]),
        ...(external()?[tr('رصيد لدى المقاول'),tr('المحصّل من المقاول'),tr('المطابق مع الفواتير'),tr('رصيد الأجرة المتبقي')]:[]),
        tr('المخرجات الثانوية'),cost(),tr('الحالة')],
      filtered.map(r=>[r.code,r.date,itemName(r.item),...(external()?[r.supplier]:[]),stageName(r),r.plannedEnd,
        r.bom,r.unit,r.qty,r.transferred,r.returned,decimal(processed(r)-units(r.pendingRejected)),r.produced,r.lossQty ?? 0,
        ...(external()?[r.goodReturned ?? 0,r.rejectedQty ?? 0,r.rejectedReturned ?? 0,r.pendingRejected ?? 0]:[]),
        ...(external()?refundAmounts(r):[]),
        (r.secondary ?? []).map(l=>itemName(l.item)+' × '+l.produced).join(' · '),r.rate,statuses()[r.status]]));
    const open=bills().length ? button('edit',create(),'','primary') : button('bill',tr('قائمة مواد جديدة'),'','primary');
    const links=open+ui.stock.link('bom-search',tr('قوائم المواد'))+
      ui.stock.link('subcontract-purchase',tr('أوامر شراء خدمات التعاقد'))+
      (external()?ui.stock.link('work-order',tr('أوامر التصنيع')):ui.stock.link('subcontracting-order',tr('أوامر التعاقد من الباطن'))+
        ui.stock.link('job-card',tr('بطاقات العمل'))+ui.stock.link('workstation',tr('محطات التشغيل'))+
        ui.stock.link('employee',tr('سجلات الموظفين')))+
      (filtered.length?button('export',tr('تصدير CSV')):'')+btn(tr('طباعة'),'stock-print','','small','print');
    const contents=table([...heads,tr('المنجز'),tr('الحالة'),tr('الإجراءات')],filtered.map(r=>{
      const link=ui.stock.link(ui.stock.active(),r.code,{ref:r.code},'stock-text');
      const openCredit=external() && feeBalances(r,credits).open;
      const late=flowing(r) && r.plannedEnd && r.plannedEnd<asOf();
      return [link+(r.parentOrder?'<small>'+E(tr('الأمر الأب'))+' · '+parents(r)+'</small>':r.planLeader?'<small>'+E(tr('خطة الإنتاج'))+' · '+orderLink(r.planLeader)+'</small>':''),
        E(r.date),E(itemName(r.item))+'<small>'+E(r.bom)+'</small>',
        ...(external()?[E(r.supplier)+(openCredit?
          '<small>'+E(tr('رصيد الأجرة المتبقي'))+' '+M(openCredit)+'</small>':'')]:[]),E(stageName(r)),late?pill(r.plannedEnd,'bad'):E(r.plannedEnd || '—'),
        progress(r),status(r),ui.stock.link(ui.stock.active(),tr('التفاصيل'),{ref:r.code})+actions(r,false)];
    }),{mobileLabels:true,empty:tr('لا توجد أوامر مطابقة'),
      hint:bills().length?tr('اختر قائمة المواد وحدّد كمية المنتج والمستودعات.'):tr('أنشئ قائمة مواد للمنتج أولًا.')});
    return header(title(),model.state.name+' · '+model.month,links)+
      filters(params,external()?{...statuses(),rejected:tr('مرفوضات بانتظار الإرجاع')}:statuses(),[sf('item',tr('الصنف'),chooseItems(),params.get('item'),false),
        sf('location',tr('المستودع'),locations(),params.get('location'),false)])+
      panel(title()+' · '+F(filtered.length),external()?
        tr('تابع المواد لدى المورّد واستلم الإنتاج على دفعات مع تسجيل أجرة التعاقد.'):
        tr('انقل المواد إلى مستودع التشغيل ثم سجّل الإنتاج الفعلي على دفعة واحدة أو عدة دفعات.'),contents);
  }

  function detail(r) {
    const state=model.state,names=labels(),amounts=balances(r);
    const purchases=r.servicePurchases ?? (r.servicePurchase?[r.servicePurchase]:[]);
    const facts=[[tr('الحالة'),status(r)],[tr('التاريخ'),E(r.date)],[tr('المنجز'),progress(r)],
      [tr('قائمة مواد'),ui.stock.link('bom-search',r.bom,{term:r.bom},'stock-text')],
      ...(purchases.length?[[tr('أوامر شراء خدمات التعاقد'),
        purchases.map(ref=>ui.stock.link('subcontract-purchase',ref,{ref},'stock-text')).join(' · ')]]:[]),
      ...(r.rootOrder?[[tr('خطة الإنتاج'),orderLink(r.rootOrder)]]:[]),
      ...(r.salesOrder?[[tr('أمر بيع'),ui.stock.link('sales-order',r.salesOrder,{ref:r.salesOrder},'stock-text')]]:[]),
      ...(r.parentOrder?[[tr('الأمر الأب'),parents(r)],[tr('المطلوب للتجميع'),Q(units(r.requiredQty))+' '+E(r.unit)]]:[]),
      ...(r.routing?[[tr('مسار التشغيل'),ui.stock.link('job-card',r.routing,{order:r.code},'stock-text')]]:[]),
      [tr('بداية مخططة'),E(r.plannedStart || '—')],[tr('نهاية مخططة'),E(r.plannedEnd || '—')],
      ...(external()?[[tr('المورّد'),E(r.supplier)]]:[]),[cost(),E(r.rate)+' '+E(state.baseCurrency)],
      [tr('المستودع المصدر'),E(locName(r.source))],[stage(),E(stageName(r))],
      [tr('مستودع الإنتاج التام'),E(locName(r.target))],
      ...(r.inventoryDimensions || r.toInventoryDimensions?[[tr('أبعاد المخزون'),E(dimensionText(ui,r))]]:[]),
      [tr('المتاح للإتمام'),Q(amounts.receive)+' '+E(r.unit)],
      ...(units(r.goodReturned)?[[tr('مرتجع المقبول'),Q(units(r.goodReturned))+' '+E(r.unit)]]:[]),
      [tr('حجز المواد'),r.reserve && flowing(r) && amounts.pending?
        pill(incomingReady(r)?tr('محجوز'):tr('حجز المتاح فقط'),incomingReady(r)?'closed':'neutral'):'—'],
      ...(r.multiLevel?[[tr('قائمة مواد متعددة المستويات'),pill(tr('نعم'),'closed')]]:[])];
    const ledger=(ref,date)=>ui.stock.link('stock-ledger',ref,{ref,from:date,to:date},'stock-text');
    const labelsByType=outputLabels(tr);
    const outcomes=[{...r,type:'primary'},...(r.secondary ?? [])];
    const outputTable=table([tr('الصنف'),tr('نوع الناتج'),tr('المطلوب'),tr('صافي الإنتاج'),tr('فاقد التصنيع'),tr('طريقة التقييم')],
      outcomes.map(l=>[E(itemName(l.item)),E(labelsByType[l.type] ?? tr('المنتج الرئيسي')),Q(units(l.qty)),Q(units(l.produced)),
        Q(units(l.lossQty)),l.valuation?E(labelsByType[l.valuation])+' '+E(l.percent!==undefined?l.percent+'%':l.rate ?? ''):'—']),
      {mobileLabels:true});
    const rejected=operations(r).filter(o=>o.action==='receive' && units(o.rejectedQty) && !o.cancelled);
    const rejectionTable=rejected.length?panel(tr('مرفوضات المقاول'),r.supplier,
      table([tr('المرجع'),tr('مستودع مرفوضات'),tr('الكمية المرفوضة'),tr('المُعاد'),tr('المتبقي'),tr('سبب الرفض')],
        rejected.map(o=>{
          const {returned,available,tracking:lots}=remainingRejected(r,o);
          return [ledger(o.rejectedRef,o.date)+'<small>'+E(o.ref)+'</small>',E(locName(o.rejectedLocation)),
            Q(units(o.rejectedQty)),Q(returned),Q(available)+'<small>'+E(tracking(lots))+'</small>',E(o.rejectionReason || '—')];
        }),{mobileLabels:true})):'';
    const covered=r.lines.some(line=>line.fromStock || line.supplement);
    const uncovered=r.lines.some(line=>line.uncovered);
    const materialTable=table([tr('الصنف'),tr('الوحدة'),tr('المطلوب'),...(covered?[tr('من المخزون')]:[]),
        ...(uncovered?[tr('العجز عند الاعتماد')]:[]),tr('المستهلك'),
        ...(r.skipTransfer?[]:[tr('المنقول'),tr('المُعاد'),stage()])],
      r.lines.map(l=>[E(itemName(l.item)),E(l.unit || unit(l.item)),Q(units(l.qty)),...(covered?[Q(units(l.fromStock)+units(l.supplement?.qty))]:[]),
        ...(uncovered?[Q(units(l.uncovered))]:[]),Q(units(l.consumed)),
        ...(r.skipTransfer?[]:[Q(units(l.transferred)),Q(units(l.returned)),Q(units(l.transferred)-units(l.consumed)-units(l.returned))])]),
      {mobileLabels:true});
    const log=table([tr('التاريخ'),tr('العملية'),tr('الكمية'),tr('المواد والتتبّع'),tr('حركات المخزون'),
      tr('تكلفة إضافية'),...(external()?[tr('فاتورة المصروف')]:[])],operations(r).slice().reverse().map(o=>{
      const refs=o.refs.filter(ref=>ref!==o.expenseRef && ref!==o.creditRef).map(ref=>o.cancelled?refText(ref):ledger(ref,o.date));
      const bill=!o.cancelled && o.expenseRef && state.invoices.find(i=>i.ref===o.expenseRef);
      const payment=bill?M(bill.balance)+(bill.balance>0?btn(tr('سداد'),'settle',bill.ref,'small'):pill(tr('مسددة'),'closed')):'';
      const items=(o.lines ?? []).map(l=>`<div>${E(itemName(l.item))} × ${Q(units(l.qty))} <small>${E(tracking(l.tracking))}</small></div>`);
      if (o.tracking?.length) items.push(E(tracking(o.tracking)));
      if (o.action==='return-products') items.push('<div>'+E(tr('مرتجع المقبول'))+' '+Q(units(o.goodQty))+'</div>');
      if (units(o.rejectedQty)) items.push('<div>'+E(tr('الكمية المرفوضة'))+' '+Q(units(o.rejectedQty))+
        '<small>'+E(tracking(o.rejectedTracking))+'</small></div>');
      if (o.receipt) items.push('<small>'+E(o.receipt)+' · '+E(o.note)+'</small>');
      for (const l of o.secondary ?? []) items.push(`<div>${E(labelsByType[l.type] || tr('منتج ثانوي'))} · ${E(itemName(l.item))} × ${Q(units(l.goodQty))}
        <small>${E(locName(l.location))} · ${E(tr('فاقد التصنيع'))} ${Q(units(l.lossQty))} ${E(tracking(l.tracking))}
          ${l.rate!=null?E(tr('سعر الوحدة'))+' '+E(l.rate):''}</small></div>`);
      return [E(o.date),E(names[o.action])+'<small>'+E(o.ref)+'</small>'+
        (o.cancelled?pill(tr('ملغاة'))+'<small>'+E(o.reason)+'</small>':'')+
        (o.receipt?button('return-slip',tr('سند مرتجع المقاول'),o.ref,'small ghost'):''),Q(units(o.qty)),
        items.join(''),refs.join('<br>'),o.action==='receive'?money(o.extra)+
          (o.shopCost!=null?`<small>${E(tr('تكلفة بطاقات العمل'))} ${money(o.shopCost)}</small>`:'')+
          (o.correctiveCost!=null?`<small>${E(tr('منها تكلفة التصحيح'))} ${money(o.correctiveCost)}</small>`:''):
          o.serviceCredit!=null?money(o.serviceCredit)+'<small>'+E(tr('الأجرة المستردة'))+'</small>':'—',
        ...(external()?[o.creditRef?refText(o.creditRef):o.expenseRef?refText(o.expenseRef)+'<small>'+E(o.supplierBill)+'</small>'+payment:'—']:[])];
    }),{mobileLabels:true,empty:tr('لا توجد حركات في الفترة'),hint:tr('تظهر عمليات الأمر بعد ترحيلها.')});
    return header(r.code,itemName(r.item)+' · '+title(),
      ui.stock.link(ui.stock.active(),tr('رجوع'))+actions(r,true)+
      (!external() && !['draft','cancelled'].includes(r.status)?ui.stock.link('job-card',tr('بطاقات العمل'),{order:r.code}):'')+
      btn(tr('طباعة'),'stock-print','','small','print'))+
      panel(tr('تفاصيل الأمر'),r.note || '',list(facts)+(r.futureActivity?
        `<p class="caption">${E(tr('انتقل إلى شهر آخر حركة لفتح إجراءات الأمر.'))}</p>`:'')+
        (r.reason?`<p class="caption">${E(r.reason)}</p>`:''))+
      assemblyDetails(r)+incomingDetails(r)+
      panel(tr('المواد المطلوبة'),locName(r.source)+' ← '+stageName(r),materialTable)+
      panel(tr('الفاقد والمخرجات الثانوية'),locName(r.target),outputTable)+rejectionTable+
      (external()?feePanel(ui,r):'')+
      panel(tr('سجل التنفيذ'),state.baseCurrency,log);
  }

  function assemblyDetails(r) {
    const members=[...(group(r)?.values() ?? [])];
    if (members.length<2) return '';
    members.sort((a,b)=>(b.depth ?? 0)-(a.depth ?? 0) || a.code.localeCompare(b.code));
    const lines=members.map(o=>{
      const shortage=o.status==='completed' && units(o.requiredQty)>units(o.produced);
      const link=o.code===r.code?'<strong>'+E(o.code)+'</strong>':orderLink(o.code,contracted(o));
      return [F((o.depth ?? 0)+1),link+(contracted(o)?'<small>'+E(o.supplier)+'</small>':''),
        parents(o),E(itemName(o.item)),Q(units(o.requiredQty ?? o.qty)),
        Q(units(o.produced)),shortage?pill(tr('نقص في الناتج'),'bad'):status(o)];
    });
    const contracts=members.filter(contracted).map(o=>({
      supplier:o.supplier,warehouse:o.wip,item:o.item,qty:units(o.qty),rate:o.rate,leadDays:o.leadDays,
      end:o.plannedEnd,code:o.code,currency:o.currency,
    }));
    return panel(tr('مستويات التصنيع'),tr('ابدأ بالتجميعات الأعمق، ثم نفّذ الأمر الأب بعد استلام الكمية السليمة المطلوبة.'),
      table([tr('المستوى'),tr('أمر التصنيع'),tr('الأمر الأب'),tr('الصنف'),tr('المطلوب'),tr('صافي الإنتاج'),tr('الحالة')],
        lines,{compact:true,mobileLabels:true}))+
      (contracts.length?panel(tr('الإسناد إلى المقاولين'),tr('الأجرة المقدّرة قبل الاستلام'),contractTable(contracts)):'');
  }

  function contractTable(contracts) {
    const groups=new Map();
    for (const c of contracts) {
      if (!groups.has(c.supplier)) groups.set(c.supplier,[]);
      groups.get(c.supplier).push(c);
    }
    return [...groups].map(([supplier,entries])=>{
      const fees=entries.map(c=>feePreview(decimal(c.qty),c.rate));
      const total=fees.reduce((sum,n)=>sum+n,0);
      const values=entries.map((c,i)=>[c.code?orderLink(c.code,true):E(c.bom),E(itemName(c.item)),E(locName(c.warehouse)),
        Q(c.qty)+' '+E(unit(c.item)),E(c.rate),M(fees[i]),F(c.leadDays),E(c.end || '—')]);
      return `<div class="stock-plan-supplier"><div class="stock-order-heading"><strong>${E(supplier)}</strong>
        <span>${E(tr('الأجرة المقدّرة'))} ${fees.includes(null)?'—':M(total)} ${E(entries[0].currency)}</span></div>`+
        table([entries[0].code?tr('أمر التعاقد'):tr('قائمة مواد'),tr('الصنف'),tr('مستودع المورّد'),tr('الكمية'),
          tr('سعر الوحدة'),tr('الأجرة المقدّرة'),tr('المدة بالأيام'),tr('نهاية مخططة')],values,
          {compact:true,mobileLabels:true})+'</div>';
    }).join('');
  }

  function supplySource(s,linked=true) {
    if (s.kind==='stock-purchase-order')
      return (linked?ui.stock.link('purchase-order',s.code,{ref:s.code},'stock-text'):E(s.code))+'<small>'+E(tr('أمر شراء'))+'</small>';
    const request=s.kind==='stock-request';
    const type=request?(rows('request').find(r=>r.code===s.code)?.purpose==='transfer'?tr('نقل'):tr('شراء')):
      contracted(s)?tr('تعاقد من الباطن'):tr('تصنيع');
    const ref=!linked?E(s.code):request?ui.stock.link('material-request',s.code,{ref:s.code},'stock-text'):
      orderLink(s.code,contracted(s));
    return ref+'<small>'+E(type)+'</small>';
  }

  function incomingDetails(r) {
    const supplies=r.lines.flatMap(l=>(l.incoming ?? []).map(s=>{
      const remaining=Math.max(0,units(s.qty)-units(s.received));
      return [E(itemName(l.item)),supplySource(s),E(s.date),Q(units(s.qty)),Q(units(s.received)),Q(remaining),
        remaining?pill(tr('بانتظار التوريدات'),'neutral'):pill(tr('مكتمل'),'closed')];
    }));
    if (!supplies.length) return '';
    return panel(tr('التوريدات المتوقعة'),tr('يرتبط التنفيذ بالاستلام الفعلي للكميات المخصصة لهذا الأمر.'),
      table([tr('الصنف'),tr('المصدر'),tr('تاريخ التوريد'),tr('المطلوب'),tr('المستلم'),tr('المتبقي'),tr('الحالة')],
        supplies,{compact:true,mobileLabels:true}));
  }

  function render(view,params) {
    if (!finance()) return '';
    const r=params.get('ref') && find(params.get('ref'));
    return r?detail(r):register(params);
  }

  function feePreview(qty,rate,produced=0) {
    const count=units(qty),price=minorUnits(rate || '0',4);
    if (!count || price===null) return null;
    const fee=n=>(BigInt(n)*BigInt(price)*BigInt(moneyScale(model.state))+5000000n)/10000000n;
    const value=fee(produced+count)-fee(produced);
    return value>Number.MAX_SAFE_INTEGER?null:Number(value);
  }
  function orderEditor(r) {
    const sale=r?.salesOrder && rows('sales-order').find(order=>order.code===r.salesOrder);
    const output=sale?.lines[r.salesOrderLine];
    const id=prefix+'edit',bom=bills().filter(b=>!output || b.item===output.item),options=locations();
    const source=r?.source || options[0]?.[0];
    const wip=r?.wip || options.find(([k])=>k!==source)?.[0];
    const date=r?.date ?? defaultDate('stock_receipt');
    const choices=routes();
    const routeDefault=r?r.routing:bom.length===1?bom[0].routing:'';
    const formFields=[
      {...tf('code',tr('المرجع'),r?.code || newRef(external()?'SCO':'WO')),readOnly:!!r?.code,maxLength:39},
      {...df('date',tr('التاريخ'),date),min:model.state.start,max:today()},
      {...sf('bom',tr('قائمة مواد'),bom.map(b=>[b.code,[b.code,itemName(b.item),b.qty+' '+unit(b.item)].join(' · ')]),
        r?.bom ?? (bom.length===1?bom[0].code:'')),full:true},
      nf('qty',tr('الكمية قبل الفاقد'),r?.qty ?? '1','0.001','0.001'),
      nf('rate',cost()+' · '+model.state.baseCurrency,r?.rate ?? '0','0.0001'),
      df('plannedStart',tr('بداية مخططة'),r?.plannedStart ?? '',false),
      df('plannedEnd',tr('نهاية مخططة'),r?.plannedEnd ?? '',false),
      ...(external()?[{...tf('supplier',tr('المورّد'),r?.supplier),partyType:'purchase',full:true}]:[
        ...(choices.length?[{...sf('routing',tr('مسار التشغيل'),choices.map(o=>[o.code,o.code+' · '+o.name]),routeDefault,false),
          full:true,help:tr('عند الاعتماد تُنشأ بطاقات العمل من أول وقت متاح وتُحدّد نهاية الأمر تلقائيًا.')}]:[]),
        {...sf('multiLevel',tr('قائمة مواد متعددة المستويات'),[
          ['no',tr('استخدام المكوّنات الجاهزة')],['yes',tr('تفصيل المواد الخام')],['separate',tr('إنشاء أوامر للتجميعات الفرعية')]],
          r?.subassemblies?'separate':r?.multiLevel?'yes':'no'),full:true,
          help:tr('يُنتج كل أمر فرعي مكوّنًا في مستودع المصدر ببطاقات عمل وتكلفة وفاقد مستقلّة.')},
        {...flag('skipTransfer',tr('صرف مباشر من المصدر'),r?.skipTransfer?'yes':'no'),
          help:tr('تُخصم المواد عند إتمام التصنيع دون نقلها إلى مستودع وسيط.')},
      ]),
      sf('source',tr('المستودع المصدر'),options,source),
      sf('wip',stage(),options,wip),
      sf('target',tr('مستودع الإنتاج التام'),output?options.filter(([loc])=>loc===output.location):options,r?.target || source),
      flag('reserve',tr('حجز المواد عند الاعتماد'),r?.reserve?'yes':'no'),
      {...flag('includeIncoming',tr('احتساب التوريدات المتوقعة'),r?.includeIncoming?'yes':'no'),full:true,
        help:tr('يُخصم المتاح أولًا، ثم التوريدات المستحقة حتى بداية الخطة أو تاريخ الأمر. ينتظر التنفيذ الاستلام الفعلي.')},
      {...noteField(),value:r?.note ?? ''},
    ];
    fields.dialog(r?.code?tr('تعديل'):create(),sale?tr('أمر بيع')+' · '+sale.code+' · '+sale.party:model.state.name,
      formHTML(id,formFields,productionDimensionFields(ui,r)+(external()?'':productOptions(ui,r))+'<div data-order-preview class="stock-order-preview" aria-live="polite"></div>',attrs(r)));
    const form=document.getElementById(id);
    if (sale) form.salesLink={salesOrder:sale.code,salesOrderLine:r.salesOrderLine,salesOrderVersion:sale.version};
    const draft=document.createElement('button');
    draft.type='submit';
    draft.className='btn';
    draft.dataset.draft='yes';
    draft.textContent=tr('حفظ مسودة');
    form.querySelector('button[type=submit]').after(draft);
    let projection,projectionKey;
    const update=event=>{
      const {date,plannedStart,plannedEnd,source,wip,target,qty,rate}=form.elements;
      const selected=bom.find(b=>b.code===form.elements.bom.value);
      const routing=form.elements.routing;
      if (routing && event?.target===form.elements.bom) routing.value=selected?.routing || '';
      const route=choices.find(o=>o.code===routing?.value);
      const stations=rows('workstation');
      const grouped=form.elements.multiLevel?.value==='separate';
      const levelSelect=form.elements.multiLevel;
      if (levelSelect) {
        const hint=levelSelect.closest('.field').querySelector('small');
        hint.hidden=levelSelect.value==='no';
        hint.textContent=grouped?tr('يُنتج كل أمر فرعي مكوّنًا في مستودع المصدر ببطاقات عمل وتكلفة وفاقد مستقلّة.'):
          tr('تُستبدل المكوّنات المجمّعة بمواد قوائمها الفرعية.');
      }
      const expanded=levelSelect?.value==='yes';
      const settings={...products?.(grouped),subassemblies:grouped,multiLevel:expanded,
        source:source.value,date:date.value,plannedStart:plannedStart.value,
        includeIncoming:form.elements.includeIncoming.value==='yes'};
      // Reuse the dated projection for display-only changes. Rebuild task
      // times separately as the routing can change without changing demand.
      const key=JSON.stringify([selected?.code,qty.value,settings]);
      if (key!==projectionKey) {
        projection=(grouped || settings.includeIncoming) && selected && date.value?
          sourcingPlan(model.state,bom,selected,units(qty.value),settings):null;
        projectionKey=key;
      }
      const tree=projection?.map(node=>({...node}));
      const tasks=tree ?? [{index:0,children:[],bill:selected}];
      form.subcontractVersions=Object.fromEntries(tasks.filter(task=>task.depth>0)
        .map(task=>[task.bill.item,task.subcontractVersion ?? 0]));
      const cards=rows('job-card'),staff=rows('employee'),schedule=[];
      let unavailable=false;
      for (const task of assemblySequence(tasks)) {
        const earliest=task.children.map(i=>tasks[i].end).filter(Boolean).sort().at(-1);
        const start=earliest || (plannedStart.value || date.value)+'T00:00';
        if (task.subcontract) {
          task.end=contractorEnd(start,task.subcontract.leadDays);
          continue;
        }
        const code=task.index?task.bill.routing:route?.code;
        if (!code) {task.end=earliest;continue;}
        const template=choices.find(o=>o.code===code);
        const plan=template && scheduleRoute(template.operations,stations,cards,start,true,staff);
        if (!plan) {unavailable=true;break;}
        task.end=plan.map(o=>o.end).sort().at(-1);
        cards.push(...plan);
        schedule.push(...plan.map(o=>({...o,item:task.bill?.item})));
      }
      const automatic=!!route || !!tasks[0].end;
      if (automatic || plannedEnd.disabled) plannedEnd.value=tasks[0].end?.slice(0,10) || '';
      plannedEnd.disabled=automatic;
      plannedStart.min=date.value;
      plannedEnd.min=plannedStart.value || date.value;
      wip.disabled=form.elements.skipTransfer?.value==='yes';
      wip.closest('.field').hidden=wip.disabled;
      wip.setCustomValidity(!wip.disabled && wip.value && [source.value,target.value].includes(wip.value)?
        tr('اختر مستودعًا وسيطًا مختلفًا عن المصدر والوجهة.'):'');
      date.min=[selected?.date,...(settings?.additionalProducts ?? []).map(p=>bom.find(b=>b.code===p.bom)?.date)]
        .filter(Boolean).sort().at(-1) || model.state.start;
      const preview=form.querySelector('[data-order-preview]');
      qty.setCustomValidity('');
      const contracts=tasks.filter(t=>t.subcontract).map(t=>({...t.subcontract,item:t.bill.item,bom:t.bill.code,
        qty:t.qty,end:t.end?.slice(0,10)}));
      if (form.elements.subcontractMode) form.elements.subcontractMode.setCustomValidity(
        contracts.some(c=>c.warehouse===source.value)?tr('يجب أن يختلف مستودع المقاول عن مستودع المصدر.'):'');
      if (!selected) {
        preview.textContent=tr('اختر قائمة المواد وحدّد كمية المنتج والمستودعات.');
        return;
      }
      if (grouped && (!tree || !selected.lines.some(l=>l.child))) {
        const message=tr('اختر قائمة مواد لها تجميعات فرعية وتحقّق من دقّة الكميات.');
        qty.setCustomValidity(message);
        preview.textContent=message;
        return;
      }
      const lines=expanded?expandBom(bom,selected,units(qty.value)):selected.lines;
      if (!lines) {
        const message=tr('عدّل كمية المنتج لتطابق دقة كميات المكوّنات.');
        qty.setCustomValidity(message);
        preview.textContent=message;
        return;
      }
      const items=lines.map(line=>{
        const required=expanded?line.qty:materialUnits(line.qty,qty.value,selected.qty);
        if (required===null && units(qty.value)) qty.setCustomValidity(tr('عدّل كمية المنتج لتطابق دقة كميات المكوّنات.'));
        const stock=model.state.inventory.find(i=>i.code===line.item)?.locations?.[source.value];
        return [E(itemName(line.item)),E(unit(line.item)),Q(required),Q(stock)];
      });
      preview.innerHTML=`<div class="stock-order-heading"><strong>${E(itemName(selected.item))} · ${E(unit(selected.item))}</strong>
        <span>${E(tr('تكلفة التشغيل المتوقعة'))} ${M(feePreview(qty.value,rate.value))} ${E(model.state.baseCurrency)}</span></div>`+
        table([tr('المكوّن'),tr('الوحدة'),tr('المطلوب'),tr('رصيد المصدر')],items,{compact:true,mobileLabels:true})+
        table([tr('الصنف الناتج'),tr('الكمية قبل الفاقد'),tr('فاقد التصنيع'),tr('صافي الإنتاج')],
          [selected,...(selected.secondary ?? [])].map(l=>{
            const yieldQty=outputSplit(selected,{...l,wholeUnit:model.state.items.find(i=>i.code===l.item)?.wholeUnit},units(qty.value),0);
            return [E(itemName(l.item)),Q(yieldQty.qty),Q(yieldQty.loss),Q(yieldQty.good)];
          }),{compact:true,mobileLabels:true});
      if (tree && grouped) {
        const covered=tree.flatMap(t=>t.covered.map(c=>[E(t.bill.code),E(itemName(c.item)),Q(c.qty),E(unit(c.item))]));
        preview.insertAdjacentHTML('beforeend','<strong>'+E(tr('مستويات التصنيع'))+'</strong>'+
          table([tr('المستوى'),tr('قائمة مواد'),tr('الصنف'),tr('الأمر الأب'),tr('المطلوب للتجميع'),tr('الكمية قبل الفاقد')],
            assemblySequence(tree).map(t=>[F(t.depth+1),E(t.bill.code),E(itemName(t.bill.item)),
              t.parents.map(p=>E(tree[p.index].bill.code)+' × '+Q(p.qty)).join(' · ') || '—',Q(t.required),Q(t.qty)]),
            {compact:true,mobileLabels:true})+
          (covered.length?table([tr('قائمة مواد'),tr('المكوّن'),tr('من المخزون'),tr('الوحدة')],covered,
            {compact:true,mobileLabels:true}):''));
      }
      if (contracts.length) preview.insertAdjacentHTML('beforeend',
        '<div data-plan-contracts><strong>'+E(tr('الإسناد إلى المقاولين'))+'</strong>'+contractTable(contracts)+'</div>');
      if (settings.includeIncoming && tree) {
        const shortages=tree.flatMap(t=>t.shortfalls.map(s=>[E(t.bill.code),E(itemName(s.item)),Q(s.qty),E(unit(s.item))]));
        if (shortages.length) preview.insertAdjacentHTML('beforeend',
          '<p class="callout warning">'+E(tr('بقيت مواد دون تغطية. وفّر الكمية الناقصة قبل حجز المواد أو اعتمد الخطة دون حجز.'))+'</p>'+
          table([tr('قائمة مواد'),tr('المكوّن'),tr('العجز المتوقع'),tr('الوحدة')],shortages,{compact:true,mobileLabels:true}));
        const supplies=tree.flatMap(t=>(t.incoming ?? []).map(s=>[E(t.bill.code),E(itemName(s.item)),
          supplySource(s,false),E(s.date),Q(s.qty),E(unit(s.item))]));
        preview.insertAdjacentHTML('beforeend','<div data-plan-incoming><strong>'+E(tr('التوريدات المتوقعة'))+'</strong>'+
          (supplies.length?table([tr('قائمة مواد'),tr('المكوّن'),tr('المصدر'),tr('تاريخ التوريد'),tr('الكمية'),tr('الوحدة')],
            supplies,{compact:true,mobileLabels:true}):
            '<p class="caption">'+E(tr('لا توجد توريدات متاحة تغطي احتياجات الخطة حتى تاريخ البدء.'))+'</p>')+'</div>');
      }
      if (schedule.length || unavailable) {
        const stamp=s=>`<bdi dir="ltr">${E(s.replace('T',' '))}</bdi>`;
        preview.insertAdjacentHTML('beforeend',!unavailable?
          table([tr('العملية'),tr('محطة التشغيل'),tr('البداية'),tr('النهاية')],
            schedule.map(o=>[E(o.operation)+(tree?'<small>'+E(itemName(o.item))+'</small>':''),
              E(stations.find(s=>s.code===o.station).name),stamp(o.start),stamp(o.end)]),
            {compact:true,mobileLabels:true}):
          E(tr('لا تتسع الفترات المتاحة لهذه العملية. راجع مواعيد المحطة وتسلسل العمليات.')));
      }
    };
    const products=mountProducts(ui,form,r,bom,options,update);
    for (const event of ['input','change','draft-restored']) form.addEventListener(event,update);
    update();
  }

  function suggestedLots(line,amount) {
    const result=[];
    for (const row of line.tracking ?? []) {
      if (!amount) break;
      const qty=Math.min(amount,units(row.qty));
      if (row.serials?.length && qty%1000) return [];
      result.push({item:line.item,batch:row.batch,qty:decimal(qty),serials:row.serials?.slice(0,qty/1000)});
      amount-=qty;
    }
    return amount?[]:result;
  }

  function operationEditor(r,op) {
    const id=prefix+op,receive=op==='receive',transfer=op==='transfer';
    const source=transfer || r.skipTransfer?r.source:r.wip,destination=transfer?r.wip:receive?r.target:r.source;
    const max=decimal(balances(r)[op]),minimum=latest(r)?.date || r.date;
    const day=defaultDate('transfer');
    const rejectBins=locations().filter(([id])=>![r.source,r.target,r.wip].includes(id));
    const controls=[{...df('date',tr('تاريخ الحركة'),day<minimum?minimum:day),min:minimum,max:today()},
      {...nf('qty',tr('الكمية قبل الفاقد')+' · '+r.unit,max,'0.001','0.001',
        tr('تُحسب كميات المواد بنسبة كمية المنتج المحددة.')),max},
      ...(receive?[{...nf('lossQty',tr('فاقد التصنيع')+' · '+r.unit,'','0.001',0,
        tr('اتركه فارغًا لتطبيق نسبة الفاقد من قائمة المواد.')),required:false,max},
        {...nf('extra',tr('تكلفة إضافية')+' · '+model.state.baseCurrency,'',currencyStep(model.state),0,
        tr('اتركها فارغة لاحتساب التكلفة من الكمية وسعر الوحدة.')),required:false,full:!external()},
        ...(external()?[{...tf('supplierBill',tr('رقم فاتورة المورد'),'',false),maxLength:80},
          {...nf('rejectedQty',tr('الكمية المرفوضة'),'','0.001',0),max,required:false},
          sf('rejectedLocation',tr('مستودع مرفوضات'),rejectBins,rejectBins[0]?.[0]),
          {...tf('rejectionReason',tr('سبب الرفض'),'',false),maxLength:500,full:true}]:[])]:[]),
      noteField()];
    const extra=`<div class="stock-order-preview">
      <div class="stock-order-heading"><strong>${E(locName(source))} ← ${E(locName(destination))}</strong>
        <span data-order-cost aria-live="polite"></span></div>
      ${receive && external()?`<p class="caption">${E(tr('تُنشأ فاتورة مصروف للمورّد عند تسجيل أجرة موجبة.'))}</p>`:''}
      ${receive && openRework(r)?`<p class="caption">${E(tr('سبق احتساب أجرة هذه الوحدات عند الاستلام الأول.'))} ${Q(openRework(r))}</p>`:''}
      ${receive && !external() && rows('job-card').some(c=>c.order===r.code && !c.cancelled)?
        `<p class="caption">${E(tr('تُضاف تكلفة الوقت المسجّل في بطاقات العمل إلى تكلفة التشغيل المحددة هنا.'))}</p>`:''}
      <div data-order-materials></div></div>`;
    fields.dialog(labels()[op],r.code+' · '+itemName(r.item),formHTML(id,controls,extra,attrs(r)));
    const form=document.getElementById(id);
    if (!transfer && !r.skipTransfer || r.reserve && r.lines.some(l=>l.childOrder || l.stockTracking || l.incoming?.length)) form.productionOrder=r;
    const area=form.querySelector('[data-order-materials]');
    const materials=r.lines.map((line,index)=>{
      if (!transfer && !r.skipTransfer) return line;
      const assigned=r.reserve && assemblyStock(r,index);
      return {...line,tracking:assigned?.tracking};
    });
    const lines=[...materials,...(receive?[{item:r.item,unit:r.unit,output:true},
      ...(r.secondary ?? []).map((line,index)=>({...line,output:true,secondary:index+1})),
      ...(external()?[{item:r.item,unit:r.unit,output:true,rejected:true}]:[])]:[])];
    const sections=lines.map((line,i)=>{
      const section=document.createElement('section');
      section.className='stock-order-material';
      section.dataset.index=i;
      section.dataset.trackSource=line.output?destination:source;
      section.dataset.trackType=line.output?'stock_receipt':receive?'stock_issue':'transfer';
      const role=line.rejected?tr('مرفوضات المقاول'):line.secondary?outputLabels(tr)[line.type]:line.output?tr('كمية المنتج التام'):receive?tr('مُدخل'):tr('المكوّن');
      section.innerHTML=`<div class="stock-order-heading"><span>${E(role)} · ${E(itemName(line.item))}</span>
        <strong><span data-order-units></span> ${E(line.unit)}</strong></div>
        ${line.tracking?.length?`<small>${E(tr('المخصّص للأمر'))} · ${E(tracking(line.tracking))}</small>`:''}`;
      if (line.secondary) {
        const j=line.secondary;
        const field=document.createElement('div');
        field.className='stock-output-row';
        field.innerHTML=fields.field({...nf('gross_'+j,tr('الكمية قبل الفاقد'),'','0.001',0),required:false})+
          fields.field({...nf('loss_'+j,tr('فاقد التصنيع'),'','0.001',0),required:false})+
          fields.field(sf('bin_'+j,tr('المستودع'),locations(),destination))+
          (line.valuation==='manual'?fields.field(nf('manualRate_'+j,tr('سعر الوحدة')+' · '+model.state.baseCurrency,
            line.rate,'0.0001',0)):'');
        section.append(field);
      }
      area.append(section);
      mountTracking(section,{state:model.state,tr,E},()=>line.output && section.dataset.trackQty===''?'':line.item);
      const mark=()=>{section.dataset.edited='yes';};
      section.addEventListener('input',mark);
      section.addEventListener('change',mark);
      section.addEventListener('click',e=>{
        if (e.target.closest('[data-track-add],[data-track-remove]')) mark();
      });
      return section;
    });
    const update=()=>{
      const {qty,extra}=form.elements;
      qty.setCustomValidity('');
      if (receive) {
        const credit=openRework(r),billable=Math.max(0,units(qty.value)-credit);
        const computed=credit && !billable?0:feePreview(decimal(billable),r.rate,processed(r)+credit);
        if (external()) {
          const active=units(form.elements.rejectedQty.value)>0;
          for (const key of ['rejectedLocation','rejectionReason']) {
            const input=form.elements[key];
            input.disabled=!active;
            if (input.closest('label')) input.closest('label').hidden=!active;
          }
          form.elements.rejectedLocation.required=active;
          form.elements.rejectedLocation.setCustomValidity(active && !form.elements.rejectedLocation.value?
            tr('اختر مستودعًا مستقلًا للمرفوضات.'):'');
        }
        extra.placeholder=computed==null?'':String(computed/moneyScale(model.state));
        const total=extra.value?minorUnits(extra.value,currencyPrecision(model.state)):computed;
        if (external()) form.elements.supplierBill.disabled=!total;
        form.querySelector('[data-order-cost]').innerHTML=E(tr('تكلفة إضافية'))+' '+M(total)+' '+E(model.state.baseCurrency);
      }
      sections.forEach((section,i)=>{
        const line=lines[i];
        const count=units(qty.value);
        let n;
        if (line.rejected) {
          n=units(form.elements.rejectedQty.value);
          section.hidden=!n;
          section.dataset.trackSource=form.elements.rejectedLocation.value;
        } else if (line.output) {
          const split=outputSplit(r,line.secondary?line:r,count);
          const lost=line.secondary?form.elements['loss_'+line.secondary]:form.elements.lossQty;
          let gross=count;
          if (line.secondary) {
            const input=form.elements['gross_'+line.secondary];
            input.placeholder=decimal(split.qty);
            gross=input.value===''?split.qty:units(input.value);
            section.dataset.trackSource=form.elements['bin_'+line.secondary].value;
          }
          lost.max=decimal(gross);
          const expected=estimatedLoss(line.secondary?line:r,split,gross);
          lost.placeholder=decimal(expected);
          n=gross-(lost.value===''?expected:units(lost.value));
          if (!line.secondary && external()) n-=units(form.elements.rejectedQty.value);
          lost.setCustomValidity(n<0?external() && !line.secondary?tr('لا يمكن أن يتجاوز مجموع المرفوض والفاقد كمية الاستلام.'):
            tr('لا يمكن أن يتجاوز الفاقد الكمية قبل الفاقد.'):'');
          n=Math.max(0,n);
        } else {
          n=count>units(max)?null:splitQuantity(r,line,op,count);
          if (!n && count && count<=units(max)) qty.setCustomValidity(tr('عدّل كمية المنتج لتطابق دقة كميات المكوّنات.'));
        }
        section.querySelector('[data-order-units]').innerHTML=Q(n);
        const prev=section.dataset.trackQty;
        section.dataset.trackQty=n?decimal(n):'';
        if (line.tracking && !section.dataset.edited && section.dataset.trackQty!==prev)
          section.trackingEditor?.(suggestedLots(line,n));
        else section.trackingEditor?.();
      });
    };
    for (const event of ['input','change','draft-restored'])
      form.addEventListener(event,e=>{if (e.target===form || ['qty','date','extra','lossQty','rejectedQty','rejectedLocation'].includes(e.target.name) ||
        /^(gross|loss|bin)_/.test(e.target.name)) update();});
    update();
  }

  function restore(form,previous) {
    form.restoreReturn?.(previous);
    form.restoreProducts?.(previous);
    for (const section of form.querySelectorAll('[data-order-materials] > [data-index]')) {
      const old=previous.querySelector('[data-order-materials] > [data-index="'+section.dataset.index+'"]');
      if (old) {
        section.dataset.edited='yes';
        section.trackingEditor?.(readTracking(old));
      }
    }
  }

  function dialog(name,id) {
    if (!finance()) return;
    const op=name.slice(prefix.length);
    if (op==='from-sale' && !external()) {
      const [code,index]=JSON.parse(id);
      const sale=rows('sales-order').find(row=>row.code===code);
      const output=sale?.lines[index];
      if (!output || sale.futureActivity || !['submitted','partial'].includes(sale.status)) return;
      const qty=units(output.remaining)-units(output.plannedQty);
      const bill=bills().find(b=>b.item===output.item);
      if (!bill || qty<=0) return;
      const date=[sale.history.at(-1).date,bill.date,defaultDate('stock_receipt')].sort().at(-1);
      return orderEditor({salesOrder:code,salesOrderLine:index,bom:bill.code,routing:bill.routing,
        qty:decimal(qty),target:output.location,date,skipTransfer:true,toInventoryDimensions:output.inventoryDimensions});
    }
    if (external() && ['refund-fee','match-fee'].includes(op)) return feeDialog(ui,name,id);
    if (op==='return-slip' && external()) {
      const order=orders().find(r=>operations(r).some(o=>o.receipt && o.ref===id));
      if (order) contractReturnSlip(ui,order,order.operations.find(o=>o.ref===id));
      return;
    }
    const r=id?find(id):null;
    if (r?.futureActivity || id && !r) return;
    if (op==='edit') return orderEditor(r);
    if (!r) return;
    if (op==='return-products' || op==='return-rejected') {
      if (contracted(r)) return contractReturnEditor(ui,r,op,labels()[op]);
      return;
    }
    if (['transfer','receive','return'].includes(op)) return operationEditor(r,op);
    const reasons=['cancel','reverse'].includes(op);
    const last=latest(r);
    const confirm={stop:tr('يتوقف التنفيذ ويُحرّر حجز المصدر. تبقى المواد المنقولة مخصّصة للأمر.'),
      resume:tr('سيُستأنف تنفيذ الأمر وفق خطة المواد المعتمدة.'),
      reserve:tr('سيُحجز المتبقي من المواد في المستودع المصدر لهذا الأمر.'),
      release:tr('سيُحرّر حجز المصدر فقط. تبقى المواد المنقولة مخصّصة للأمر.'),
      close:tr('سيُقفل الأمر بالكمية المنجزة ولن يمكن تنفيذ الباقي.'),
      cancel:r.childOrders?.length || r.planOrders?.length?tr('ستُلغى جميع أوامر الخطة وتُحرّر حجوزاتها.'):
        tr('سيُلغى الأمر وتُحرّر حجوزاته.'),
      reverse:tr('ستُعكس جميع قيود آخر عملية ومستنداتها المرتبطة.')};
    const hint=op==='reverse'?[last.ref,last.date,labels()[last.action],last.qty,r.unit].join(' · '):r.code;
    fields.dialog(labels()[op],hint,formHTML(name,reasons?[{...tf('reason',tr('السبب')),full:true,maxLength:500}]:[],
      `<p class="caption">${E(confirm[op])}</p>`,attrs(r)));
  }

  function action(name,id) {
    if (!finance()) return;
    if (name===prefix+'export') return register(new URLSearchParams(model.stockPath.split('?')[1]),true);
    if (name===prefix+'bill') return ui.dialogs.openDialog('stock-supply-bom','');
    return ui.dialogs.openDialog(name,id);
  }

  function submit(form,raw,submitter) {
    if (!finance()) return;
    const code=form.dataset.original || raw.code,version=Number(form.dataset.version);
    const save=values=>ui.stock.save({kind:kind(),code,version,values});
    const op=form.id.slice(prefix.length);
    if (external() && ['refund-fee','match-fee'].includes(op)) return submitFee(ui,form,raw);
    if (op==='edit') {
      const {date,plannedStart,plannedEnd,bom,qty,source,wip,target,supplier,rate,note}=raw;
      return save({action:submitter?.dataset.draft?'draft':'submit',date,plannedStart,plannedEnd,...form.salesLink,
        bom,bomVersion:bills().find(b=>b.code===bom)?.version,qty,source,wip,target,supplier,rate,note,reserve:raw.reserve==='yes',
        includeIncoming:raw.includeIncoming==='yes',...readDimensions(form),
        ...(!external() && {skipTransfer:raw.skipTransfer==='yes',multiLevel:raw.multiLevel==='yes',subassemblies:raw.multiLevel==='separate',
          ...(raw.multiLevel==='separate' && {combineSubassemblies:raw.combineSubassemblies==='yes',
            subcontractMode:raw.subcontractMode,subcontractVersions:form.subcontractVersions,
            skipAvailable:raw.skipAvailable==='yes' || raw.includeIncoming==='yes',additionalProducts:additionalProducts(form,bills())}),
          routing:raw.routing || '',routingVersion:routes().find(o=>o.code===raw.routing)?.version})});
    }
    const r=find(code);
    if (op==='return-rejected' || op==='return-products') return save(contractReturnValues(form,raw,op));
    if (['transfer','receive','return'].includes(op)) {
      const parts=[...form.querySelectorAll('[data-order-materials] > [data-index]')];
      const lines=r.lines.map((line,i)=>({item:line.item,tracking:readTracking(parts[i])}));
      const {date,qty,extra,supplierBill,note}=raw;
      return save({action:op,date,qty,note,lines,
        ...(op==='receive' && {tracking:readTracking(parts[lines.length]),lossQty:raw.lossQty,
          ...(units(raw.rejectedQty) && {rejectedQty:raw.rejectedQty,rejectedLocation:raw.rejectedLocation,
            rejectionReason:raw.rejectionReason,rejectedTracking:readTracking(parts.at(-1))}),
          secondary:(r.secondary ?? []).map((line,i)=>({item:line.item,location:raw['bin_'+(i+1)],
            ...(line.valuation==='manual' && {rate:raw['manualRate_'+(i+1)]}),
            qty:raw['gross_'+(i+1)] || undefined,lossQty:raw['loss_'+(i+1)],tracking:readTracking(parts[lines.length+i+1])})),
          ...(extra && {extra}),...(supplierBill && {supplierBill})})});
    }
    return save({action:op,...(raw.reason && {reason:raw.reason}),...(op==='reverse' && {ref:latest(r).ref})});
  }
  return {render,action,dialog,submit,restore};
}
