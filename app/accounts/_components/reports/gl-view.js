import {generalLedger} from './gl-report.js';
import {ledgerControls,grouping,partyTypes} from './gl-controls.js';

const amount=(value,places)=>value==null?'':{value,places};
const reference=(text,active)=>text?{text,ref:active?text:''}:'';
const split=balance=>balance==null?[null,null]:[Math.max(0,balance),Math.max(0,-balance)];
const join=list=>list.filter(Boolean).join(' · ');

function ledgerTable(ctx,f) {
  const {tr,state}=ctx;
  const num=n=>amount(n,f.fxPrecision);
  const labels=partyTypes(tr);
  const details=f.detailed, dimensions=!f.flags.has('noDimensions');
  const transaction=f.flags.has('transaction');
  const installments=details && f.items.some(r=>r.meta?.installmentNo);
  const activeRefs=new Set(state.events.map(e=>e.ref));
  const label=id=>f.accounts.get(id)?.label || [id,state.accounts?.[id]?.[0]].filter(Boolean).join(' · ');
  const account=(code,name)=>code?{account:code,text:name?code+' · '+name:label(code)}:'';
  const moneyTitle=title=>title+(f.currency!==f.fx.base?' · '+f.currency:'');
  const heads=[tr('التاريخ'),tr('المرجع'),tr('البيان'),tr('القطيع'),tr('الحساب'),
    moneyTitle(tr('مدين')),moneyTitle(tr('دائن')),tr('الرصيد المدين'),tr('الرصيد الدائن'),
    ...(f.numbered?[tr('رقم البند')]:[]),
    ...(transaction?[tr('مدين بعملة المعاملة'),tr('دائن بعملة المعاملة'),tr('عملة المعاملة'),tr('سعر الصرف')]:[]),
    ...(details?[tr('نوع المستند'),tr('النوع الفرعي'),tr('رقم السند'),tr('الحساب المقابل'),tr('نوع الطرف'),
      tr('الطرف'),tr('نوع السند المقابل'),tr('السند المقابل'),tr('رقم فاتورة المورد')]:[]),
    ...(installments?[tr('القسط')]:[]),
    ...(f.flags.has('remarks')?[tr('الملاحظات')]:[]),
    ...(f.flags.has('cancelled')?[tr('الحالة'),tr('سبب الإلغاء')]:[]),
    ...(details && dimensions ? [...(f.projectRule?[]:[tr('المشروع')]),tr('مركز تكلفة')] : []),
    ...(dimensions ? f.custom.heads : [])];
  const pad=row=>[...row,...Array(heads.length-row.length).fill('')];
  function groupTitle(first) {
    if (f.group==='account') return label(first.account);
    if (f.group==='party') return join([labels[first.meta.partyType],first.meta.party]);
    return join([first.meta.voucherType,first.meta.voucherRef || first.ref]);
  }
  const totals={opening:tr('رصيد افتتاحي'),closing:tr('رصيد ختامي'),subtotal:tr('إجمالي المجموعة'),total:tr('الإجمالي')};
  function cells(r) {
    if (r.kind) {
      const title=r.kind==='group'?groupTitle(r.first):totals[r.kind];
      const amountCells=ctx.ledgerDetails && (r.kind==='opening' || r.kind==='closing') ?
        split(r.balance) : [r.debit,r.credit];
      return pad(['','',title,'',account(r.account),...amountCells.map(num),...split(r.balance).map(num)]);
    }
    const m=r.meta;
    return [r.date,reference(r.ref,r.linked),r.desc || '',r.flock || '',account(r.account,r.originalName),
      num(r.debit),num(r.credit),...split(r.balance).map(num),
      ...(f.numbered?[String(r.lineNo ?? '')]:[]),
      ...(transaction?[amount(m.transactionDebit,m.transactionPrecision),amount(m.transactionCredit,m.transactionPrecision),
        m.transactionCurrency,m.rate==null?'':String(m.rate)]:[]),
      ...(details?[m.voucherType,m.voucherSubtype,m.voucherRef || r.ref,r.against.map(label).join('، '),
        labels[m.partyType] || '',m.party,m.againstVoucherType,
        reference(m.againstVoucher,m.againstVoucher!==r.ref && activeRefs.has(m.againstVoucher)),m.billNo]:[]),
      ...(installments?[m.installmentNo ? String(m.installmentNo) : '']:[]),
      ...(f.flags.has('remarks')?[m.remarks]:[]),
      ...(f.flags.has('cancelled')?[r.cancelled?tr('ملغى'):tr('معتمد'),r.voidReason || '']:[]),
      ...(details && dimensions?[...(f.projectRule?[]:[r.project]),r.center || '']:[]),
      ...(dimensions?f.custom.cells(r):[])];
  }
  const t=f.total;
  let total=pad(['','',tr('الإجمالي'),'','',num(t.debit),num(t.credit),
    f.voucher?'':num(t.closingDebit),f.voucher?'':num(t.closingCredit)]);
  // Keep the historical flat export for integrations. The interactive report
  // and its CSV show separate period movements and closing positions.
  const items=[...f.items];
  if (ctx.ledgerDetails && !f.voucher && f.group!=='voucher') {
    if (!f.flags.has('noOpening') && items[0]?.kind!=='opening')
      items.unshift({kind:'opening',balance:t.opening});
    items.push({kind:'total',debit:t.debit,credit:t.credit,balance:t.debit-t.credit});
    total=pad(['','',tr('رصيد ختامي'),'','',num(t.closingDebit),num(t.closingCredit),
      ...split(t.closing).map(num)]);
  }
  return {heads,items,rows:items.map(cells),total};
}

