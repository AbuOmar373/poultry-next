import { stockControls } from './shared.js';
import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
import { minorUnits } from '../../../public/invoice-currency.js';

const view='subcontract-purchase';
const exportAction='stock-contract-purchase-csv';
const units=qty=>minorUnits(qty,3) ?? 0;
const remaining=line=>Math.max(0,units(line.qty)-units(line.processed));

export function createContractPurchases(ui) {
  const {model,permissions:{finance},format:{E,F,N,Q},i18n:{tr},fields:{sf}}=ui;
  const {header,panel,table,list,pill,btn,itemName,locName,refText,csv}=ui.widgets;
  const {rows,filters,matches,asOf}=stockControls(ui);
  const title=()=>tr('أوامر شراء خدمات التعاقد');
  const statuses=()=>({submitted:tr('معتمد'),partial:tr('منفّذ جزئيًا'),completed:tr('مكتمل'),cancelled:tr('ملغاة')});
  const status=r=>pill(statuses()[r.status],r.cancelled?'neutral':r.status==='completed'?'closed':'open');
  const link=(kind,code)=>ui.stock.link(kind,code,{ref:code},'stock-text');
  const buttons=()=>btn(tr('تصدير CSV'),exportAction,'','small','download')+btn(tr('طباعة'),'stock-print','','small','print');
  const due=(r,day,open=true)=>!r.cancelled && r.status!=='completed' && open && day<asOf()?pill(day,'bad'):E(day);
  const amount=(r,value)=>minorUnits(value,currencyPrecision(r.currency));
  const money=(r,value)=>Number.isSafeInteger(value)?N(value/moneyScale(r.currency),currencyPrecision(r.currency)):'—';
  const total=(r,key)=>money(r,r.lines.reduce((sum,l)=>sum+(amount(r,l[key]) ?? NaN),0));
  const purchaseRows=()=>rows(view);

  function download(records) {
    const heads=[tr('المرجع'),tr('التاريخ'),tr('المورّد'),tr('خطة الإنتاج'),tr('الحالة'),tr('العملة'),tr('أمر التعاقد'),
      tr('قائمة مواد'),tr('رمز الصنف'),tr('الصنف'),tr('الوحدة'),tr('مستودع المورّد'),tr('مستودع الإنتاج التام'),
      tr('نهاية مخططة'),tr('الكمية قبل الفاقد'),tr('المنجز'),tr('المستلم'),tr('مرتجع المقبول'),tr('مرفوضات بانتظار الإرجاع'),tr('المتبقي'),tr('أجرة المورّد للوحدة'),
      tr('الأجرة المقدّرة'),tr('الأجرة المستردة'),tr('الأجرة الفعلية'),tr('فاتورة المصروف'),tr('رقم فاتورة المورد'),tr('سبب الإلغاء')];
    const safe=v=>typeof v==='string' && /^[\s\p{Cf}]*[=+@\-＝＋＠－\t\r\n]/u.test(v)?"'"+v:v;
    return csv(view,heads,records.flatMap(r=>r.lines.map(l=>[
      r.code,r.date,r.supplier,r.rootOrder,statuses()[r.status],r.currency,l.order,l.bom,l.item,itemName(l.item),l.unit,
      locName(l.wip),locName(l.target),l.plannedEnd,l.qty,l.processed,l.received,l.acceptedReturned || 0,l.pendingRejected || 0,r.cancelled?0:remaining(l)/1000,
      l.rate,l.amount,l.serviceCredit || 0,l.actual,l.expenses.map(e=>e.ref).join(' · '),l.expenses.map(e=>e.supplierBill || '—').join(' · '),r.reason,
    ].map(safe))));
  }

  function detail(r) {
    const facts=[[tr('الحالة'),status(r)],[tr('المورّد'),E(r.supplier)],[tr('خطة الإنتاج'),link('work-order',r.rootOrder)],
      [tr('نهاية مخططة'),due(r,r.plannedEnd)],[tr('الأجرة المقدّرة'),total(r,'amount')+' '+E(r.currency)],
      [tr('الأجرة الفعلية'),total(r,'actual')+' '+E(r.currency)]];
    if (r.reason) facts.push([tr('سبب الإلغاء'),E(r.reason)]);
    const returned=r.lines.some(l=>units(l.acceptedReturned));
    const items=table([tr('أمر التعاقد'),tr('الصنف'),tr('مستودع المورّد'),tr('مستودع الإنتاج التام'),tr('نهاية مخططة'),
      tr('الكمية قبل الفاقد'),tr('المنجز'),tr('المستلم'),...(returned?[tr('مرتجع المقبول')]:[]),tr('مرفوضات بانتظار الإرجاع'),
      tr('المتبقي'),tr('سعر الوحدة'),tr('الأجرة المقدّرة'),...(returned?[tr('الأجرة المستردة')]:[]),tr('الأجرة الفعلية')],
      r.lines.map(l=>[link('subcontracting-order',l.order)+'<small>'+ui.stock.link('bom-search',l.bom,{term:l.bom},'stock-text')+'</small>',
        E(itemName(l.item))+'<small>'+E(l.unit)+'</small>',E(locName(l.wip)),E(locName(l.target)),due(r,l.plannedEnd,remaining(l)>0),
        Q(units(l.qty)),Q(units(l.processed)),Q(units(l.received)),...(returned?[Q(units(l.acceptedReturned))]:[]),
        Q(units(l.pendingRejected)),Q(r.cancelled?0:remaining(l)),E(l.rate),
        money(r,amount(r,l.amount)),...(returned?[money(r,amount(r,l.serviceCredit ?? 0))]:[]),money(r,amount(r,l.actual))]),{mobileLabels:true});
    const invoices=new Map((model.state.invoices ?? []).map(i=>[i.ref,i]));
    const expenses=r.lines.flatMap(l=>l.expenses.map(e=>{
      if (e.credit) return [link('subcontracting-order',l.order),E(e.date),
        refText(e.ref)+'<small>'+E(tr('الأجرة المستردة'))+'</small>',refText(e.invoice),
        money(r,-amount(r,String(e.amount).replace(/^-/u,''))),'—'];
      const invoice=invoices.get(e.ref);
      return [link('subcontracting-order',l.order),E(e.date),refText(e.ref),E(e.supplierBill || '—'),
        money(r,amount(r,e.amount)),!invoice?'—':invoice.balance?money(r,invoice.balance):pill(tr('مسددة'),'closed')];
    }));
    return header(r.code,title()+' · '+r.date,ui.stock.link(view,tr('رجوع'))+buttons())+
      panel(tr('تفاصيل الأمر'),model.state.name,list(facts))+
      panel(tr('بنود الخدمة'),tr('يشمل المنجز الفاقد. المستلم هو صافي الإنتاج السليم.'),items)+
      panel(tr('فواتير المصروف'),r.currency,table([tr('أمر التعاقد'),tr('التاريخ'),tr('فاتورة المصروف'),
        tr('رقم فاتورة المورد'),tr('الأجرة الفعلية'),tr('الرصيد المستحق')],expenses,{mobileLabels:true,
        empty:tr('لا توجد فواتير مصروف مرتبطة'),hint:tr('تُنشأ فاتورة مصروف للمورّد عند تسجيل أجرة موجبة.')}));
  }

  function render(_,params,exporting=false) {
    if (!finance()) return '';
    const records=purchaseRows(),selected=records.find(r=>r.code===params.get('ref'));
    if (selected) return exporting?download([selected]):detail(selected);
    const supplier=params.get('supplier'),statusFilter=params.get('status');
    const selectedRows=records.filter(r=>(!supplier || r.supplier===supplier) && (!statusFilter || r.status===statusFilter) &&
      matches(params,r.code,r.supplier,r.rootOrder,...r.lines.flatMap(l=>[l.order,l.bom,l.item,itemName(l.item),
        locName(l.wip),locName(l.target),...l.expenses.flatMap(e=>[e.ref,e.supplierBill,e.invoice])])))
      .sort((a,b)=>b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
    if (exporting) return download(selectedRows);
    const suppliers=[...new Set(records.map(r=>r.supplier))].sort().map(name=>[name,name]);
    const register=table([tr('المرجع'),tr('التاريخ'),tr('المورّد'),tr('خطة الإنتاج'),tr('البنود'),tr('نهاية مخططة'),
      tr('الأجرة المقدّرة'),tr('الأجرة الفعلية'),tr('الحالة')],selectedRows.map(r=>[
        link(view,r.code),E(r.date),E(r.supplier),link('work-order',r.rootOrder),F(r.lines.length),due(r,r.plannedEnd),
        total(r,'amount')+' '+E(r.currency),total(r,'actual')+' '+E(r.currency),status(r)]),
      {mobileLabels:true,empty:tr('لا توجد أوامر مطابقة'),hint:tr('اعتمد خطة إنتاج فيها تجميعات مسندة إلى مقاول.')});
    return header(title(),model.state.name+' · '+model.month,
      ui.stock.link('work-order',tr('أوامر التصنيع'))+ui.stock.link('subcontracting-order',tr('أوامر التعاقد من الباطن'))+
      (selectedRows.length?buttons():''))+
      filters(params,statuses(),[sf('supplier',tr('المورّد'),suppliers,supplier,false)])+
      panel(title()+' · '+F(selectedRows.length),tr('تُجمع خدمات كل مقاول في أمر شراء واحد لكل خطة إنتاج.'),register);
  }

  function action(name) {
    if (finance() && name===exportAction)
      return render(view,new URLSearchParams(model.stockPath.split('?')[1]),true);
  }
  return {render,action};
}
