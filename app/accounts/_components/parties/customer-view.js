import {customerControls,statementModes} from './customer-controls.js';
import {customerReport} from './customer-report.js';
import {customerDetail,customerDetailCSV} from './customer-detail.js';
import {customerAgeing,customerOpenCSV,customerOpenItems} from './customer-open-items.js';

const join=items=>items.filter(Boolean).join(' · ');
const labels=values=>[...values].join('، ');
const amount=(f,n)=>n/10**f.precision;
const direction=(tr,n)=>n>0?tr('مدين'):n<0?tr('دائن'):'';
const paymentButton=({eventBtn,tr},f)=>f.to!==f.limit?'':f.payable?
  eventBtn('pay',tr('سداد'),'primary'):eventBtn('receive',tr('قبض'),'primary');

function statementLink(ctx,f,mode,title,party,css='btn small') {
  const fields={...Object.fromEntries(ctx.params),csMode:mode,glFrom:f.from,glTo:f.to};
  const multi={...f.multi};
  delete fields.party;
  delete fields.csMulti;
  delete multi.party;
  if (f.payable) fields.csType=f.partyType;
  if (party) fields.party=party;
  if (Object.keys(multi).length) fields.csMulti=JSON.stringify(multi);
  if (mode!=='ledger') delete fields.glCurrency;
  return ctx.link(ctx.view,title,fields,css);
}

function summary(ctx,f,exporting) {
  const {state,tr,E,F,link,btn,eventBtn}=ctx;
  const cols=[
    ...(f.payable?(f.partyType==='other'?[[tr('الطرف'),'name']]:
      [[tr('المورد'),'name'],[tr('مجموعة الموردين'),'supplierGroup']]):
      [[tr('العميل'),'name'],[tr('مجموعة العملاء'),'customerGroup'],[tr('المنطقة'),'territory']]),
    [tr('رصيد افتتاحي'),'opening',true],[tr('المبلغ المفوتر'),'invoiced',true],
    [tr('المسدد'),'paid',true],[f.payable?tr('الإشعارات المدينة والمرتجعات'):tr('الإشعارات الدائنة والمرتجعات'),'returned',true],
    ...f.accounts.map(code=>[join([code,state.accounts?.[code]?.[0]]),'adjustment-'+code,true]),
    [tr('الرصيد الختامي'),'closing',true],[tr('مدين / دائن'),'direction'],
    [tr('عدد الفواتير'),'count'],
    ...(f.rows.some(row=>row.unapplied)?[[tr('الباقي'),'remaining',true],[tr('الدفعات غير المطبقة'),'unapplied',true]]:[]),
    [tr('المبلغ المتأخر'),'overdue',true],[tr('أقدم استحقاق مفتوح'),'next'],
    [tr('العملة'),'base'],
  ];
  const selected=ctx.arMatches;
  const rows=f.rows.map(row=>{
    const profile=f.records.get(row.key),open=f.byParty.get(row.key);
    const due=open?.items.filter(r=>r.invoice && r.outstanding>0).map(r=>r.due || r.date).sort();
    const fields=f.payable?{supplierGroup:labels(profile.supplierGroup)}:
      {customerGroup:labels(profile.customerGroup),territory:labels(profile.territory)};
    return {...row,...fields,
      overdue:open?.total.overdue || 0,next:due?.[0] || ''};
  });
  const total={...f.totals,name:tr('الإجمالي'),overdue:f.ar.totals[0]?.overdue || 0};
  function values(row) {
    return cols.map(([,key,money])=>{
      if (key==='direction') return direction(tr,f.payable?-row.closing:row.closing);
      if (key==='base') return f.base;
      if (!money) return row[key] ?? '';
      const value=key.startsWith('adjustment-')?row.adjustments.get(key.slice(11)) || 0:row[key];
      return amount(f,value);
    });
  }
  if (exporting) return {heads:cols.map(([title])=>title),rows:rows.filter((_,i)=>!selected || selected.has(i)).map(values)};
  const badges=[[tr('رصيد افتتاحي'),total.opening],[tr('المبلغ المفوتر'),total.invoiced],
    [tr('المسدد'),total.paid],[tr('الرصيد الختامي'),total.closing]];
  const cards='<div class="gl-balances">'+badges.map(([key,n])=>'<div><span>'+E(key)+'</span><strong><bdi class="num">'+
    E(F(amount(f,n),f.precision))+'</bdi> <small>'+E(f.base)+'</small></strong></div>').join('')+'</div>';
  function line(row,i) {
    const sum=row===total;
    const cells=values(row).map((value,index)=>{
      const [,key,money]=cols[index];
      const attr=money || key==='count'?' data-value="'+value+'"':'';
      let cell=money?'<bdi class="num">'+E(F(value,f.precision))+'</bdi>':E(value);
      if (!sum && key==='name') cell=statementLink(ctx,f,'ledger',value,row.key,'');
      if (!sum && key==='overdue' && value) cell=f.flags.has('ignoreNotes')?
        statementLink(ctx,f,f.openView,F(value,f.precision),row.key,''):
        link(f.openView,F(value,f.precision),{...f.arParams,party:row.key,status:'overdue'});
      if (!sum && key==='next' && value) cell=statementLink(ctx,f,f.openView,value,row.key,'');
      if (key==='closing') cell='<strong>'+cell+'</strong>';
      return '<td'+attr+'>'+cell+'</td>';
    }).join('');
    return '<tr '+(sum?'class="ar-total"':'data-ar-index="'+i+'"')+'>'+cells+'</tr>';
  }
  const heads=cols.map(([title],i)=>'<th scope="col">'+E(title)+'<input type="search" data-ar-search="'+i+
    '" aria-label="'+E(tr('بحث')+' · '+title)+'" placeholder="'+E(tr('بحث'))+'"></th>').join('');
  const body=rows.length?'<div class="tb-matches" hidden role="status"><bdi></bdi> '+E(tr('نتيجة البحث'))+
    btn(tr('مسح البحث'),'acc-ar-clear','','small ghost')+'</div><div class="table-wrap"><table class="compact ar-table">'+
    '<thead><tr>'+heads+'</tr></thead><tbody>'+rows.map(line).join('')+line(total)+'</tbody></table></div>':
    '<div class="tb-empty">'+E(tr('لا توجد حركات في الفترة'))+'</div>';
  const tools=f.to===f.limit?paymentButton(ctx,f)+eventBtn('open_due',tr('ذمة افتتاحية')):'';
  return cards+'<div class="cs-summary">'+ctx.panel(join([statementModes(tr,f).summary,f.from,f.to]),
    tr('اختر اسم الطرف لعرض كشف الحساب.'),body,tools)+'</div>';
}

