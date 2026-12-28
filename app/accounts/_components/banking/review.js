import {bankMovements,cashMovementKey} from '../../../../public/bank-fx.js';
import {minorUnits} from '../../../../public/invoice-currency.js';
import {matchesSearch,normalizeSearch} from '../../../../public/search-text.js';
import {lineLabel} from './distribution.js';
import {undoButton} from './offset.js';

export const sourceKey=c=>c.fxAccount?'fx:'+c.fxAccount:c.cashAccount;
export const streamKey=c=>(c.manual?'local:':'')+sourceKey(c);
export const bankField=c=>c.fxAccount?{fxAccount:c.fxAccount}:{account:c.cashAccount};
export const bankNumber=(ctx,c,amount)=>{
  if (amount==null) return '—';
  const value=amount/10**c.precision;
  return (ctx.F?ctx.F(value,c.precision):value.toFixed(c.precision))+' '+c.currency;
};
export const bankMoney=(ctx,c,n)=>'<bdi class="num" dir="ltr">'+ctx.E(bankNumber(ctx,c,n))+'</bdi>';

const sum=(a,b)=>{
  const n=a+b;
  if (!Number.isSafeInteger(n)) throw RangeError();
  return n;
};
const byRef=rows=>new Map((rows || []).map(r=>[r.ref,r]));
export const statusOf=(left,total)=>left===0?'cleared':left===total?'open':'partial';
export const statusLabels=tr=>({cleared:tr('تمت المطابقة'),partial:tr('مطابقة جزئية'),open:tr('غير مطابق'),pending:tr('قيد المطابقة')});

export function filterAmounts(params,row,amount,precision,status,fields) {
  const sign=params.get('bfKind'),state=params.get('bfState');
  if (sign && sign!==(amount>0?'receipt':'payment')) return false;
  if (state && (state==='pending'?status==='cleared':state!==status)) return false;
  const value=Math.abs(amount)/10**precision;
  return (!params.has('bfMin') || value>=Number(params.get('bfMin'))) &&
    (!params.has('bfMax') || value<=Number(params.get('bfMax'))) &&
    matchesSearch(params.get('bfTerm'),row.description,row.memo,row.ref,row.clearanceRef,fields);
}

export function bankOrder(params,precision=row=>row.c?.precision ?? 0) {
  const key=params.get('bfOrder');
  const value=row=>Math.abs(row.amount)/10**precision(row);
  return (a,b)=>(key==='large'?value(b)-value(a):
    key==='small'?value(a)-value(b):0) ||
    (key==='asc'?a.date.localeCompare(b.date):b.date.localeCompare(a.date));
}

// Keep posted and cleared dates independent. A payment may be cleared in
// several instalments in different periods, or still be outstanding at cutoff.
export function reviewLedger(state,accounts,from,to) {
  const totals=new Map(accounts.map(c=>[sourceKey(c),{c,opening:0,book:0,receipts:0,payments:0,expected:0,lines:[],errors:[]}]));
  const cheques=new Map((state.banking?.cheques || []).map(c=>[c.paymentRef,c]));
  const events=byRef(state.events),records=byRef(state.records);
  const payments=new Map();
  for (const p of state.paymentEntries || []) for (const ref of p.refs || [p.ref]) payments.set(ref,p);
  function apply(key,m,amount) {
    const item=totals.get(key);
    if (!item || !amount) return;
    const {ref,date}=m,cheque=cheques.get(ref);
    const link=m.fxAccount && cheque || m;
    const clearance=link.clearance;
    const parts=link.allocations?.length?link.allocations:clearance?[clearance]:[];
    const total=Math.abs(amount);
    let cleared=0;
    const confirmed=[];
    for (const part of parts) {
      if (!part.date || part.date>to) continue;
      const value=part.allocatedAmount ?? total;
      if (part.date<date || (cheque?.chequeDate && part.date<cheque.chequeDate)) item.errors.push({...part,posting:date,amount:value,transactionRef:ref});
      if (date>to) continue;
      confirmed.push({...part,allocatedAmount:value});
      cleared=sum(cleared,value);
      if (part.date<from) item.opening=sum(item.opening,Math.sign(amount)*value);
    }
    if (date>to) return;
    const left=total-cleared;
    item.book=sum(item.book,amount);
    if (amount>0) item.receipts=sum(item.receipts,left);
    else item.payments=sum(item.payments,left);
    const event=events.get(ref),payment=payments.get(ref);
    const description=[m.desc || records.get(ref)?.detail,payment?.party || event?.party,cheque?.chequeNo || payment?.referenceNo].filter(Boolean).join(' · ');
    item.lines.push({ref,date,amount,description,lineNo:m.lineNo,cheque,parts:confirmed,
      future:parts.some(p=>p.date>to),left,cleared,status:statusOf(left,total),book:m.book});
  }
  const opening=new Set((state.events ?? state.records ?? []).filter(e=>e.type==='open_cash' || e.opening).map(e=>e.ref));
  for (const row of state.journal || []) if (row.date<=to && opening.has(row.ref)) {
    for (const line of row.lines) {
      const item=totals.get(line.account);
      if (!item) continue;
      item.book=sum(item.book,line.debit-line.credit);
      item.opening=sum(item.opening,line.debit-line.credit);
    }
  }
  if (state.journal) for (const m of bankMovements(state)) apply(m.account,m,m.debit-m.credit);
  for (const m of state.fx?.movements || []) {
    const key=sourceKey(m),item=totals.get(key);
    if (item && m.units) apply(key,m,m.units/10**(3-item.c.precision));
  }
  for (const [key,item] of totals) {
    item.expected=sum(sum(item.book,-item.receipts),item.payments);
    item.checkpoint=state.bankFeed?.balances?.find(b=>sourceKey(b)===key && b.date===to &&
      b.currency===item.c.currency && b.precision===item.c.precision);
    item.statement=item.checkpoint?.amount;
    item.difference=item.statement==null?null:sum(item.statement,-item.expected);
  }
  return totals;
}

