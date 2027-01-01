import { stockDiagnostics } from '../../../public/stock-diagnostics.js';
import { simpleItemBalance,serialBatchBalance } from '../../../public/stock-detail-reports.js';
import { bundleOptions } from '../../../public/invoice-stock.js';
import { stockPriceCurrencies } from '../../../public/stock-pricing.js';
import { productRows, stockPeriod, traceRows, splitCandidates } from '../../../public/stock-products.js';
import { movementKey } from '../../../public/stock-trace.js';
import { ledgerDate } from '../../../public/ledger-filters.js';
import { stockControls } from './shared.js';
import { stockOperation } from './report-data.js';

// Columns drive the visible table, its filters and the CSV export together.
const layout={
  'item-balance-simple':'item groupName brand description location unit qty',
  'serial-batch-balance':'item location batch numbers unit opening incoming outgoing qty openingValue value',
  'warehouse-item-age':'location item unit qty average oldest newest value last',
  'total-stock-summary':'item unit qty reserved available value',
  'stock-summary':'item location unit opening incoming outgoing qty openingValue value',
  'recommended-reorder':'item location unit demand daily lead safety level suggested',
  'reserved-stock':'request date item location unit purpose remaining status',
  'product-bundle-balance':'product name location item unit required qty reserved available possible bundles',
  'serial-batch-summary':'date ref bundle item location destination type batch serial serials qty unit',
  'serial-status':'serial item batch first date ref location status warranty service',
  'serial-ledger':'date serial item ref type batch location destination qty',
  'serial-warranty':'serial item location first warranty daysLeft status',
  'serial-service':'serial item location first service daysLeft status',
  'batch-history':'batch item location unit opening incoming outgoing qty',
  'available-batches':'batch item location unit qty manufactured expiry status',
  'available-serials':'serial item batch location first expiry warranty service',
  'batch-split-tree':'batch parent item ref date unit allocated qty expiry',
  'transfer-requests':'request date due item location destination unit qty fulfilled remaining status',
  'items-to-request':'item location unit qty projected level shortage reorder',
  'delayed-items':'request item location destination purpose due delay unit qty fulfilled remaining',
  'item-price-stock':'item location unit qty available list party buying rate currency',
  'price-list-rates':'item list party buying unit rate currency from to status',
  'item-where-used':'item source reference date location destination type qty unit',
  'product-bundle':'product name item unit required status',
  'cancelled-vouchers':'date ref type item location qty value',
  'stock-valuation-comparison':'date ref item location destination qty balance expected difference value expectedValue variance balanceValue expectedBalance balanceDelta actualRate expectedRate status',
  'ledger-variance':'date ref item location balance expected difference balanceValue expectedBalance variance',
  'ledger-invariants':'date ref type item location destination status qty balance value balanceValue',
  'balance-errors':'date ref type item location qty balance expected difference',
  'value-errors':'date ref type item location balance value balanceValue expectedBalance variance',
  'serial-valuation':'date ref serial item batch location value expectedValue variance',
  'bundle-errors':'date ref item location qty allocated difference status',
  'fifo-comparison':'date ref item location queue expected balance difference',
  'batch-comparison':'item location unit qty counted difference',
  'serial-comparison':'item location unit qty serials difference',
  'negative-batches':'date ref item location batch qty balance',
};
const money=new Set(['value','openingValue','expectedValue','balanceValue','expectedBalance','variance']);
const amounts=new Set('qty reserved available opening incoming outgoing demand daily safety level suggested remaining required allocated fulfilled projected shortage reorder balance expected difference queue counted'.split(' '));
const integers=new Set('oldest newest lead delay serials daysLeft possible bundles'.split(' '));
const terms=new Set(['serial-status','serial-warranty','serial-service']);
const editable=new Set([...terms,'product-bundle','price-list-rates','batch-split-tree']);
const ranged=new Set(['stock-summary','recommended-reorder','serial-batch-summary','serial-batch-balance','serial-ledger','batch-history','item-where-used']);
const master=new Set(['product-bundle','price-list-rates']);

