import {receivableReport} from './receivable-report.js';
import {discountLabel} from '../ledger/payment-terms.js';
import {receivableControls,reportPartyTypes} from './receivable-controls.js';
import {payableViews,receivableSelections} from '../../../../public/receivable-filters.js';
import {currencyPrecision,moneyScale} from '../../../../public/base-currency.js';

const joined=items=>items.filter(Boolean).join(' · ');
const scale=row=>10**row.precision;
function ageLabels(tr,ranges) {
  return [tr('لم يحن الاستحقاق'),...ranges.map((end,i)=>(i?ranges[i-1]+1:0)+'–'+end),
    (ranges.at(-1)+1)+'+'];
}

function reportColumns(ctx,f) {
  const {tr}=ctx;
  const cols=[];
  const add=(key,title,kind='text')=>cols.push({key,title,kind});
  const amount=(key,title)=>add(key,title,'amount');
  if (!f.summary) add('ref',tr('رقم السند'));
  add('party',tr('الطرف'));
  if (f.summary) {
    add('partyType',tr('نوع الطرف'));
    add('count',tr('عدد المستندات'),'number');
    amount('advanceAmount',tr('دفعة مقدمة'));
  }
  else {
    add('date',tr('تاريخ الترحيل'));
    if (f.payable) {
      add('billNo',tr('رقم فاتورة المورد'));
      add('billDate',tr('تاريخ فاتورة المورد'));
    }
    add('due',tr('تاريخ الاستحقاق'));
    if (f.flags.has('terms')) {
      add('term',tr('شرط الدفع'));
      if (f.rows.some(row=>row.discountType)) {
        add('discount',tr('خصم السداد المبكر'));
        add('discountDate',tr('آخر يوم للخصم'));
      }
      amount('invoiceGrandTotal',tr('إجمالي الفاتورة'));
    }
  }
  amount('invoiced',tr('المبلغ المفوتر'));
  amount('paid',tr('المسدد'));
  if (f.rows.some(row=>row.discounted)) {
    amount('discounted',tr('الخصم المطبق'));
    amount('netPaid',tr('المسدد بعد الخصم'));
  }
  amount('credit',f.payable?tr('الإشعارات المدينة والمرتجعات'):tr('الإشعارات الدائنة'));
  amount('outstanding',tr('المبلغ المتبقي'));
  if (f.summary && f.flags.has('glBalance')) {
    amount('glBalance',tr('رصيد دفتر الأستاذ العام'));
    amount('difference',tr('الفرق'));
  }
  add('currency',tr('العملة'));
  if (!f.summary) add('age',tr('العمر بالأيام'),'number');
  ageLabels(tr,f.ranges).forEach((title,i)=>amount(i?'range'+i:'notDue',title));
  amount('totalDue',tr('إجمالي المستحق'));
  if (f.flags.has('future')) {
    if (!f.summary) add('futureRefs',tr('مراجع الدفعات اللاحقة'));
    amount('future',tr('المبالغ المسددة لاحقًا'));
    amount('remaining',tr('المتبقي بعد السداد اللاحق'));
  }
  if (f.payable) add('supplierGroup',tr('مجموعة الموردين'));
  if (f.summary && !f.payable) {
    add('territory',tr('المنطقة'));
    add('customerGroup',tr('مجموعة العملاء'));
    if (f.flags.has('sales')) add('salesPerson',tr('مندوب المبيعات'));
  }
  if (f.summary) return cols;
  add('type',tr('نوع المستند'));
  add('account',f.payable?tr('حساب الذمم الدائنة'):tr('حساب الذمم المدينة'));
  add('partyType',tr('نوع الطرف'));
  add('contact',f.payable?tr('جهة اتصال المورد'):tr('جهة اتصال العميل'));
  add('center',tr('مركز تكلفة'));
  add('project',tr('المشروع'));
  add('book',tr('دفتر مالي'));
  add('order',f.payable?tr('أمر الشراء'):tr('أمر شراء العميل'));
  if (f.flags.has('delivery')) add('delivery',f.payable?tr('إشعارات الاستلام'):tr('إشعارات التسليم'));
  if (f.payable) add('hold',tr('إيقاف السداد'));
  else {
    add('territory',tr('المنطقة'));
    add('customerGroup',tr('مجموعة العملاء'));
    if (f.flags.has('sales') || f.multi.salesPerson) add('salesPerson',tr('مندوب المبيعات'));
    if (f.multi.salesPartner || f.flags.has('sales')) add('salesPartner',tr('شريك المبيعات'));
  }
  if (f.flags.has('remarks')) add('remarks',tr('الملاحظات'));
  if (f.flags.has('revalue') && f.flags.has('currency') && !f.flags.has('terms'))
    amount('baseOutstanding',tr('رصيد السند بعملة المزرعة'));
  return cols;
}