export function balanceDialog(ctx,c,day,remove) {
  const {state,tr,dialog,formHTML,E,nf}=ctx;
  const checkpoint=state.bankFeed?.balances?.find(b=>sourceKey(b)===sourceKey(c) && b.date===day &&
    b.currency===c.currency && b.precision===c.precision);
  if (day<state.start || day<c.start || day<=state.closedThrough || remove && checkpoint?.amount==null) return;
  const title=remove?tr('حذف رصيد الكشف'):tr('الرصيد الختامي لكشف البنك');
  const initial=checkpoint?.amount==null?'':(checkpoint.amount/10**c.precision).toFixed(c.precision);
  const attrs='data-precision="'+c.precision+'" data-account="'+E(sourceKey(c))+'" data-currency="'+E(c.currency)+
    '" data-date="'+E(day)+'" data-version="'+(checkpoint?.version || 0)+'"';
  const fields=remove?[]:[{...nf('amount',title,initial,String(1/10**c.precision)),min:undefined,full:true}];
  const note=remove?tr('حذف رصيد الكشف')+' · '+initial+' '+c.currency:tr('هذا الرصيد للمقارنة فقط ولا يغيّر قيود الدفتر.');
  dialog(title,[c.label,day].join(' · '),formHTML(remove?'acc-feed-drop-balance':'acc-feed-balance',
    fields,'<p class="callout">'+E(note)+'</p>',attrs));
}

export function balanceRequest(form,raw) {
  const {precision,currency,account,date,version}=form.dataset;
  const target=account.startsWith('fx:')?{fxAccount:account.slice(3)}:{cashAccount:account};
  let amount=null;
  if (form.id==='acc-feed-balance') {
    const input=normalizeSearch(raw.amount);
    const n=minorUnits(input.replace(/^-/,'') || 'invalid',Number(precision));
    amount=n==null?'':input.startsWith('-')?-n:n;
  }
  return ['accounting/bank-balance',{...target,currency,precision:Number(precision),date,amount,version:Number(version)}];
}

