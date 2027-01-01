import {fiscalPeriodAt} from '../../../../public/budget-period.js';
import {fiscalStart} from '../../../../public/fiscal-year.js';
import {bankField,bankMoney,bankOrder,filterAmounts,sourceKey,statusLabels} from './review.js';
import {localAccounts} from './local-statement.js';
import {invoiceCutoff} from '../parties/statements.js';
import {lineLabel} from './distribution.js';
import {clearanceEntries} from './clearance-summary-data.js';

const page='bank-clearance-summary';
const titles=tr=>({journal:tr('قيد يومية'),payment:tr('سند الدفع'),sales:tr('فاتورة مبيعات'),
  purchase:tr('فاتورة شراء'),other:tr('أخرى')});
const columns=tr=>[tr('نوع مستند الدفع'),tr('سند الدفع'),tr('تاريخ الترحيل'),
  tr('رقم الشيك أو المرجع'),tr('تاريخ المطابقة'),tr('الحساب المقابل'),tr('المبلغ')];
const stateOf=row=>row.status==='pending'?'open':row.status;
const partsOf=row=>row.legs.flatMap(leg=>leg.parts);
const documentType=(ctx,r,labels)=>r.kind==='other'?ctx.TYPE?.[r.type] || labels.other:labels[r.kind];
const label=(tr,c)=>c.label.split(' · ').slice(1).join(' · ')+(c.disabled?' · '+tr('معطّل'):'');
const invalid=tr=>tr('راجع الحساب والفترة وفلاتر الحركات البنكية.');

// Resolve defaults once for the header, the report and its export. An explicit
// unknown account must not silently fall back to a different account.
export function summaryDefaults(ctx) {
  const {state,params:p}=ctx;
  const accounts=localAccounts(ctx);
  const company=state.bankDirectory?.accounts.find(a=>a.isCompanyAccount && a.isDefault && !a.disabled);
  const key=p.has('fxAccount')?'fx:'+p.get('fxAccount'):p.get('account');
  const selected=key ? accounts.find(a=>a.key===key) :
    accounts.find(a=>company && a.key===sourceKey(company)) || accounts.find(a=>a.key==='111' && !a.disabled) ||
    accounts.find(a=>!a.disabled) || accounts[0];
  if (selected && !key) for (const [name,value] of Object.entries(bankField(selected))) p.set(name,value);
  const limit=invoiceCutoff(ctx);
  const first=fiscalStart(fiscalPeriodAt(state,p.get('bfTo') || limit));
  if (!p.has('bfFrom')) p.set('bfFrom',first<state.start?state.start:first);
  if (!p.has('bfTo')) p.set('bfTo',limit);
  if (!p.has('bcView')) p.set('bcView','entries');
  return {selected,accounts,from:p.get('bfFrom'),to:p.get('bfTo'),limit};
}

export function clearanceReport(ctx,scope) {
  const {params:p,state,tr}=ctx;
  const {selected:c,from,to,limit}=scope;
  if (!c || from>to || from<state.start || to>limit || p.has('bfInvalid') ||
      p.has('account') && p.has('fxAccount')) return {error:invalid(tr)};
  // Keep later settlement dates confined to this posting-date report.
  const snapshot=state.bankClearance;
  const ledger=snapshot?.clearances ? {...state,clearances:snapshot.clearances,
    fx:{...state.fx,movements:snapshot.movements},banking:{...state.banking,cheques:snapshot.cheques}} : state;
  const labels=titles(tr);
  const rows=clearanceEntries(ledger,c.key,from,to).filter(r=>
    (!p.has('bcType') || p.get('bcType')===r.kind) &&
    filterAmounts(p,r,r.amount,c.precision,stateOf(r),[r.reference,r.against,documentType(ctx,r,labels),
      r.referenceDate,r.legs.map(l=>l.ref),partsOf(r).map(a=>a.ref)]));
  if (p.has('bfOrder') && p.get('bfOrder')!=='asc') rows.sort(bankOrder(p,()=>c.precision));
  const totals={receipts:0,payments:0,cleared:0,partial:0,pending:0};
  for (const r of rows) {
    totals[r.status]++;
    const key=r.amount>0?'receipts':'payments';
    totals[key]+=Math.abs(r.amount);
    if (!Number.isSafeInteger(totals[key])) throw RangeError();
  }
  return {rows,totals};
}

export function summaryNav({params,tr,link,E}) {
  const active=params.get('bcView');
  const filters=Object.fromEntries(params);
  const tab=(view,title)=>link(page,title,{...filters,bcView:view},'btn small '+(active===view?'primary':'ghost'));
  return '<nav class="bf-nav" aria-label="'+E(tr('ملخص المطابقة البنكية'))+'">'+
    tab('entries',tr('تفاصيل السندات'))+tab('month',tr('الملخص الشهري للحسابات'))+'</nav>';
}

