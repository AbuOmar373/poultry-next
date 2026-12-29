import {bankMovements} from '../../../../public/bank-fx.js';
import {bankRemaining,lineLabel} from './distribution.js';
import {bankField,bankMoney,bankOrder,filterAmounts,sourceKey,statusLabels,statusOf} from './review.js';
import {referencePeriod} from '../../../../public/bank-filters.js';

const index=rows=>new Map((rows || []).map(r=>[r.ref,r]));
const sum=(a,b)=>{
  const value=a+b;
  if (!Number.isSafeInteger(value)) throw RangeError();
  return value;
};
const inBook=(selected,book)=>!selected || !book || selected!=='shared' && selected===book;
const includeDate=(f,date)=>!!date && date>=f.from && date<=f.to;

function documentIndex(state) {
  const events=index(state.events),records=index(state.records),invoices=index(state.invoices);
  const journals=index(state.journal),headers=index(state.journalEntries),modes=index(state.setup);
  for (const p of state.paymentEntries || []) for (const ref of p.refs || [p.ref]) headers.set(ref,p);
  const cheques=new Map((state.banking?.cheques || []).map(c=>[c.paymentRef,c]));
  return (c,m,amount)=>{
    const {ref,date,lineNo}=m;
    const event=events.get(ref) || records.get(ref) || {};
    const header=headers.get(ref),journal=journals.get(ref),cheque=cheques.get(ref);
    const bill=invoices.get(event.invoice) || events.get(event.invoice);
    const reference=cheque?.chequeNo || header?.referenceNo || event.referenceNo ||
      header?.billNo || event.supplierBill || '';
    const referenceDate=cheque?.chequeDate || header?.referenceDate || event.referenceDate ||
      header?.billDate || (event.type==='purchase'?date:'');
    const kind=header?.type || event.type || m.type || 'journal';
    const party=cheque?.payee || header?.party || event.party || bill?.party;
    // The wallet's numeric book value is denominated in the base currency.
    // Only the underlying journal carries a finance-book dimension.
    const book=(!c.fxAccount && m.book) || journal?.book || header?.book || event.book || '';
    const against=party || [...new Set((journal?.lines || []).filter(l=>amount>0?l.credit:l.debit)
      .map(l=>[l.account,state.accounts?.[l.account]?.[0]].filter(Boolean).join(' · ')))].join(' / ');
    const mode=modes.get(header?.paymentMode || event.paymentMode);
    const cashSale=kind==='sale' || kind==='receive' && mode?.modeType==='cash' &&
      bill?.date===date && (bill.type==='sale' || events.get(event.invoice)?.type==='sale');
    const source=c.fxAccount && cheque?cheque:m;
    const parts=source.allocations?.length?source.allocations:source.clearance?[source.clearance]:[];
    return {ref,date,lineNo,amount,book,kind,against,reference,referenceDate,cheque,parts,cashSale,
      description:m.desc || records.get(ref)?.detail || '',header:header?.ref};
  };
}