function customerSheet(ctx,f,row) {
  const {tr,E,link,state}=ctx;
  const open=f.mode===f.openView;
  const key=open?row.total.partyKey:row.key;
  const profile=f.records.get(key);
  const group=open?row:f.byParty?.get(key);
  const currency=open?row.total.currency:f.base;
  const period=open?tr('حتى تاريخ')+' '+f.to:f.from+' – '+f.to;
  const scope=f.dimensions.flatMap(d=>(f.multi[d.key] || []).map(id=>
    d.name+' · '+(id?f.options[d.key].find(([key])=>key===id)?.[1] || id:tr('دون تحديد'))));
  const info=join([...(f.payable?[labels(profile.supplierGroup)]:[labels(profile.customerGroup),labels(profile.territory)]),
    profile.tax.size===1?tr('الرقم الضريبي')+' · '+labels(profile.tax):'',
    ...[...profile.termRef].map(ref=>f.options.termRef.find(([id])=>id===ref)?.[1] || ref),
    f.book && tr('دفتر مالي')+' · '+f.book,
    f.account && (f.payable?tr('حساب الذمم الدائنة'):tr('حساب الذمم المدينة'))+' · '+f.account,...scope]);
  const ledgerLink=link('general-ledger',tr('دفتر الأستاذ العام'),
    {...f.gl,partyType:f.partyType,glPartyKey:key,groupBy:'none'},'btn small');
  const ledgerTitle=f.payable?(f.partyType==='other'?tr('كشف الحساب'):tr('كشف حساب المورد')):tr('كشف حساب العميل');
  const tools=(open?statementLink(ctx,f,'ledger',ledgerTitle,key):
    statementLink(ctx,f,f.openView,tr('الفواتير المفتوحة'),key))+
    ledgerLink+link('payments',tr('سندات القبض والصرف'),{party:key,partyType:f.partyType,period:'all'},'btn small');
  const details=open?customerOpenItems(ctx,f,row):customerDetail(ctx,f,row);
  const company=state.professional?.find(item=>item.kind==='company')?.name || state.name;
  const title=join([company,f.partyType==='other' && tr('موظف أو طرف آخر'),statementModes(tr,f)[f.mode],period,currency]);
  return '<section class="panel cs-sheet"><div class="panel-header"><div><h2>'+E(profile.name)+'</h2><p>'+
    E(title)+'</p>'+(info?'<p>'+E(info)+'</p>':'')+'</div><div class="actions">'+tools+'</div></div>'+
    details+(f.flags.has('ageing')?customerAgeing(ctx,f,group):'')+'</section>';
}

export function renderCustomers(ctx,exporting=false) {
  const {tr,E}=ctx;
  const f=customerReport(ctx);
  const isSummary=f.mode==='summary',open=f.mode===f.openView;
  const rows=open?f.groups:f.rows;
  if (exporting) {
    if (f.error) return ctx.toast?.(f.error,true);
    const data=isSummary?summary(ctx,f,true):open?customerOpenCSV(ctx,f,rows):customerDetailCSV(ctx,f,rows);
    return ctx.csv(ctx.view+'-'+f.mode+'-'+f.to,data.heads,data.rows);
  }
  const wrap=body=>'<div class="cs-desk tb-report'+(isSummary?' ar-report ar-summary':'')+'">'+
    customerControls(ctx,f)+body+'</div>';
  if (f.error) return wrap('');
  if (isSummary) return wrap(summary(ctx,f,false));
  const back=statementLink(ctx,f,'summary',statementModes(tr,f).summary);
  const tools='<div class="actions cs-navigation">'+back+paymentButton(ctx,f)+'</div>';
  return wrap(tools+(rows.length?rows.map(row=>customerSheet(ctx,f,row)).join(''):
    '<div class="panel tb-empty">'+E(open?tr('لا توجد ذمم مفتوحة ضمن الفلاتر المحددة.'):tr('لا توجد حركات في الفترة'))+'</div>'));
}