function filters(ctx,f) {
  const {state,params:p,tr,E,link}=ctx;
  const field=(title,content)=>'<label class="gl-field"><span>'+E(title)+'</span>'+content+'</label>';
  const input=(name,title,type,attrs='')=>field(title,'<input type="'+type+'" name="'+name+
    '" value="'+E(p.get(name) || '')+'" '+attrs+'>');
  const select=(name,title,options,current=p.get(name) || '',required=false)=>field(title,
    '<select name="'+name+'"'+(required?' required':'')+'>'+
    (required?'':'<option value="">'+E(tr('الكل'))+'</option>')+
    options.map(([key,label])=>'<option value="'+E(key)+'"'+(key===current?' selected':'')+'>'+E(label)+'</option>').join('')+'</select>');
  const dates='required min="'+E(state.start)+'" max="'+E(ctx.today())+'"';
  const choices=f.accounts.map(c=>[c.key,label(tr,c)]);
  if (!f.selected) choices.unshift(['',tr('اختر الحساب')]);
  const opened=['bfMin','bfMax','bfKind','bcType'].some(k=>p.has(k)) || p.has('bfOrder') && p.get('bfOrder')!=='asc';
  return '<form id="acc-bc-filters" class="bf-filters br-filters"><div class="bc-primary">'+
    select('bankAccount',tr('حساب مصرفي'),choices,f.selected?.key,true)+
    input('bfFrom',tr('من تاريخ'),'date',dates)+input('bfTo',tr('إلى تاريخ'),'date',dates)+
    select('bfState',tr('الحالة'),Object.entries(statusLabels(tr)))+
    '<button type="submit" class="btn primary">'+E(tr('عرض التقرير'))+'</button></div>'+
    '<div class="bf-footer">'+input('bfTerm',tr('بحث'),'search','maxlength="160" placeholder="'+E(tr('السند أو الشيك أو الحساب المقابل'))+'"')+
    '<details'+(opened?' open':'')+'><summary>'+E(tr('فلاتر إضافية'))+'</summary><div class="bf-fields">'+
    select('bcType',tr('نوع مستند الدفع'),Object.entries(titles(tr)))+
    select('bfKind',tr('نوع الحركة'),[['receipt',tr('قبض')],['payment',tr('دفع')]])+
    input('bfMin',tr('أقل مبلغ'),'number','min="0" step="0.001"')+
    input('bfMax',tr('أعلى مبلغ'),'number','min="0" step="0.001"')+
    select('bfOrder',tr('الترتيب'),[['asc',tr('الأقدم أولًا')],['desc',tr('الأحدث أولًا')],
      ['large',tr('الأعلى مبلغًا')],['small',tr('الأقل مبلغًا')]],p.get('bfOrder') || 'asc',true)+
    '</div></details>'+link(page,tr('مسح الفلاتر'),{},'btn small ghost')+
    '</div><p class="form-error" role="alert"></p></form>';
}

function overview(ctx,c,{rows,totals:t}) {
  const {tr,E}=ctx;
  const stat=(label,value)=>'<div><span>'+E(label)+'</span><strong>'+value+'</strong></div>';
  const money=n=>bankMoney(ctx,c,n);
  return '<div class="gl-balances bf-balances bc-stats">'+stat(tr('قبض'),money(t.receipts))+
    stat(tr('دفع'),money(t.payments))+stat(tr('صافي الحركة'),money(t.receipts-t.payments))+
    stat(tr('سندات مكتملة المطابقة'),'<bdi dir="ltr">'+t.cleared+' / '+rows.length+'</bdi>'+
      '<progress value="'+t.cleared+'" max="'+(rows.length || 1)+'"></progress>')+'</div>';
}

function exportEntries(ctx,f,rows) {
  const {csv,view,tr}=ctx;
  const scale=10**f.selected.precision;
  const labels=titles(tr),statuses=statusLabels(tr);
  return csv(view,[...columns(tr),tr('رمز العملة'),tr('الحساب'),tr('الحالة'),tr('رقم البند'),tr('تاريخ المرجع'),
    tr('المبلغ المطابق'),tr('المتبقي للمطابقة'),tr('مرجع المطابقة'),tr('تواريخ المطابقة'),tr('مراجع الحركات')],
    rows.map(r=>[documentType(ctx,r,labels),r.ref,r.date,r.reference,r.clearanceDate,r.against,r.amount/scale,
      f.selected.currency,label(tr,f.selected),statuses[stateOf(r)],r.lineNo || '',r.referenceDate,
      r.matched/scale,r.left/scale,partsOf(r).map(p=>p.ref).join(' / '),partsOf(r).map(p=>p.date).join(' / '),
      r.legs.map(l=>l.ref).join(' / ')]));
}

function against(ctx,f,r) {
  const {link,state,E}=ctx;
  if (r.againstAccounts.length) return r.againstAccounts.map(account=>link('general-ledger',
    [account,state.accounts[account]?.[0]].filter(Boolean).join(' · '),{account,glFrom:f.from,glTo:f.to})).join('، ');
  if (r.partyKey && r.partyKind) return link(r.partyKind==='customer'?'customers':'suppliers',r.against,
    {party:r.partyKey,glFrom:f.from,glTo:f.to,...(r.partyKind==='employee' && {csType:'other'})});
  return E(r.against || '—');
}