// Keep a voucher's posted amount and its dated bank allocations separate.
// A clearance before a future posting contributes its signed amount exactly
// once. Once posted, the same amount is already included in the ledger.
export function reconciliationReport({state,params},f) {
  const c=f.selected,lookup=documentIndex(state);
  const report=['reconciliation','summary','invalid'].includes(f.view);
  const book=report && params.get('brBook');
  const includeSales=c.fxAccount || f.view!=='reconciliation' || params.get('brInvoices')==='1';
  const reference=params.get('brBasis')==='reference';
  const period=referencePeriod(params);
  const dates=period?{from:period.referenceFrom,to:period.referenceTo}:f;
  const rows=[],errors=[];
  let opening=0,ledger=0,receipts=0,payments=0,adjustment=0;
  function apply(m,amount) {
    if (!amount) return;
    const row=lookup(c,m,amount);
    if (!inBook(book,row.book)) return;
    const {date,cheque,parts}=row;
    const total=Math.abs(amount);
    let cleared=0;
    for (const part of parts) {
      if (!part.date || part.date>f.to) continue;
      const n=part.allocatedAmount ?? total;
      if (part.date<date || part.date<cheque?.chequeDate) {
        const signed=Math.sign(amount)*n;
        const effect=date>f.to?signed:0;
        adjustment=sum(adjustment,effect);
        errors.push({...row,part,amount:signed,effect});
      }
      cleared=sum(cleared,n);
    }
    if (date<f.from) opening=sum(opening,amount);
    const left=total-cleared;
    if (left<0) throw RangeError();
    const pending=left && (!row.cashSale || includeSales);
    if (date<=f.to) {
      ledger=sum(ledger,amount);
      if (pending && amount>0) receipts=sum(receipts,left);
      if (pending && amount<0) payments=sum(payments,left);
    }
    // The statement carries all old outstanding vouchers. The clearance
    // summary, in contrast, lists posted documents within the chosen dates.
    if (f.view==='summary'?includeDate(dates,reference?row.referenceDate:date):
      f.view==='reconciliation' && date<=f.to && pending)
      rows.push({...row,left,cleared,status:statusOf(left,total)});
  }
  if (c.fxAccount) {
    for (const m of state.fx?.movements || []) if (m.fxAccount===c.fxAccount && m.units)
      apply(m,m.units/10**(3-c.precision));
  } else {
    const openings=new Set((state.events || state.records || [])
      .filter(e=>e.type==='open_cash' || e.opening).map(e=>e.ref));
    for (const j of state.journal) if (j.date<=f.to && openings.has(j.ref))
      for (const line of j.lines) if (line.account===c.cashAccount && inBook(book,line.book ?? j.book)) {
        const amount=line.debit-line.credit;
        ledger=sum(ledger,amount);
        if (j.date<=f.from) opening=sum(opening,amount);
      }
    for (const m of bankMovements(state)) if (m.account===c.cashAccount) apply(m,m.debit-m.credit);
  }
  const expected=sum(sum(sum(ledger,-receipts),payments),adjustment);
  const statement=state.bankFeed?.balances?.find(b=>sourceKey(b)===c.key && b.date===f.to &&
    b.currency===c.currency && b.precision===c.precision)?.amount;
  const difference=statement==null?null:sum(statement,-expected);
  return {opening,ledger,receipts,payments,adjustment,expected,statement,difference,rows,errors};
}

export function olderTransactions(state,c,from) {
  let count=0,oldest='';
  for (const r of state.bankFeed?.rows || []) {
    if (sourceKey(r)!==c.key || r.date>=from || !bankRemaining(r) ||
        r.currency && r.currency!==c.currency || r.precision!=null && r.precision!==c.precision) continue;
    count++;
    if (!oldest || r.date<oldest) oldest=r.date;
  }
  return {count,oldest};
}

export function cards(ctx,f) {
  const {tr,E,btn,state,link,view}=ctx;
  const c=f.selected;
  const {opening,statement,expected,difference}=reconciliationReport(ctx,f);
  const card=(title,value,tools='')=>'<div><span>'+E(title)+'</span><strong>'+value+'</strong>'+tools+'</div>';
  const money=value=>bankMoney(ctx,c,value);
  const done=f.entries.filter(r=>!bankRemaining(r)).length;
  const edit=!c.disabled && f.to>(state.closedThrough || '') && (!c.start || f.to>=c.start)?
    '<div class="actions">'+btn(statement==null?tr('تحديد الرصيد'):tr('تعديل'),'acc-feed-balance',c.key,'small ghost')+
    (statement!=null?btn(tr('حذف'),'acc-feed-drop-balance',c.key,'small danger'):'')+'</div>':'';
  const progress='<progress value="'+done+'" max="'+(f.entries.length || 1)+'"></progress>';
  const balance='<div class="gl-balances bf-balances br-balances">'+card(tr('رصيد افتتاحي'),money(opening))+
    card(tr('الرصيد الختامي لكشف البنك'),money(statement),edit)+card(tr('الرصيد المتوقع في كشف البنك'),money(expected))+
    card(tr('الفرق'),'<span class="'+(difference==null?'':difference?'bad':'good')+'">'+money(difference)+'</span>')+
    card(tr('تمت المطابقة'),'<bdi>'+done+' / '+f.entries.length+'</bdi>',progress)+'</div>';
  const {count,oldest}=olderTransactions(state,c,f.from);
  if (!count || !['transactions','match'].includes(f.view)) return balance;
  const before=new Date(Date.parse(f.from)-86400000).toISOString().slice(0,10);
  return balance+'<div class="callout rowline"><span>'+E(tr('حركات سابقة غير مطابقة')+' · '+count+' · '+oldest)+
    '</span>'+link(view,tr('عرض'),{...bankField(c),bfView:'transactions',bfState:'pending',bfFrom:oldest,bfTo:before},
      'btn small')+'</div>';
}

const split=signed=>[Math.max(0,signed),Math.max(0,-signed)];
function totals(tr,report) {
  return [
    [tr('رصيد الدفاتر'),...split(report.ledger)],
    [tr('الشيكات والإيداعات المعلّقة'),report.receipts,report.payments],
    [tr('الشيكات والإيداعات المطابقة قبل الترحيل'),...split(report.adjustment)],
    [tr('الرصيد المتوقع في كشف البنك'),...split(report.expected)],
  ];
}

