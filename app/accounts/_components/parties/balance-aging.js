import {ledgerPostings} from '../reports/gl-report.js';
import {ledgerDate} from '../../../../public/ledger-filters.js';
import {dimensionKey} from '../../../../public/accounting-dimensions.js';
import {receivableVouchers} from './receivable-ledger.js';
import {receivableTerms} from './receivable-age.js';

// A settlement outside the selected dates (or in another book/center) can
// change invoice.balance. Use only posted control-account legs for amounts.
function outstanding(state,ledger,ar) {
  const events=new Map(state.events.map(event=>[event.ref,event]));
  const invoices=new Map((state.invoices ?? []).filter(i=>i.account===ledger.account && i.date<=ledger.last)
    .map(i=>[i.ref,i]));
  const assets=new Map();
  for (const bill of invoices.values()) {
    const doc=events.get(bill.ref);
    if (doc?.type==='asset') assets.set(doc.code,bill);
  }
  const documents=new Map();
  for (const line of ledger.postings) {
    if (line.cancelled) continue;
    const {meta}=line;
    const event=events.get(line.ref);
    const bill=event?.type==='asset_edit'?assets.get(event.asset):
      invoices.get(meta.againstVoucher) || invoices.get(event?.invoice) || invoices.get(line.ref);
    const ref=bill?.ref || event?.journalRef || line.ref;
    // A manual voucher can contain separate parties, including unassigned
    // lines. A reversal belongs to the original voucher and party.
    const id=JSON.stringify([ref,bill?'':meta.partyKey || meta.party]);
    if (!documents.has(id)) {
      const source=bill || events.get(ref);
      documents.set(id,{
        ref,party:meta.party || bill?.party || '',date:source?.date || line.date,
        due:ledgerDate(source?.dueDate)?source.dueDate:'',balance:0,
      });
    }
    documents.get(id).balance+=ar?line.debit-line.credit:line.credit-line.debit;
  }
  return [...documents.values()].filter(row=>row.balance);
}

function installments(ctx,ledger,rows,ar) {
  const {state}=ctx;
  const templates=new Set(state.setup?.filter(t=>t.type==='payment_term' && t.installments?.length).map(t=>t.ref));
  if (!templates.size) return rows;
  const refs=new Set(state.events.filter(e=>templates.has(e.termRef)).map(e=>e.ref));
  if (!rows.some(r=>r.balance>0 && refs.has(r.ref))) return rows;
  // Read scoped book amounts before translating the closing balance. A
  // partial refund also needs the cash leg outside the selected control.
  const params=new URLSearchParams(ctx.params);
  params.delete('account');
  params.delete('glCurrency');
  const from=params.get('glFrom')?.slice(0,7) || state.month;
  const scoped=ledgerPostings({...ctx,params},from);
  const vouchers=receivableVouchers(state,scoped.postings,[],{
    reportDate:ledger.last,payable:!ar,partyCurrency:ledger.useOriginal && ledger.currency!==ledger.fx.base,
  });
  const byRef=new Map(vouchers.filter(v=>v.account===ledger.account && refs.has(v.ref)).map(v=>[v.ref,v]));
  return rows.flatMap(row=>{
    const voucher=byRef.get(row.ref);
    if (!voucher || voucher.outstanding<=0 || row.balance<=0) return [row];
    const parts=receivableTerms(voucher,state).filter(p=>p.outstanding>0);
    if (parts.reduce((n,p)=>n+p.outstanding,0)!==voucher.outstanding) return [row];
    // Cumulative shares keep translated buckets equal to the exact GL
    // closing balance even when a conversion rounds at the invoice level.
    let through=0n,previous=0;
    const total=BigInt(voucher.outstanding);
    return parts.map(part=>{
      through+=BigInt(part.outstanding);
      const next=Number((through*BigInt(row.balance)+total/2n)/total);
      const balance=next-previous;
      previous=next;
      return {...row,balance,due:part.due,termIndex:part.termIndex};
    }).filter(p=>p.balance);
  });
}