function headings(tr) {
  return {
    groupName:tr('مجموعة الصنف'),brand:tr('العلامة التجارية'),description:tr('الوصف'),numbers:tr('الأرقام التسلسلية'),
    date:tr('التاريخ'), location:tr('المستودع'), destination:tr('الموقع المستلم'), item:tr('الصنف'), unit:tr('وحدة المخزون'),
    qty:tr('الكمية'), available:tr('المتاح'), reserved:tr('المحجوز'), value:tr('القيمة'), average:tr('متوسط العمر بالأيام'),
    oldest:tr('الأقدم'), newest:tr('الأحدث'), last:tr('آخر حركة'), opening:tr('كمية الافتتاح'), incoming:tr('الوارد'),
    outgoing:tr('الصادر'), openingValue:tr('قيمة المخزون الافتتاحي'), lead:tr('مهلة التوريد بالأيام'), safety:tr('مخزون الأمان'),
    level:tr('حد إعادة الطلب'), suggested:tr('حد إعادة الطلب المقترح'), demand:tr('الاستهلاك والمبيعات'), daily:tr('المتوسط اليومي'),
    request:tr('طلب مواد'), purpose:tr('الغرض'), status:tr('الحالة'), remaining:tr('المتبقي'), product:tr('حزمة المنتج'),
    name:tr('الاسم'), required:tr('الكمية لكل حزمة'), possible:tr('الحزم الممكنة من المكوّن'), bundles:tr('الحزم المتاحة'),
    ref:tr('المرجع'), bundle:tr('حزمة التسلسل والدفعة'), batch:tr('رقم الدفعة'), serial:tr('الرقم التسلسلي'),
    type:tr('النوع'), serials:tr('عدد الأرقام التسلسلية'), first:tr('أول استلام'), warranty:tr('انتهاء الضمان'),
    service:tr('انتهاء عقد الخدمة'), daysLeft:tr('الأيام المتبقية'), manufactured:tr('تاريخ التصنيع'), expiry:tr('تاريخ الانتهاء'),
    parent:tr('الدفعة الأصلية'), allocated:tr('الكمية الموزعة'), due:tr('تاريخ الحاجة'), fulfilled:tr('المنفذ'),
    projected:tr('الكمية المتوقعة'), shortage:tr('العجز'), reorder:tr('الكمية المقترحة'), delay:tr('أيام التأخير'),
    list:tr('قائمة الأسعار'), party:tr('الطرف'), buying:tr('النوع'), rate:tr('سعر الوحدة'), currency:tr('العملة'), from:tr('من تاريخ'), to:tr('إلى تاريخ'),
    source:tr('المصدر'), reference:tr('المرجع'), balance:tr('الرصيد بعد الحركة'), expected:tr('الرصيد المحسوب'),
    expectedValue:tr('القيمة المحسوبة'), variance:tr('فرق القيمة'), difference:tr('فرق الكمية'),
    balanceValue:tr('قيمة الرصيد'), expectedBalance:tr('قيمة الرصيد المحسوبة'), queue:tr('رصيد طبقات المستودع'), counted:tr('الكمية المتتبّعة'),
    actualRate:tr('معدل التقييم'),expectedRate:tr('معدل التقييم المحسوب'),balanceDelta:tr('الفرق في قيمة الرصيد'),
  };
}
function statusLabels(tr) {
  return {
    active:tr('نشط'), disabled:tr('معطّل'), future:tr('لاحق'), submitted:tr('معتمدة'), partial:tr('منفّذ جزئيًا'),
    reserved:tr('محجوز'), picked:tr('تم الانتقاء'), expired:tr('منتهي الصلاحية'), available:tr('متاح'),
    issued:tr('صادر'), soon:tr('قريب الانتهاء'), valid:tr('ساري'), none:tr('بدون تاريخ انتهاء'),
    matched:tr('مطابق'), mismatch:tr('غير مطابق'), cancelled:tr('ملغاة'), negative:tr('رصيد سالب'),
    transfer:tr('نقل مخزني'), quantity:tr('فرق الكمية'), value:tr('فرق القيمة'), residual:tr('قيمة الرصيد'),
    cost:tr('التكلفة'), invalid:tr('غير مطابق'),
  };
}