export function render(ctx,f,exporting) {
  const {tr,E,btn,params,link,table,panel,pill}=ctx,c=f.selected;
  const statement=f.view==='reconciliation',invalid=f.view==='invalid';
  const report=reconciliationReport(ctx,f),labels=statusLabels(tr);
  const title=statement?tr('كشف التسوية البنكية'):invalid?tr('المطابقات غير الصحيحة'):tr('ملخص المطابقة البنكية');
  const order=bankOrder(params,()=>c.precision);
  const rows=(invalid?report.errors:report.rows).filter(r=>
    filterAmounts(params,r,r.amount,c.precision,r.status,[r.against,r.header,r.reference,r.book,r.part?.ref,
      ...r.parts.map(p=>p.ref)])).sort((a,b)=>order(a,b) || b.ref.localeCompare(a.ref) ||
        (a.lineNo || 0)-(b.lineNo || 0));
  const money=n=>exporting?n/10**c.precision:bankMoney(ctx,c,n);
  const text=v=>exporting?v:E(v || '—');
  const detail=(title,ref)=>exporting?title:btn(title,'detail',ref,'small ghost');
  const withBook=rows.some(row=>row.book);
  const heads=[tr('تاريخ الترحيل'),tr('نوع المستند'),tr('المرجع'),
    ...(withBook?[tr('دفتر مالي')]:[]),tr('الحساب المقابل'),tr('الرقم المرجعي'),tr('تاريخ المرجع'),
    tr('تاريخ المطابقة'),tr('مرجع المطابقة')];
  const amounts=statement?[tr('مدين'),tr('دائن')]:invalid?[tr('مدين'),tr('دائن'),tr('أثر التسوية')]:
    [tr('المبلغ'),tr('المبلغ المطابق'),tr('المتبقي للمطابقة'),tr('الحالة')];
  const data=rows.map(row=>{
    const reference=lineLabel(tr,row.ref,row.lineNo);
    const parts=invalid?[row.part]:row.parts;
    const dates=[...new Set(parts.map(p=>p.date))].sort().join(' / ');
    const references=parts.map(p=>detail(p.ref,p.ref)).join(exporting?' / ':' ');
    const values=statement?split(Math.sign(row.amount)*row.left).map(money):
      invalid?[...split(row.amount),row.effect].map(money):
      [money(row.amount),money(row.cleared),money(row.left),
        exporting?labels[row.status]:pill(labels[row.status],row.left?'open':'closed')];
    return [text(row.date),text(row.kind==='transfer'?tr('تحويل داخلي'):ctx.TYPE?.[row.kind] || row.kind),detail(reference,row.ref),
      ...(withBook?[text(row.book)]:[]),text(row.against),text(row.reference),text(row.referenceDate),
      text(dates),references,...values,text(c.currency)];
  });
  const columns=[...heads,...amounts,tr('رمز العملة')];
  if (exporting) {
    if (statement) for (const [label,debit,credit] of totals(tr,report))
      data.push([f.to,'',label,...Array(heads.length-3).fill(''),money(debit),money(credit),c.currency]);
    return ctx.csv('bank-'+f.view,[tr('الحساب'),...columns],data.map(r=>[c.label,...r]));
  }
  const body=table(columns,data,{compact:true,empty:invalid?tr('لا توجد مطابقات بتواريخ غير صحيحة.'):
    tr('لا توجد حركات في الفترة'),hint:tr('اختر فترة أخرى')});
  const period=referencePeriod(params);
  if (!statement) return panel(title,invalid?tr('حركات بتاريخ مطابقة يسبق الترحيل أو استحقاق الشيك.'):
    period?tr('تاريخ المرجع')+' · '+period.referenceFrom+' — '+period.referenceTo:f.from+' — '+f.to,body,
    invalid?'':link('bank-clearance-summary',tr('تفاصيل السندات'),{...bankField(c),bfFrom:f.from,bfTo:f.to},'btn small'));
  const invalidLink={...bankField(c),bfView:'invalid',bfFrom:f.from,bfTo:f.to,
    ...(params.has('brBook') && {brBook:params.get('brBook')})};
  const balance=table([tr('البيان'),tr('مدين'),tr('دائن')],totals(tr,report).map(([label,debit,credit],i)=>[
    i===2?link(ctx.view,label,invalidLink):E(label),money(debit),money(credit)]));
  return panel(title,tr('حتى تاريخ')+' · '+f.to,balance)+panel(tr('الشيكات والإيداعات المعلّقة'),
    tr('الحركات المتبقية حتى تاريخ النهاية، بما فيها الفترات السابقة.'),body);
}