function reportLinks(ctx,f) {
  const filters={from:f.from,...f.filters};
  if (f.rolling) filters.glFrom=f.first;
  const single={...f.extra};
  delete single.account;
  if (f.partyKey) {
    filters.glPartyKey=f.partyKey;
    delete single.party;
  }
  for (const key of ['glFrom','glTo','glRateDate','glBasis','party','partyType','glFlags','glCurrency','against','voucher','day','groupBy','fxAccount'])
    if (ctx.params.has(key)) filters[key]=ctx.params.get(key);
  if (filters.groupBy==='account') filters.groupBy='consolidated';
  if (Object.keys(single).length) filters.glMulti=JSON.stringify(single);
  return id=>({account:id,...filters});
}

export function renderLedger(ctx,from,exporting=false) {
  const {tr,E,F,M,btn,link,table,panel,state}=ctx;
  const f=generalLedger(ctx,from);
  if (f.error) {
    if (exporting) return ctx.toast?.(f.error,true);
    return '<div class="gl-report">'+ledgerControls(ctx,f)+'<p class="callout bad" role="alert">'+E(f.error)+'</p></div>';
  }
  const {heads,items,rows,total}=ledgerTable(ctx,f);
  if (exporting) {
    const raw=cell=>cell?.places!==undefined ? (cell.value===0?0:cell.value/10**cell.places) : cell?.text ?? cell ?? '';
    const result=ctx.ledgerMatches ? rows.filter((_,i)=>ctx.ledgerMatches.has(i)) : [...rows,total];
    return ctx.csv('general-ledger-'+f.first+'-'+f.last+'-'+f.currency,heads,result.map(row=>row.map(raw)));
  }
  const toAccount=reportLinks(ctx,f);
  const format=(n,precision=f.fxPrecision)=>F?F(n/10**precision,precision):String(n/10**precision);
  function show(cell) {
    if (cell?.places!==undefined) return f.currency===f.fx.base && cell.places===f.fxPrecision ?
      M(cell.value || 0) : '<bdi class="num">'+E(format(cell.value || 0,cell.places))+'</bdi>';
    if (cell?.account) return link('general-ledger',cell.text,toAccount(cell.account));
    if (cell?.ref && btn) return btn(cell.text,'detail',cell.ref,'small ghost');
    return E(cell?.text ?? cell ?? '');
  }
  const values=rows.map((row,i)=>{
    const item=items[i];
    const cells=row.map(show);
    if (item.kind) cells[2]='<strong class="gl-'+item.kind+'">'+cells[2]+'</strong>';
    if (item.cancelled) cells[1]='<del class="gl-cancelled">'+cells[1]+'</del>';
    return cells;
  });
  const t=f.total;
  const balances=[[tr('رصيد افتتاحي'),t.opening,true],[tr('مدين'),t.debit],[tr('دائن'),t.credit],
    [tr('رصيد ختامي'),t.closing,true]].filter(([, ,balance])=>!balance || !f.voucher && f.group!=='voucher');
  const metrics='<div class="gl-balances">'+balances.map(([name,value,signed])=>
    '<div><span>'+E(name)+'</span><strong><bdi>'+E(format(Math.abs(value)))+'</bdi>'+
      (value && signed?' <small>'+E(value>0?tr('مدين'):tr('دائن'))+'</small>':'')+'</strong></div>').join('')+'</div>';
  const subtitle=join([grouping(tr)[f.group],f.count ? tr('عدد الحركات')+' '+f.count : tr('لا توجد حركات في الفترة'),
    f.flags.has('cancelled')?tr('القيود الملغاة للمراجعة فقط ولا تدخل في الأرصدة والإجماليات.'):'',
    !f.count ? tr('اختر فترة أخرى') : f.voucher?tr('الرصيد بعد الحركة يشمل حركات الحساب السابقة.'):
      ['party','voucher'].includes(f.group)?'':tr('يظهر الرصيد بعد كل حركة في حسابها. افتح المرجع لعرض المستند.'),
    f.currency===f.fx.base || f.originalWallet || f.useOriginal?'':tr('سعر الصرف')+' '+f.fx.quote(f.currency,f.rateDate)+' '+f.fx.base+
    (f.rateDate===f.last?'':' · '+f.rateDate)]);
  const caption=join([state.name,f.first+' – '+f.last,f.currency]);
  const partyTax=f.partyTax?'<p class="gl-party">'+E(join([f.partyTax.buyerName,tr('الرقم الضريبي'),f.partyTax.buyerTaxId]))+'</p>':'';
  const printed=[f.account && f.options.find(([code])=>code===f.account)?.[1],...Object.values(f.filters)];
  const matches='<div class="gl-matches" role="status" hidden><span>'+E(tr('عدد الحركات المطابقة للبحث'))+
    ' <bdi></bdi> · '+E(tr('الأرصدة تخص التقرير قبل البحث في الأعمدة.'))+'</span>'+
    '<button type="button" class="btn small ghost" data-action="acc-gl-clear-search">'+E(tr('مسح البحث'))+'</button></div>';
  return '<div class="gl-report">'+ledgerControls(ctx,f)+partyTax+metrics+
    '<div class="gl-print-filters">'+E(join(printed))+'</div>'+
    panel(caption,subtitle,matches+table(heads,values,{compact:true,total:total.map(show),
      columnSearch:f.count?tr('بحث'):'',hint:tr('اختر فترة أخرى')}))+'</div>';
}