function value(ctx,row,key) {
  if (key.startsWith('range')) return row.buckets[Number(key.slice(5))-1];
  switch (key) {
    case 'party':return row.party || ctx.tr('دون تحديد');
    case 'partyType':return reportPartyTypes(ctx.tr,payableViews.includes(ctx.view))[row.partyType] || '';
    case 'type':return row.employeeAdvance?ctx.tr('سلفة موظف'):ctx.TYPE?.[row.type] || row.meta?.voucherType || row.type || '';
    case 'hold':return row.hold?joined([ctx.tr('موقوفة السداد'),row.hold.releaseDate,row.hold.reason]):'';
    case 'account':return row.accounts?.join('، ') || '';
    case 'delivery':return row.delivery?.join('، ') || '';
    case 'term':return joined([row.term,row.termIndex && String(row.termIndex),row.percent && row.percent+'%']);
    case 'discount':return discountLabel(row,row.invoice?.foreign?.currency ?? row.currency);
    case 'netPaid':return row.netPaid ?? row.paid;
    case 'futureRefs':return row.futurePayments?.map(p=>joined([p.ref,p.date,p.referenceNo,p.referenceDate])).join('، ') || '';
    default:return row[key] ?? '';
  }
}

function reportRows(f) {
  if (f.summary) return f.groups.map(group=>group.total);
  if (!f.flags.has('group')) return f.rows;
  return f.groups.flatMap(group=>[...group.items,{...group.total,subtotal:true}]);
}

function exportRows(ctx,f,columns,rows) {
  const data=[];
  for (const [i,row] of rows.entries()) {
    if (ctx.arMatches && !ctx.arMatches.has(i)) continue;
    const cells=columns.map(({key,kind})=>{
      if (row.subtotal && key==='ref') return ctx.tr('الإجمالي');
      const n=value(ctx,row,key);
      return n!=='' && kind==='amount'?n/(key==='baseOutstanding'?moneyScale(ctx.state):scale(row)):n;
    });
    data.push(cells);
  }
  return ctx.csv(ctx.view+'-'+f.date,columns.map(col=>col.title),data);
}

function summary(ctx,f) {
  const {F,E,tr}=ctx;
  const colors=['#638477','#33836d','#4e80a0','#bf9348','#be7050','#984653'];
  const labels=ageLabels(tr,f.ranges);
  const card=(name,n,r)=>'<div><span>'+E(name)+'</span><strong><bdi class="num">'+
    E(F(n/scale(r),r.precision))+'</bdi> <small>'+E(r.currency)+'</small></strong></div>';
  const totals=f.totals.length?f.totals:[{currency:f.base,precision:currencyPrecision(ctx.state),invoiced:0,
    outstanding:0,paid:0,overdue:0,notDue:0,buckets:[]}];
  return totals.map(r=>{
    const values=[r.notDue,...r.buckets];
    const total=values.reduce((s,n)=>s+Math.abs(n),0);
    const slices=values.map((v,i)=>({label:labels[i],v,percent:total?Math.abs(v)*100/total:0,
      color:colors[i] || 'hsl('+(i*43%360)+' 40% 47%)'}));
    const chart=!total?'':'<figure class="panel ar-chart"><figcaption>'+E(f.payable?tr('توزيع أعمار الذمم الدائنة'):tr('توزيع أعمار الذمم'))+
      ' · '+E(r.currency)+'</figcaption><div class="ar-bar" aria-hidden="true">'+slices.map(s=>
        '<span style="width:'+s.percent+'%;background:'+s.color+'"></span>').join('')+'</div>'+
      '<div class="ar-legend">'+slices.map(s=>'<span><i aria-hidden="true" style="background:'+s.color+
        '"></i><bdi dir="auto">'+E(s.label)+'</bdi> <bdi class="num">'+E(F(s.v/scale(r),r.precision))+
        '</bdi> <small dir="ltr">'+E(F(s.percent,1))+'%</small></span>').join('')+'</div>'+
      (values.some(v=>v<0)?'<small>'+E(tr('تعتمد النسب على القيم المطلقة لشرائح الأعمار.'))+'</small>':'')+'</figure>';
    return '<div class="gl-balances">'+card(tr('المبلغ المفوتر'),r.invoiced,r)+card(tr('المسدد'),r.paid,r)+
      card(tr('المبلغ المتبقي'),r.outstanding,r)+card(tr('المبلغ المتأخر'),r.overdue,r)+'</div>'+chart;
  }).join('');
}