export function createExtendedReports(ui) {
  const {model}=ui;
  const {E,Q,M,N,F}=ui.format;
  const {tr}=ui.i18n;
  const {finance}=ui.permissions;
  const {btn,table,header,panel,pill,csv,refText}=ui.widgets;
  const {sf,tf,df,nf,flag,field,formHTML,newRef}=ui.fields;
  const {rows,attrs,chooseItems,locations,asOf,filters,matches}=stockControls(ui);
  const current=(kind,id)=>rows(kind).find(row=>row.code===id);
  const splitHint=()=>tr('اربط حصتين موزعتين مسبقًا على دفعتين من بند الاستلام نفسه. لا يغيّر الربط الرصيد.');
  const productHint=()=>tr('يحدد أقل مكوّن متاح عدد الحزم الممكنة في كل مستودع بعد خصم الحجوزات.');
  let active;

  function render(view,params=new URLSearchParams(),exporting=false) {
    const sections=ui.stock.sections();
    const section=sections.find(s=>s.links.some(link=>link.view===view));
    if (!section || !Object.hasOwn(layout,view)) return '';
    const financial=finance(), audit=section.id==='audit';
    if (!financial && (audit || ['item-price-stock','price-list-rates'].includes(view))) return '';
    const titles=new Map(sections.flatMap(s=>s.links.map(link=>[link.view,link.label])));
    const titleOf=id=>titles.get(id) ?? id;
    const title=titleOf(view), labels=headings(tr), states=statusLabels(tr);
    const columns=layout[view].split(' ').filter(key=>financial || !money.has(key));
    const item=params.get('item'),location=params.get('location'),batch=params.get('batch'),status=params.get('status');
    const hasFrom=ranged.has(view) || audit && !['batch-comparison','serial-comparison'].includes(view);
    const end=asOf(), start=model.state.start;
    const valid=day=>ledgerDate(day) && day>=start && day<=end;
    const to=valid(params.get('to')) ? params.get('to') : end;
    const from=hasFrom && valid(params.get('from')) ? params.get('from') : start;
    const criteria={from,to,location,batch,financial};
    const state=stockPeriod(model.state,to);
    const detailed=view==='serial-batch-balance',simple=view==='item-balance-simple';
    const report=detailed?serialBatchBalance(state,criteria):simple?simpleItemBalance(state,criteria):
      audit?stockDiagnostics(view,state,criteria):section.id==='trace'?traceRows(view,state,criteria):
      {rows:productRows(view,state,criteria)};
    const inventory=new Map((simple?state.items:state.inventory).map(row=>[row.code,row]));
    const sites=new Map(state.locations.map(row=>[row.code,row.name]));
    const site=id=>sites.get(id) ?? id;
    const itemName=id=>inventory.get(id)?.name ?? id;
    const comparison=view==='stock-valuation-comparison';
    const statuses=comparison?{first:tr('أول فرق لكل صنف ومستودع')}:{};
    const seen=new Set();
    const data=report.rows.filter(row=>{
      if (row.status) statuses[row.status]=states[row.status];
      const first=comparison && status==='first';
      if (item && row.item!==item || status && columns.includes('status') && row.status!==(first?'mismatch':status)) return false;
      if (view==='serial-ledger' && params.get('serial') && row.serial!==params.get('serial')) return false;
      if (detailed && params.get('serial') && !row.numbers.includes(params.get('serial'))) return false;
      if (batch && view!=='batch-split-tree' && columns.includes('batch') && row.batch!==batch) return false;
      if (location && columns.includes('location') && row.location!==location && row.destination!==location) return false;
      if (comparison) {
        row.balanceDelta=row.balanceValue-row.expectedBalance;
        if (row.balance) row.actualRate=row.balanceValue*1000/row.balance/state.moneyScale;
        if (row.expected) row.expectedRate=row.expectedBalance*1000/row.expected/state.moneyScale;
      }
      if (!matches(params,...columns.map(key=>row[key]),itemName(row.item),site(row.location),site(row.destination),row.price)) return false;
      if (first) {
        const key=JSON.stringify([row.item,row.location]);
        if (seen.has(key)) return false;
        seen.add(key);
      }
      return true;
    });
    const link=(id,text,query)=>ui.stock.link(id,text,query,'stock-text');
    const purpose={purchase:tr('شراء مواد'),transfer:tr('نقل مخزني'),issue:tr('استهلاك فعلي'),
      production:tr('تصنيع'),'work-order':tr('تصنيع'),'subcontracting-order':tr('تعاقد من الباطن')};
    function cell(row,key) {
      if (key==='numbers') {
        if (exporting) return row.numbers.join(', ');
        if (!row.numbers.length) return '—';
        const numbers=row.numbers.map(serial=>link('serial-ledger',serial,{serial,to})).join(' · ');
        return row.numbers.length<=3?numbers:`<details><summary>${E(F(row.numbers.length))}</summary>${numbers}</details>`;
      }
      if (detailed && key==='batch' && !row.batch) return tr('الإجمالي');
      if (row.unit==='bundle') {
        if (key==='unit') return tr('حزمة');
        if (key==='item') {
          const label=rows('product').find(p=>p.code===row.item)?.name || row.item;
          return exporting?row.item+' · '+label:link('product-bundle',label,{term:row.item})+'<br>'+refText(row.item);
        }
      }
      const value=key==='unit' ? inventory.get(row.item)?.unit ?? row.unit : row[key];
      if (value==null || value==='') return exporting?'':'—';
      if (amounts.has(key)) return exporting?value/1000:Q(value);
      if (money.has(key) || key==='balanceDelta') return exporting?value/state.moneyScale:M(value);
      if (key==='actualRate' || key==='expectedRate') return exporting?value:N(value,6);
      if (integers.has(key) || key==='average' || key==='rate')
        return exporting?Number(value):N(value,key==='average'?1:key==='rate'?4:0);
      if (key==='item') return exporting?value+' · '+itemName(value):
        (detailed && row.batch?'↳ ':'')+link('stock-ledger',itemName(value),{item:value,from,to,
          ...((detailed || simple) && row.location && {location:row.location}),...(detailed && row.batch && {batch:row.batch})})+
          '<br>'+refText(value);
      if (key==='status') return exporting?states[value]:pill(states[value],
        ['active','matched','valid','available','picked'].includes(value)?'closed':'neutral');
      const text=key==='buying'?(value?tr('شراء'):tr('بيع')):key==='source'?titleOf(value):
        key==='type'?stockOperation(row,model.TYPE,tr):key==='purpose'?purpose[value]:
        ['location','destination'].includes(key)?site(value):value;
      if (exporting) return text;
      if (key==='product') return link('product-bundle-balance',value,{term:value,to});
      if (key==='serial' && view!=='serial-batch-summary') return link('serial-ledger',value,{serial:value,to});
      if (key==='batch') return (row.depth?'↳ '.repeat(Math.min(row.depth,8)):'')+link('batch-history',value,{batch:value,to});
      if (key==='ref') return link('stock-ledger',value,{ref:value,item:row.item,from:start,to});
      if (['request','reference'].includes(key) && ['work-order','subcontracting-order'].includes(row.source))
        return link(row.source,value,{ref:value});
      if (key==='reference') return link(row.source,value,row.source==='stock-ledger'?{ref:value,from:start,to}:{term:value});
      if (key==='request') return link('material-request',value,{term:value});
      return E(text);
    }
    const heads=columns.map(key=>labels[key]);
    if (exporting) return csv(view,heads,data.map(row=>columns.map(key=>cell(row,key))));
    const priceView=['price-list-rates','item-price-stock'].includes(view);
    const choices=simple?state.items.map(i=>[i.code,i.name+' · '+i.code]):chooseItems();
    const extras=[sf('item',labels.item,choices.concat(priceView?bundleOptions(state,tr):[]),item,false)];
    if (columns.includes('location') || view==='total-stock-summary')
      extras.push(sf('location',labels.location,locations(),location,false));
    if (columns.includes('batch'))
      extras.push(sf('batch',labels.batch,rows('batch').map(b=>[b.code,b.code]),batch,false));
    if (view==='serial-ledger' || detailed) extras.push(tf('serial',labels.serial,params.get('serial') || '',false));
    if (hasFrom) extras.push({...df('from',labels.from,from),min:start,max:end});
    if (view!=='product-bundle') extras.push({...df('to',labels.to,to),min:start,max:end});
    const controls=filters(params,columns.includes('status')?statuses:null,extras);
    if (from>to) return header(title,tr('راجع تاريخي البداية والنهاية.'))+controls;
    const actions=[];
    if (comparison && financial) actions.push(ui.stock.link('dimension-valuation',tr('تقييم المخزون حسب الأبعاد'),
      {item:item || '',location:location || '',from,to,type:'ledger',status:status==='first'?'first':''}));
    if (comparison) actions.push(ui.stock.link('repost-item-valuation',tr('إعادة ترحيل تقييم الصنف'),item?{term:item}:{}));
    if (financial && master.has(view)) actions.push(btn(tr('إضافة'),view==='product-bundle'?'stock-extra-product':'stock-extra-price','','primary','plus'));
    if (financial && view==='batch-split-tree') actions.push(btn(tr('ربط حزمة'),'stock-extra-split','','primary','plus'));
    if (view==='product-bundle') actions.push(ui.stock.link('product-bundle-balance',titleOf('product-bundle-balance')));
    if (view==='product-bundle-balance') actions.push(ui.stock.link('product-bundle',titleOf('product-bundle')));
    if (view==='item-price-stock') actions.push(ui.stock.link('price-list-rates',titleOf('price-list-rates')));
    if (['serial-warranty','serial-service'].includes(view)) actions.push(ui.stock.link('serial-status',titleOf('serial-status')));
    if (view==='recommended-reorder') actions.push(ui.stock.link('reorder',titleOf('reorder')));
    if (view==='batch-split-tree') actions.push(ui.stock.link('serial-and-batch-bundle',titleOf('serial-and-batch-bundle')));
    const buttons=financial && editable.has(view) || view==='items-to-request';
    if (buttons) heads.push(tr('الإجراءات'));
    function rowAction(row) {
      if (terms.has(view)) return btn(tr('تعديل'),'stock-extra-coverage',row.serial,'small','edit');
      if (view==='batch-split-tree') return row.split?btn(tr('إلغاء'),'stock-extra-cancel',row.split,'small ghost'):'—';
      if (view==='items-to-request') return btn(tr('طلب مواد'),'stock-extra-request',JSON.stringify([row.item,row.location,row.reorder]),'small');
      const kind=row.product?'product':'price', code=row.product || row.price;
      return btn(tr('تعديل'),'stock-extra-'+kind,code,'small','edit')+(row.status==='disabled'?'':
        btn(tr('تعطيل'),'stock-extra-disable',JSON.stringify([kind,code]),'small ghost'));
    }
    const hint=detailed?[tr('صف الإجمالي يشمل الدفعات التابعة له. لا تجمع المستويين.'),
        financial?tr('تُوزّع قيمة المستودع على الدفعات بنسبة كمية كل دفعة.'):''].filter(Boolean).join(' '):
      comparison?tr('تخص الأرصدة ومعدلات التقييم الصنف على مستوى المزرعة، ويُحسب أول فرق حسب مستودع الحركة.'):
      view==='batch-split-tree'?splitHint():view.startsWith('product-bundle')?productHint():
      view==='recommended-reorder'?tr('متوسط الاستهلاك والمبيعات اليومي × مهلة التوريد + مخزون الأمان.'):
      view==='serial-valuation'?tr('تُقارن تكلفة الصرف بتكلفة استلام الرقم التسلسلي. قد تفسّر طريقة التقييم بعض الفروق.'):
      view==='available-batches' || view==='available-serials'?tr('أرصدة التتبع قبل خصم حجوزات الصنف، باستثناء الدفعات المنتهية.'):'';
    const warning=report.invalid?tr('راجع كميات التتبع والدفعة والأرقام التسلسلية للحركة {ref}.',{ref:report.invalid}):'';
    const tools=btn(tr('تصدير CSV'),'stock-extra-export',view,'small','download')+btn(tr('طباعة'),'stock-extra-print','','small','audit');
    function page(n,all=false) {
      const start=all?0:n*100, end=all?data.length:Math.min(start+100,data.length);
      const body=data.slice(start,end).map(row=>{
        const cells=columns.map(key=>cell(row,key));
        if (buttons) cells.push(rowAction(row));
        return cells;
      });
      const html=table(heads,body,{mobileLabels:true,empty:tr('لا توجد نتائج'),hint:warning || tr('مسح عوامل التصفية')});
      if (data.length<=100 || all) return html;
      return html+'<div class="stock-report-page actions">'+(n?btn(tr('السابق'),'stock-extra-page',n-1,'small'):'')+
        '<bdi dir="ltr">'+F(start+1)+'–'+F(end)+' / '+F(data.length)+'</bdi>'+
        (end<data.length?btn(tr('التالي'),'stock-extra-page',n+1,'small'):'')+'</div>';
    }
    active={page,n:0,state:model.state,financial,view,params};
    return header(title,hint,actions.join(''))+panel(title+' · '+data.length,warning,controls+
      '<div data-stock-extra-table>'+page(0)+'</div>',tools);
  }

  function productLine(index,line={}) {
    return `<fieldset class="stock-line" data-line="${index}">
      ${field(sf('item'+index,tr('الصنف'),chooseItems(),line.item))}
      ${field(nf('qty'+index,tr('الكمية لكل حزمة'),line.qty ?? '1','0.001','0.001'))}
      ${btn(tr('حذف'),'stock-extra-remove','','small ghost','trash')}</fieldset>`;
  }
  function syncProduct(form) {
    const lines=form.querySelectorAll('[data-line]');
    for (const line of lines) line.querySelector('button').disabled=lines.length===1;
    form.querySelector('[data-action=stock-extra-add]').disabled=lines.length>=100;
  }
  function restore(form,previous) {
    const lines=[...previous.querySelectorAll('[data-line]')];
    form.querySelector('.stock-lines').innerHTML=lines.map(line=>{
      const i=Number(line.dataset.line);
      return productLine(i,{item:previous.elements.namedItem('item'+i).value,qty:previous.elements.namedItem('qty'+i).value});
    }).join('');
    form.elements.code.value=previous.elements.code.value;
    syncProduct(form);
  }
  function splitDialog() {
    const links=splitCandidates(model.state.stockRecords,model.state.materialMoves);
    const parents=new Map(rows('split').filter(row=>!row.cancelled).map(row=>[row.child,row.parent]));
    const choices=new Map(), first=new Map();
    for (const link of links) {
      if (!first.has(link.batch) || first.get(link.batch)>link.date) first.set(link.batch,link.date);
      const key=movementKey(link);
      if (!choices.has(key)) choices.set(key,new Set());
      choices.get(key).add(link.batch);
    }
    const eligible=links.filter(row=>choices.get(movementKey(row)).size>1);
    const options=eligible.map(row=>[row.code,[row.batch,row.ref,row.item,row.qty/1000,row.code].join(' · ')]);
    if (!options.length) return ui.fields.dialog(tr('شجرة تقسيم الدفعات'),splitHint(),
      ui.stock.link('serial-and-batch-bundle',tr('حزمة التسلسل والدفعة')));
    ui.fields.dialog(tr('شجرة تقسيم الدفعات'),splitHint(),formHTML('stock-extra-split',[
      {...tf('code',tr('المرجع'),newRef('SPL')),readOnly:true},
      sf('parentBundle',tr('الدفعة الأصلية'),options),sf('childBundle',tr('الدفعة الفرعية'),options),
    ],'',attrs()));
    const form=ui.root.querySelector('#stock-extra-split');
    const lookup=new Map(eligible.map(link=>[link.code,link]));
    function sync() {
      const parent=lookup.get(form.elements.parentBundle.value);
      const forbidden=new Set();
      for (let id=parent?.batch;id && !forbidden.has(id);id=parents.get(id)) forbidden.add(id);
      const child=form.elements.childBundle;
      for (const option of child.options) {
        const row=lookup.get(option.value);
        if (!row) continue;
        option.disabled=!parent || forbidden.has(row.batch) || parents.has(row.batch) ||
          first.get(row.batch)!==row.date || movementKey(row)!==movementKey(parent);
        if (option.disabled && option.selected) child.value='';
      }
    }
    form.addEventListener('change',sync);
    form.addEventListener('draft-restored',sync);
    sync();
  }

  function dialog(name,id) {
    if (!finance()) return;
    if (name==='stock-extra-split') return splitDialog();
    if (name==='stock-extra-coverage') {
      const serial=traceRows('serial-status',model.state,{to:asOf()}).rows.find(row=>row.serial===id);
      if (!serial) return;
      const row=current('coverage',id);
      const fields=[{...tf('code',tr('الرقم التسلسلي'),id),readOnly:true},
        {...df('warranty',tr('انتهاء الضمان'),serial.warranty,false),min:serial.first},
        {...df('service',tr('انتهاء عقد الخدمة'),serial.service,false),min:serial.first}];
      return ui.fields.dialog(tr('الضمان وعقد الخدمة'),serial.item+' · '+tr('أول استلام')+' '+serial.first,
        formHTML(name,fields,'',attrs(row)));
    }
    if (!['stock-extra-product','stock-extra-price'].includes(name)) return;
    const product=name==='stock-extra-product';
    const row=id?current(product?'product':'price',id):null;
    if (id && !row) return;
    const fields=[{...tf('code',tr('الرمز'),row?.code || newRef(product?'KIT':'RATE')),maxLength:50,readOnly:!!row}];
    const disabled=flag('disabled',tr('معطّل'),row?.disabled?'yes':'no');
    if (product) {
      fields.push({...tf('name',tr('الاسم'),row?.name),maxLength:120},disabled);
      const lines=row?.lines ?? [{}];
      const extra=`<div class="stock-lines">${lines.map((line,i)=>productLine(i,line)).join('')}</div>
        ${btn(tr('إضافة بند'),'stock-extra-add','','small','plus')}`;
      ui.fields.dialog(tr('حزمة المنتج'),productHint(),formHTML(name,fields,extra,attrs(row)));
      syncProduct(ui.root.querySelector('#stock-extra-product'));
      return;
    }
    const currencies=stockPriceCurrencies(model.state);
    fields.push(sf('item',tr('الصنف'),chooseItems().concat(bundleOptions(model.state,tr)),row?.item),
      {...tf('list',tr('قائمة الأسعار'),row?.list),maxLength:120},
      {...tf('party',tr('الطرف'),row?.party || '',false),maxLength:160,help:tr('اتركه فارغًا لتطبيق السعر على جميع الأطراف.')},
      sf('buying',tr('النوع'),[['no',tr('بيع')],['yes',tr('شراء')]],row?.buying?'yes':'no'),
      sf('currency',tr('العملة'),[...currencies].map(c=>[c,c]),row?.currency ?? model.state.baseCurrency),
      nf('rate',tr('سعر الوحدة'),row?.rate,'0.0001','0.0001'),
      df('from',tr('من تاريخ'),row?.from || asOf()),df('to',tr('إلى تاريخ'),row?.to,false),disabled);
    ui.fields.dialog(tr('قائمة الأسعار'),tr('بوحدة المخزون'),formHTML(name,fields,'',attrs(row)));
    const f=ui.root.querySelector('#stock-extra-price').elements;
    function direction() {
      const item=model.state.items.find(i=>i.code===f.namedItem('item').value);
      const buy=f.buying.querySelector('[value=yes]');
      const sell=f.buying.querySelector('[value=no]');
      buy.disabled=!!f.namedItem('item').value && (!item || item.isPurchaseItem===false ||
        item.linkedToFlock && ['eggs','manure'].includes(item.flockProduct));
      sell.disabled=item?.isSalesItem===false;
      if (buy.disabled && !sell.disabled) f.buying.value='no';
      if (sell.disabled && !buy.disabled) f.buying.value='yes';
    }
    f.namedItem('item').addEventListener('change',direction);
    function availableCurrencies() {
      const allowed=stockPriceCurrencies(model.state,f.from.value);
      for (const option of f.currency.options) option.disabled=!!option.value && !allowed.has(option.value);
      f.currency.setCustomValidity(f.currency.value && !allowed.has(f.currency.value)?tr('افتح حسابًا لهذه العملة أولًا.'):'');
    }
    f.from.addEventListener('input',availableCurrencies);
    f.currency.addEventListener('input',availableCurrencies);
    f.currency.form.addEventListener('draft-restored',availableCurrencies);
    availableCurrencies();
    direction();
    return;
  }

  async function action(name,id,el) {
    if (['stock-extra-print','stock-extra-page','stock-extra-export'].includes(name)) {
      if (!active || active.state!==model.state || active.financial!==finance()) return;
      if (name==='stock-extra-export') return render(active.view,active.params,true);
      const target=ui.root.querySelector('[data-stock-extra-table]');
      if (name==='stock-extra-print') {
        target.innerHTML=active.page(0,true);
        try { window.print(); } finally { target.innerHTML=active.page(active.n); }
        return;
      }
      active.n=Number(id);
      target.innerHTML=active.page(active.n);
      return target.scrollIntoView({block:'start'});
    }
    if (name==='stock-extra-request') {
      const [item,location,qty]=JSON.parse(id);
      return ui.dialogs.openDialog('stock-request-new','',{item,location,qty:qty/1000});
    }
    if (!finance()) return;
    if (name==='stock-extra-disable') {
      const [kind,code]=JSON.parse(id), row=current(kind,code);
      if (row && await ui.fields.confirmAction(tr('تعطيل')+' · '+code+'؟'))
        return ui.stock.save({kind:'stock-'+kind,code,version:row.version,values:{disabled:true}});
      return;
    }
    if (name==='stock-extra-cancel') {
      const row=current('split',id);
      if (row && await ui.fields.confirmAction(tr('إلغاء')+' · '+row.parent+' / '+row.child+'؟'))
        return ui.stock.save({kind:'stock-split',code:id,version:row.version,values:{action:'cancel'}});
      return;
    }
    if (name==='stock-extra-add' || name==='stock-extra-remove') {
      const form=el.form;
      if (name==='stock-extra-remove') el.closest('[data-line]').remove();
      else {
        const list=form.querySelector('.stock-lines');
        list.insertAdjacentHTML('beforeend',productLine(Number(list.lastElementChild.dataset.line)+1));
        list.lastElementChild.querySelector('select').focus();
      }
      return syncProduct(form);
    }
    return ui.dialogs.openDialog(name,id);
  }

  function submit(form,raw) {
    if (!finance()) return;
    const {code,...values}=raw, version=Number(form.dataset.version);
    const kind=form.id.replace('stock-extra-','stock-');
    if (kind==='stock-product') {
      const lines=[...form.querySelectorAll('[data-line]')].map(({dataset:{line:i}})=>({item:raw['item'+i],qty:raw['qty'+i]}));
      return ui.stock.save({kind,code,version,values:{name:raw.name,disabled:raw.disabled==='yes',lines}});
    }
    if (kind==='stock-price') {
      values.buying=values.buying==='yes';
      values.disabled=values.disabled==='yes';
    }
    return ui.stock.save({kind,code,version,values});
  }

  return {render,dialog,action,submit,restore};
}