export function ledgerTable(ctx,f,exporting) {
  const {tr,E,btn,state,params,pill}=ctx;
  const statement=f.view==='statement',invalid=f.view==='invalid',history=f.view==='history';
  const titles=reviewLabels(tr);
  const heads=[tr('الحساب'),tr('التاريخ'),tr('المرجع'),tr('البيان'),tr('قبض'),tr('دفع'),
    tr('المبلغ المطابق'),tr('المتبقي للمطابقة'),tr('رمز العملة'),tr('الحالة'),tr('تاريخ المطابقة'),tr('مرجع المطابقة')];
  const lines=[],summary=[];
  const labels=statusLabels(tr);
  for (const item of f.ledger.values()) {
    const {c}=item;
    if (statement) summary.push([c.label,item.book,item.receipts,item.payments,item.expected,item.statement,item.difference]);
    for (const row of item.lines) {
      if (statement && !row.left || !statement && !history && !invalid && row.date<f.from) continue;
      const eligible=row.parts.filter(p=>p.date>=f.from);
      const parts=history?eligible:invalid?row.parts.filter(p=>p.date<row.date || p.date<row.cheque?.chequeDate):row.parts;
      if ((history || invalid) && !parts.length) continue;
      if (!filterAmounts(params,row,row.amount,c.precision,row.status,[c.label,...parts.map(p=>p.ref)])) continue;
      const ref=lineLabel(tr,row.ref,row.lineNo);
      const actions=parts.map(p=>p.date>(state.closedThrough || '')?btn(tr('إلغاء المطابقة'),'void',p.ref,'small danger'):'').join('');
      const canClear=!history && !invalid && !row.future && row.left && f.to>(state.closedThrough || '') &&
        (!row.cheque || row.cheque.chequeDate<=f.to);
      const clear=!canClear?'':c.fxAccount?(row.cheque?btn(tr('مطابقة'),'acc-banking-clear',row.cheque.ref,'small'):
        btn(tr('مطابقة'),'acc-fx-clear',row.ref,'small')):btn(tr('مطابقة'),'acc-clear',cashMovementKey(c.cashAccount,row.ref,row.lineNo),'small');
      const matched=parts.reduce((n,p)=>sum(n,p.allocatedAmount),0);
      const values=[c.label,row.date,ref,row.description,Math.max(0,row.amount),Math.max(0,-row.amount),
        matched,row.left,c.currency,labels[row.status],parts.map(p=>p.date).join(' / '),parts.map(p=>p.ref).join(' / ')];
      lines.push({date:history?parts.at(-1).date:row.date,amount:row.amount,c,row,values,parts,actions:clear+actions});
    }
  }
  for (const item of f.ledger.values()) if (invalid) for (const error of item.errors) if (error.posting>f.to) {
    const {c}=item;
    lines.push({date:error.date,amount:error.amount,c,row:{ref:error.transactionRef},parts:[error],
      actions:error.date>(state.closedThrough || '')?btn(tr('إلغاء المطابقة'),'void',error.ref,'small danger'):'',
      values:[c.label,error.posting,error.transactionRef,'',0,0,error.amount,0,c.currency,titles.invalid,error.date,error.ref]});
  }
  if (history) {
    const seen=new Set();
    for (const r of f.entries) for (const part of r.allocations || []) {
      if (!part.offset || seen.has(part.ref) || part.date<f.from || part.date>f.to) continue;
      const c=f.byKey.get(sourceKey(r));
      if (!c) continue;
      const amount=Math.sign(r.amount)*part.allocatedAmount;
      if (!filterAmounts(params,r,amount,c.precision,'cleared',[r.reference,r.party,part.ref,part.transactionRef])) continue;
      seen.add(part.ref);
      lines.push({date:part.date,amount,c,row:{date:r.date},parts:[part],offset:true,actions:undoButton(ctx,r,part),
        values:[c.label,r.date,r.description,part.transactionRef,Math.max(0,amount),Math.max(0,-amount),
          part.allocatedAmount,0,c.currency,tr('حركة عكسية'),part.date,part.ref]});
    }
  }
  lines.sort(bankOrder(params));
  const balanceHeads=[tr('الحساب'),tr('رصيد الدفاتر'),tr('مقبوضات غير مطابقة'),tr('مدفوعات غير مطابقة'),
    tr('الرصيد المتوقع في كشف البنك'),tr('الرصيد الختامي لكشف البنك'),tr('الفرق')];
  const balances=summary.map(([label,...ns],i)=>{
    const c=f.accounts[i];
    return [exporting?label:E(label),...ns.map(n=>exporting?(n==null?'':n/10**c.precision):bankMoney(ctx,c,n))];
  });
  if (exporting) {
    const data=lines.map(({values,c})=>values.map((v,i)=>i>=4 && i<=7?v/10**c.precision:v));
    if (!statement) return ctx.csv('bank-'+f.view,heads,data);
    // Add the statement totals without mixing currencies or summing residuals across accounts.
    return ctx.csv('bank-statement',[...heads,...balanceHeads.slice(1)],[
      ...data.map(row=>[...row,...Array(6).fill('')]),
      ...balances.map(([account,...ns],i)=>[account,f.to,'',tr('الإجمالي'),'','','','',f.accounts[i].currency,'','','',...ns])]);
  }
  const body=lines.map(({values,c,row,parts,actions,offset})=>[
    E(values[0]),E(row.date || values[1]),offset?E(values[2]):btn(values[2],'detail',row.ref,'small ghost'),E(values[3]),
    ...values.slice(4,8).map(n=>bankMoney(ctx,c,n)),E(c.currency),pill(values[9],row.left?'open':'closed'),
    E(values[10]),parts.map(p=>(p.offset?E(p.ref):btn(p.ref,'detail',p.ref,'small ghost'))+' '+bankMoney(ctx,c,p.allocatedAmount ?? p.amount)).join('<br>'),
    '<div class="actions">'+actions+'</div>']);
  const receipts=new Map();
  for (const file of state.bankFeed?.receipts || []) for (const ref of file.refs || [file.ref]) {
    if (!receipts.has(ref)) receipts.set(ref,[]);
    receipts.get(ref).push(file);
  }
  for (const [i,{row}] of lines.entries()) for (const file of receipts.get(row.ref) || [])
    body[i][2]+='<div>'+btn(file.name,'acc-feed-receipt',file.id,'small ghost','download')+'</div>';
  return ctx.panel(titles[f.view],statement?tr('الحركات المتبقية حتى تاريخ النهاية، بما فيها الفترات السابقة.'):
    invalid?tr('حركات بتاريخ مطابقة يسبق الترحيل أو استحقاق الشيك.'):'',
    (statement?ctx.table(balanceHeads,balances,{compact:true}):'')+ctx.table([...heads,''],body,{compact:true,
      empty:invalid?tr('لا توجد مطابقات بتواريخ غير صحيحة.'):tr('لا توجد حركات في الفترة')}));
}

export const reviewLabels=tr=>({
  transactions:tr('الحركات'),match:tr('المطابقة والإنشاء'),statement:tr('كشف التسوية البنكية'),
  clearances:tr('ملخص المطابقة البنكية'),invalid:tr('المطابقات غير الصحيحة'),history:tr('سجل المطابقة'),imports:tr('سجل الاستيراد'),
});