function drill(ctx,f,row) {
  const filters={...f.gl};
  if (row.accounts.length===1) filters.account=row.accounts[0];
  else filters.glMulti=JSON.stringify({...JSON.parse(filters.glMulti || '{}'),account:row.accounts});
  if (row.invoice) filters.against=row.ref;
  else if (!row.advance) filters.voucher=row.meta?.voucherRef || row.ref;
  else {
    if (row.advance.advanceAccount) filters.account=row.advance.advanceAccount;
    if (row.partyKey) filters.party=row.partyKey;
  }
  return ctx.link('general-ledger',row.accounts.join('، '),filters);
}

function detailLink(ctx,f,row,text) {
  const fields=Object.fromEntries(ctx.params);
  const multi=receivableSelections(fields[f.side+'Multi']);
  multi.party=[row.partyKey];
  delete fields.party;
  delete fields.section;
  fields[f.side+'Multi']=JSON.stringify(multi);
  fields[f.side+'Type']=row.partyType;
  return ctx.link(f.payable?'payables':'receivables',text,fields);
}

function reportTable(ctx,f,columns,rows) {
  const {E,F,tr,btn,link}=ctx;
  const events=new Set(ctx.state.events.map(e=>e.ref));
  const selectable=f.payable && !f.summary && rows.some(r=>r.event?.type==='purchase' && r.invoice);
  function actions(row) {
    const sale=row.event?.type==='sale';
    const purchase=row.event?.type==='purchase';
    const buttons=[];
    if (row.invoice?.balance>0 && row.outstanding>0 && f.date===f.limit && !row.hold)
      buttons.push(btn(f.payable?tr('سداد'):tr('قبض'),'settle',row.ref,'small','wallet'));
    if (sale) buttons.push(btn(tr('بيانات الذمم المدينة'),'acc-sales-receivable',row.ref,'small ghost'));
    if (purchase) buttons.push(btn(tr('بيانات الذمم الدائنة'),'acc-sales-payable',row.ref,'small ghost'));
    if (purchase || sale) buttons.push(btn(tr('طباعة الفاتورة'),'acc-invoice',row.ref,'small ghost'));
    return buttons.join(' ');
  }
  function cell(row,{key,kind},i) {
    const total=row.total || row.subtotal;
    if (total && i===0) return '<td>'+E(tr('الإجمالي'))+'</td>';
    if (total && kind==='text' && key!=='currency' && !(key==='party' && row.subtotal)) return '<td></td>';
    const n=value(ctx,row,key);
    let html=E(n);
    const number=kind!=='text' && n!=='';
    let raw;
    if (number) {
      const precision=kind==='number'?0:key==='baseOutstanding'?currencyPrecision(ctx.state):row.precision;
      raw=n/10**precision;
      html='<bdi class="num">'+E(F(raw,precision))+'</bdi>';
    } else if (!total) {
      if (key==='ref' && events.has(row.ref)) html=btn(row.ref,'detail',row.ref,'small ghost');
      if (key==='ref' && selectable && row.event?.type==='purchase' && row.invoice) {
        const installment=row.termIndex?' data-ap-term="'+E(row.termIndex)+'"':'';
        const check='<input type="checkbox" data-ap-select'+installment+' value="'+E(row.ref)+'" aria-label="'+
          E(tr('تحديد الفاتورة')+' '+row.ref+(row.termIndex?' · '+tr('القسط')+' '+row.termIndex:''))+'">';
        html='<span class="ap-choice">'+check+html+'</span>'+
          (row.hold?'<small class="bad">'+E(tr('موقوفة السداد'))+'</small>':'');
      }
      if (key==='party' && f.summary) html=detailLink(ctx,f,row,n);
      else if (key==='party' && row.partyKey && (f.payable || row.partyType==='customer'))
        html=link(f.payable?'suppliers':'customers',n,{party:row.partyKey,glTo:f.date,...(f.book?{book:f.book}:{}),
          ...(f.payable?{csType:row.partyType==='other'?'other':'supplier'}:{}),
          ...(f.account?{account:f.account}:{}),...(f.gl.glMulti?{csMulti:f.gl.glMulti}:{}),
          ...(!f.flags.has('revalue')?{csFlags:'ignoreFx'}:{})});
      if (key==='account') html=drill(ctx,f,row);
      if (key==='delivery') html=row.delivery.map(ref=>btn(ref,'acc-sales-delivery-view',ref,'small ghost')).join(' ');
      if (key==='futureRefs') html=row.futurePayments.map(p=>joined([
        events.has(p.ref)?btn(p.ref,'detail',p.ref,'small ghost'):E(p.ref),E(p.date),E(p.referenceNo),E(p.referenceDate),
      ])).join('<br>');
    }
    return '<td data-ar-key="'+key+'"'+(number?' data-value="'+raw+'"':'')+'>'+html+'</td>';
  }
  const checkAll=selectable?'<input type="checkbox" data-ap-all aria-label="'+E(tr('تحديد فواتير الشراء الظاهرة'))+'">':'';
  const heads=columns.map(({key,title})=>'<th scope="col">'+(key==='ref'?checkAll:'')+'<bdi>'+E(title)+'</bdi><input type="search" autocomplete="off" '+
    'data-ar-search="'+key+'" aria-label="'+E(tr('بحث')+' · '+title)+'" placeholder="'+E(tr('بحث'))+'"></th>').join('');
  function line(row,i) {
    const attr=row.total?' class="ar-total"':row.subtotal?' class="ar-subtotal"':
      ' data-ar-index="'+i+'" data-ar-ref="'+E(row.ref || '')+'"'+
      (row.termIndex?' data-ar-installment="'+E(row.termIndex)+'"':'');
    return '<tr'+attr+'>'+columns.map((col,j)=>cell(row,col,j)).join('')+
      (f.summary?'':'<td class="ar-tools">'+(row.total || row.subtotal?'':actions(row))+'</td>')+'</tr>';
  }
  const body=rows.map(line).join('')+f.totals.map(r=>line({...r,total:true})).join('');
  const selection=selectable?'<div class="ap-selection" hidden><span role="status">'+E(tr('الفواتير المحددة'))+
    ' <bdi data-ap-count></bdi></span>'+btn(tr('إنشاء سندات صرف'),'acc-ap-preview','','primary small','wallet')+
    btn(tr('إلغاء التحديد'),'acc-ap-clear','','small ghost')+'</div>':'';
  return selection+'<div class="tb-matches" hidden role="status"><bdi></bdi> '+E(tr('نتيجة البحث'))+' '+
    btn(tr('مسح البحث'),'acc-ar-clear','','small ghost')+'</div><div class="table-wrap">'+
    '<table class="compact ar-table"><thead><tr>'+heads+(f.summary?'':'<th class="ar-tools">'+E(tr('الإجراءات'))+'</th>')+
    '</tr></thead><tbody>'+body+'</tbody></table></div>';
}