export function renderBalanceAging(ctx,exporting=false) {
  const {state,params,view,tr,E,F,link,panel,table}=ctx;
  const ar=view==='receivables';
  const ledger=ledgerPostings(ctx,params.get('glFrom')?.slice(0,7) || state.month);
  const {account,first,last,currency,fxPrecision,flags}=ledger;
  const node=state.chartOfAccounts?.find(a=>a.code===account);
  const type=account==='112'?'Receivable':['211','212'].includes(account)?'Payable':node?.accountType;
  const invalid=node?.isGroup || ledger.selection.length!==1 || type!==(ar?'Receivable':'Payable');
  const error=ledger.error || (invalid?tr('لا توجد حسابات مطابقة'):'');
  if (error) return exporting?ctx.toast?.(error,true):panel(error,'',link(view,tr('مسح الفلاتر'),{}));
  const movements=flags.has('noOpening');
  const documents=outstanding(state,ledger,ar);
  const rows=movements ? documents : installments(ctx,ledger,documents,ar);
  rows.sort((a,b)=>(a.due || '9999').localeCompare(b.due || '9999') ||
    a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  const terms=rows.some(row=>row.termIndex);
  const scale=10**fxPrecision;
  const ranges=[tr('غير متأخر'),tr('١–٣٠ يومًا'),tr('٣١–٦٠ يومًا'),tr('٦١–٩٠ يومًا'),tr('٩١–١٢٠ يومًا'),
    tr('أكثر من ١٢٠ يومًا'),tr('دون تحديد'),ar?tr('الرصيد الدائن'):tr('الرصيد المدين')];
  const buckets=ranges.map(()=>0);
  let total=0;
  for (const row of rows) {
    total+=row.balance;
    if (movements) continue;
    const days=row.balance>0 && row.due?Math.max(0,(Date.parse(last)-Date.parse(row.due))/86400000):null;
    const index=row.balance<0?7:days===null?6:Math.min(5,Math.ceil(days/30));
    row.days=days;
    row.range=ranges[index];
    buckets[index]+=row.balance;
  }
  if (![total,...buckets,...rows.map(r=>r.balance)].every(Number.isSafeInteger)) {
    const message=tr('تجاوز مجموع الأرصدة دقة الحساب.');
    return exporting?ctx.toast?.(message,true):panel(message,'',link(view,tr('مسح الفلاتر'),{}));
  }
  const heads=[tr('المرجع'),tr('الطرف'),tr('التاريخ'),tr('تاريخ الاستحقاق'),
    ...(terms?[tr('القسط')]:[]),
    ...(movements?[]:[tr('أيام التأخير'),tr('العمر')]),movements?tr('حركة الفترة'):tr('الرصيد الختامي')];
  const cells=row=>[row.ref,row.party || tr('دون تحديد'),row.date,row.due,
    ...(terms?[row.termIndex ?? '']:[]),
    ...(movements?[]:[row.days ?? '',row.range])];
  if (exporting) return ctx.csv([view,account,first,last,currency].join('-'),
    [tr('الحساب'),tr('العملة'),...heads],rows.map(row=>[account,currency,...cells(row),row.balance/scale]));
  const amount=n=>'<bdi class="num">'+E(F(n/scale,fxPrecision))+'</bdi>';
  const details=table(heads,rows.map(row=>[...cells(row).map(value=>value===''?'—':E(value)),amount(row.balance)]),
    {total:[E(tr('الإجمالي')),...Array(heads.length-2).fill(''),amount(total)],
      empty:tr('لا توجد حركات مطابقة'),hint:tr('راجع الفترة والفلاتر المحددة.')});
  const ages=movements || !rows.length?'':table(ranges,[buckets.map(amount)])+'<div class="separator"></div>';
  const label=movements?tr('حركة الفترة')+' · '+first+' – '+last:tr('الأرصدة حتى {date}',{date:last});
  const side=ar?'ar':'ap';
  const scoped={account,[side+'Date']:last};
  if (terms) scoped[side+'Flags']='terms';
  if (ledger.filters.book) scoped.book=ledger.filters.book;
  const centers=[...new Set([...(ledger.filters.center?[ledger.filters.center]:[]),...ledger.extra.center ?? []])];
  const dimensions={center:centers,project:ledger.projects};
  for (const [rule,selection] of ledger.dimensions) dimensions[dimensionKey(rule.code)]=selection;
  const selected=Object.entries(dimensions).filter(([,ids])=>ids?.length);
  if (selected.length) scoped[side+'Multi']=JSON.stringify(Object.fromEntries(selected));
  const actions=link('general-ledger',tr('دفتر الأستاذ العام'),Object.fromEntries(params),'btn')+
    link(view,ar?tr('تفاصيل الذمم المدينة'):tr('تفاصيل الذمم الدائنة'),scoped,'btn')+
    link(view,tr('مسح الفلاتر'),{},'btn');
  return panel(ledger.accounts.get(account).label+' · '+currency,label,ages+details,actions);
}