function entriesTable(ctx,f,rows) {
  const {tr,E,table,link,btn,state}=ctx;
  const c=f.selected;
  const labels=titles(tr),statuses=statusLabels(tr);
  const money=n=>bankMoney(ctx,c,n);
  const existing=new Set(state.records.map(r=>r.ref));
  const document=(ref,name=ref)=>existing.has(ref)?btn(name,'detail',ref,'small ghost'):E(name);
  const transaction=leg=>'<div class="bc-leg">'+document(leg.ref,lineLabel(tr,leg.ref,leg.lineNo))+
    money(leg.amount)+leg.parts.map(part=>'<div><bdi>'+E(part.date)+'</bdi> '+document(part.ref)+' '+
      money(part.allocatedAmount)+'</div>').join('')+'</div>';
  const links={payment:'payments',journal:'journal-entry',sales:'sales-invoices',purchase:'purchase-invoices'};
  const body=rows.map(r=>{
    const type=documentType(ctx,r,labels);
    const title=links[r.kind]?link(links[r.kind],type,{}):E(type);
    const name=lineLabel(tr,r.ref,r.lineNo);
    // The first ledger leg shares the payment header ID. For a distributed
    // voucher open the whole receipt, leaving individual legs in Details.
    const reference=r.kind==='payment' && r.legs.length>1 ?
      btn(name,'acc-banking-receipt',r.ref,'small ghost')+'<span class="bc-print-ref">'+E(name)+'</span>' : document(r.ref,name);
    const info=link('bank-reconciliation',tr('تواريخ المطابقة'),{...bankField(c),bfView:'dates',
      bfFrom:f.from,bfTo:f.to,brCleared:'1',brInvoices:'1',bfTerm:r.legs[0].ref===r.ref?r.ref:r.legs[0].ref},'btn small');
    const all=partsOf(r);
    const more='<details><summary>'+E(tr('التفاصيل'))+'</summary>'+
      '<div class="bc-parts">'+r.legs.map(transaction).join('')+
      (r.left?'<small>'+E(tr('المتبقي للمطابقة'))+' '+money(r.left)+'</small>':'')+info+'</div></details>';
    const status='<span class="bc-state '+stateOf(r)+'">'+E(statuses[stateOf(r)])+'</span>';
    return [title,reference+more,'<bdi>'+E(r.date)+'</bdi>',
      '<bdi>'+E(r.reference || '—')+'</bdi>'+(r.referenceDate?'<small><bdi>'+E(r.referenceDate)+'</bdi></small>':''),
      (r.clearanceDate?'<bdi>'+E(r.clearanceDate)+'</bdi>':'')+status+
      (r.status==='partial' && all.length?'<small>'+money(r.matched)+'</small>':''),
      against(ctx,f,r),'<strong class="'+(r.amount>0?'good':'bc-negative')+'">'+money(r.amount)+'</strong>'];
  });
  return '<div class="bc-entries">'+table(columns(tr),body,{compact:true,mobileLabels:true,
    empty:tr('لا توجد حركات في الفترة'),hint:tr('راجع الحساب والفترة وفلاتر الحركات البنكية.')})+'</div>';
}

export function renderClearance(ctx,exporting) {
  const {tr,panel,link,toast}=ctx;
  const f=ctx.clearance || summaryDefaults(ctx);
  const c=f.selected;
  let report;
  try { report=clearanceReport(ctx,f); }
  catch (error) {
    if (!(error instanceof RangeError)) throw error;
    report={error:tr('تجاوز مجموع الأرصدة دقة الحساب.')};
  }
  if (exporting) return report.error?toast(report.error,true):exportEntries(ctx,f,report.rows);
  const head='<div class="bc-desk bf-desk">'+summaryNav(ctx)+filters(ctx,f);
  if (report.error) return head+panel(tr('ملخص المطابقة البنكية'),report.error,'',link(page,tr('مسح الفلاتر'),{},'btn small'))+'</div>';
  const period={...bankField(c),bfFrom:f.from,bfTo:f.to};
  const tools=link('bank-reconciliation',tr('التسوية البنكية'),period,'btn small')+
    link('bank-reconciliation',tr('تواريخ المطابقة'),{...period,bfView:'dates',brCleared:'1',brInvoices:'1'},'btn small')+
    (c.fxAccount?link('currency-ledger',tr('دفتر العملات'),bankField(c),'btn small'):
      link('general-ledger',tr('دفتر الأستاذ العام'),{account:c.key,glFrom:f.from,glTo:f.to},'btn small'));
  return head+overview(ctx,c,report)+panel(label(tr,c)+' · '+report.rows.length,
    tr('تُعرض السندات حسب تاريخ الترحيل. يظهر تاريخ اكتمال المطابقة ولو وقع بعد نهاية الفترة.'),
    entriesTable(ctx,f,report.rows),tools)+'</div>';
}