export function renderReceivables(ctx,exporting=false) {
  const {tr,E,panel,link,eventBtn,params}=ctx;
  const f=receivableReport(ctx);
  const wrap=html=>'<div class="ar-report tb-report'+(f.payable?' ap-report':'')+(f.summary?' ar-summary':'')+'">'+html+'</div>';
  if (f.error) return exporting?ctx.toast?.(f.error,true):wrap(receivableControls(ctx,f));
  const columns=reportColumns(ctx,f),rows=reportRows(f);
  if (exporting) return exportRows(ctx,f,columns,rows);
  const fields=Object.fromEntries(params);
  delete fields.section;
  const view=f.payable?'payables':'receivables';
  const titleLink=f.payable?(f.summary?tr('تفاصيل الذمم الدائنة'):tr('ملخص أعمار ذمم الموردين')):
    (f.summary?tr('تفاصيل الذمم المدينة'):tr('ملخص أعمار ذمم العملاء'));
  const tools=link(f.summary?view:view+'-summary',titleLink,fields,'btn small')+
    (f.payable && !f.summary && (ctx.professional || f.employees || f.flags.has('advances'))?
      link('payment-reconciliation',tr('الدفعات المقدمة والمطابقة'),{},'btn small'):'')+
    (!f.summary && f.date===f.limit?(f.payable?eventBtn('pay',tr('سداد'),'primary'):eventBtn('receive',tr('قبض'),'primary'))+
      eventBtn('open_due',tr('ذمة افتتاحية')):'');
  const sub=joined([f.basis==='bill'?tr('العمر من تاريخ فاتورة المورد أو الترحيل عند غيابه'):
    f.basis==='posting'?tr('العمر من تاريخ الترحيل'):tr('العمر من الاستحقاق أو الترحيل عند غيابه'),
    tr('حتى تاريخ')+' '+f.asOf,f.flags.has('future')?tr('الدفعات اللاحقة حتى')+' '+f.through:'',
    f.flags.has('terms')?tr('تشمل المجاميع الأقساط المفتوحة فقط.'):'']);
  const title=tr('الأرصدة حتى {date}',{date:f.date});
  const body=rows.length?reportTable(ctx,f,columns,rows):
    '<div class="tb-empty">'+E(tr('لا توجد ذمم مفتوحة ضمن الفلاتر المحددة.'))+'</div>';
  return wrap(receivableControls(ctx,f)+summary(ctx,f)+panel(title,sub,body,tools));
}
