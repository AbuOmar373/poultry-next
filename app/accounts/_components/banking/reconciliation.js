import {bankCandidateIndex,cashMovementKey} from '../../../../public/bank-fx.js';
import {referencePeriod} from '../../../../public/bank-filters.js';
import {invoiceCutoff} from '../parties/statements.js';
import {localAccounts,openLocalStatement} from './local-statement.js';
import {activeConnections} from './feed.js';
import {scope,matchPane,importLog,canTransfer} from './desk.js';
import {matchingRules} from './rules.js';
import {bankRemaining,lineLabel} from './distribution.js';
import {sourceKey,streamKey,bankMoney,bankField,ledgerTable,filterAmounts,bankOrder,statusLabels,statusOf} from './review.js';
import {reconciliationFilters} from './reconciliation-filters.js';
import * as reports from './reconciliation-reports.js';
import * as clearance from './clearance.js';
import * as transaction from './transaction.js';
import {openOffset,offsetPayload,undoButton} from './offset.js';

const page='bank-reconciliation';
const period=f=>({...bankField(f.selected),bfFrom:f.from,bfTo:f.to});

export function defaultBank(ctx) {
  const {params:p,state,month}=ctx;
  if (!p.has('account') && !p.has('fxAccount')) {
    const accounts=localAccounts(ctx);
    const key=state.bankDirectory?.accounts.find(a=>a.isCompanyAccount && a.isDefault && !a.disabled);
    const chosen=accounts.find(a=>key && a.key===sourceKey(key)) ||
      accounts.find(a=>a.key==='111' && !a.disabled) || accounts.find(a=>!a.disabled) || accounts[0];
    if (chosen) for (const [name,value] of Object.entries(bankField(chosen))) p.set(name,value);
  }
  if (!p.has('bfView')) p.set('bfView',p.has('status')?'manual':'match');
  if (!p.has('bfFrom')) p.set('bfFrom',[state.start,month+'-01'].sort().at(-1));
  if (!p.has('bfTo')) p.set('bfTo',invoiceCutoff(ctx));
}

// A statement and its matching voucher may have different dates. The cutoff
// governs what was outstanding then, but a later clearance still locks the line.
function manual(ctx,f,exporting) {
  const {tr,E,state,btn,panel,params:p,table,link}=ctx;
  const c=f.selected,item=f.ledger.get(c.key);
  const only=f.view==='manual',status=p.get('status');
  const keep=only?p:new URLSearchParams();
  const rows=item.lines.filter(r=>(!status || (status==='pending'?r.left:r.status===status)) &&
    filterAmounts(keep,r,r.amount,c.precision,r.status,[r.book,...r.parts.map(a=>a.ref)]))
    .sort(bankOrder(keep));
  const heads=[tr('تاريخ القيد'),tr('المرجع'),tr('دفتر مالي'),tr('البيان'),tr('قبض'),tr('دفع'),
    tr('المبلغ المطابق'),tr('المتبقي للمطابقة'),tr('تاريخ المطابقة')];
  const scale=10**c.precision;
  const money=n=>bankMoney(ctx,c,n);
  const name=r=>lineLabel(tr,r.ref,r.lineNo);
  if (exporting) return ctx.csv('bank-ledger',[...heads,tr('رمز العملة'),tr('مرجع المطابقة')],rows.map(r=>
    [r.date,name(r),r.book,r.description,Math.max(0,r.amount)/scale,Math.max(0,-r.amount)/scale,
      r.cleared/scale,r.left/scale,r.parts.map(a=>a.date).join(' · '),c.currency,r.parts.map(a=>a.ref).join(' · ')]));
  const closed=state.closedThrough || '';
  const matches=r=>r.parts.map(part=>'<div class="actions">'+btn(part.ref,'detail',part.ref,'small ghost')+
    money(part.allocatedAmount)+(part.date>closed?btn(tr('إلغاء المطابقة'),'void',part.ref,'small danger'):'')+'</div>').join('');
  function action(r) {
    if (r.future) return E(tr('مطابقة بعد تاريخ النهاية'));
    if (!r.left || c.disabled || f.to<=closed) return '';
    if (r.cheque && c.fxAccount) return btn(tr('مطابقة'),'acc-banking-clear',r.cheque.ref,'small');
    return c.fxAccount?btn(tr('مطابقة'),'acc-fx-clear',r.ref,'small'):
      btn(tr('مطابقة'),'acc-clear',cashMovementKey(c.key,r.ref,r.lineNo),'small');
  }
  const statusSelect='<select class="select-top" data-acc-filter="status" aria-label="'+E(tr('الحالة'))+'">'+
    [['',tr('الكل')],['pending',tr('قيد المطابقة')],['partial',tr('مطابقة جزئية')],['cleared',tr('تمت المطابقة')]]
      .map(([v,label])=>'<option value="'+v+'"'+(status===v?' selected':'')+'>'+E(label)+'</option>').join('')+'</select>';
  const tools=statusSelect+(c.disabled?'':btn(tr('استيراد كشف البنك')+' · CSV','acc-statement',c.key,'small','upload')+
    btn(tr('إضافة حركات كشف البنك'),'acc-feed-statement',c.key,'small','plus'))+
    (!only?link(page,tr('مطابقة الدفتر'),{...period(f),bfView:'manual'},'btn small'):'');
  const compare='<div class="br-check"><span>'+E(tr('رصيد الدفاتر'))+' '+money(item.book)+'</span>'+
    '<span>'+E(tr('مقبوضات غير مطابقة'))+' '+money(item.receipts)+'</span>'+
    '<span>'+E(tr('مدفوعات غير مطابقة'))+' '+money(item.payments)+'</span>'+
    '<div class="acc-check">'+ctx.field({name:'statement',type:'number',step:String(10**-c.precision),
      label:tr('رصيد كشف البنك للمقارنة'),required:false})+
    '<span>'+E(tr('الفرق'))+' <strong data-acc-difference="'+item.expected+'" data-precision="'+c.precision+
    '">—</strong></span></div></div>';
  return panel(tr('مطابقة الدفتر'),tr('من بداية التسجيل حتى تاريخ النهاية'),compare+
    table([...heads,tr('تفاصيل المطابقة')],rows.map(r=>[E(r.date),btn(name(r),'detail',r.ref,'small ghost'),
      E(r.book || '—'),E(r.description || '—'),money(Math.max(0,r.amount)),money(Math.max(0,-r.amount)),
      money(r.cleared),money(r.left),E(r.parts.map(a=>a.date).join(' · ') || '—'),matches(r)+action(r)]),
      {compact:true,empty:tr('لا توجد حركات في الفترة')}),tools);
}

function tools(ctx,f) {
  const {link,tr,btn,state}=ctx,c=f.selected;
  const profile=state.bankDirectory?.accounts.find(a=>a.isCompanyAccount && sourceKey(a)===f.key);
  const buttons=[];
  if (!c.disabled && f.to>(state.closedThrough || ''))
    buttons.push(btn(tr('رفع كشف البنك'),'acc-br-upload',f.key,'primary small','upload'));
  const auto=[...f.shown].filter(([key])=>f.entries.some(r=>streamKey(r)===key && r.date>(state.closedThrough || '') && bankRemaining(r)));
  for (const [key,source] of auto) {
    const suffix=auto.length>1?' · '+(source.manual?tr('كشف البنك المحلي'):source.provider):'';
    buttons.push(btn(tr('مطابقة تلقائية')+suffix,'acc-feed-auto',key,'small'));
  }
  for (const [key,source] of f.shown) if (!source.manual && !source.disabled && !source.unlinked)
    buttons.push(btn(tr('مزامنة الحركات'),'acc-feed-sync',key,'small'));
  if (profile) buttons.push(link('bank-accounts',tr('حساب مصرفي'),{baRef:profile.ref},'btn small'));
  buttons.push(link('bank-feed',tr('الخدمات المصرفية'),period(f),'btn small'));
  buttons.push(c.fxAccount?link('currency-ledger',tr('دفتر العملات'),bankField(c),'btn small'):
    link('general-ledger',tr('دفتر الأستاذ العام'),{...bankField(c),glFrom:f.from,glTo:f.to},'btn small'));
  return '<div class="actions br-tools">'+buttons.join('')+'</div>';
}

function movements(ctx,f,exporting) {
  const {state,tr,btn,E,table,panel,link,params:p}=ctx,c=f.selected;
  const heads=[tr('التاريخ'),tr('البيان'),tr('الرقم المرجعي'),tr('الطرف'),tr('قبض'),tr('دفع'),tr('المبلغ المطابق'),
    tr('متبقي الحركة'),tr('الحالة')];
  const status=statusLabels(tr);
  const stateOf=r=>status[statusOf(bankRemaining(r),Math.abs(r.amount))];
  const amount=r=>Math.abs(r.amount)-bankRemaining(r);
  const money=n=>bankMoney(ctx,c,n);
  const scale=10**c.precision;
  if (exporting) return ctx.csv('bank-reconciliation',[...heads,tr('رمز العملة'),tr('المصدر'),tr('تفاصيل الحركة'),
    tr('ملاحظات'),tr('مرجع المطابقة'),tr('معرّف الحركة البنكية')],f.rows.map(r=>[
      r.date,r.description,r.reference,r.party,Math.max(0,r.amount)/scale,Math.max(0,-r.amount)/scale,
      amount(r)/scale,bankRemaining(r)/scale,stateOf(r),c.currency,f.shown.get(streamKey(r)).label,
      r.memo,r.comment,r.allocations?.map(a=>a.ref).join(' · ') || r.clearanceRef,r.id]));
  const find=bankCandidateIndex(state,referencePeriod(p));
  const closed=state.closedThrough || '';
  const canEdit=r=>r.date>closed && bankRemaining(r);
  const matching=f.view==='match';
  const focused=f.rows.find(r=>r.id===p.get('bfRow')) || f.rows[0];
  const work=matching && focused?matchPane(ctx,f,find,matchingRules(ctx)):'';
  const check=f.rows.some(canEdit)?'<label class="checkbox-row"><input type="checkbox" data-bf-all> '+E(tr('تحديد الكل'))+'</label>':'';
  const batch='<div class="actions bf-selection" hidden><strong data-bf-count></strong>'+
    (c.disabled?'':(c.fxAccount?'':btn(tr('إنشاء مستند ومطابقته'),'acc-feed-entry','','small'))+
      btn(tr('تسجيل دفعة'),'acc-feed-payment','','small')+btn(tr('تحويل داخلي'),'acc-feed-transfer','','small'))+
    btn(tr('توزيع المطابقة'),'acc-feed-batch','','small')+'</div>';
  const records=f.rows.map(r=>{
    const editable=canEdit(r);
    const box=editable?'<input type="checkbox" data-bf-check value="'+E(r.id)+'" aria-label="'+
      E(tr('تحديد الحركة')+' '+r.description)+'" data-transfer="'+(canTransfer(state,r)?1:0)+'"> ':'';
    const actions=[];
    if (editable) {
      const target={...Object.fromEntries(p),bfView:'match',bfRow:r.id};
      delete target.bfState;
      if (!matching || focused!==r) actions.push(link(page,tr('مراجعة المطابقة'),target,'btn small primary'));
      if (find(r).length) actions.push(btn(tr('توزيع المطابقة'),'acc-feed-allocate',r.id,'small'));
      if (!c.disabled && (!matching || focused!==r)) actions.push(btn(tr('تعديل الحركة البنكية'),'acc-br-transaction',r.id,'small ghost'));
      if (r.manual && !amount(r)) actions.push(btn(tr('إزالة'),'acc-feed-remove',r.id,'small danger'));
    }
    for (const part of r.allocations?.length?r.allocations:r.clearanceRef?[{ref:r.clearanceRef,date:r.date}]:[]) {
      if (part.offset) {
        actions.push('<small>'+E(tr('حركة عكسية')+' · '+part.transactionRef)+'</small>'+money(part.allocatedAmount)+undoButton(ctx,r,part));
        continue;
      }
      actions.push(btn(part.ref,'detail',part.ref,'small ghost'));
      if (part.date>closed) actions.push(btn(tr('إلغاء المطابقة'),'void',part.ref,'small danger'));
    }
    return [box+E(r.date),'<span'+(matching && focused===r?' class="br-active"':'')+'>'+E(r.description || r.id.slice(-8))+
      '</span><small>'+E([r.memo,r.comment].filter(Boolean).join(' · '))+'</small>',E(r.reference || '—'),E(r.party || '—'),
      money(Math.max(0,r.amount)),money(Math.max(0,-r.amount)),money(amount(r)),money(bankRemaining(r)),E(stateOf(r)),
      '<div class="actions">'+actions.join('')+'</div>'];
  });
  return work+panel(matching?tr('الحركات غير المطابقة'):tr('حركات البنك المستوردة'),tr('الحركات')+' · '+records.length,
    batch+table([...heads,''],records,{compact:true,empty:tr('لا توجد حركات بنكية مطابقة للفلاتر.')}),check);
}

export function render(ctx,exporting) {
  const {state,tr,params:p,link,panel}=ctx;
  const {table}=ctx;
  ctx={...ctx,table:(heads,rows,options)=>table(heads,rows,{...options,mobileLabels:true})};
  const reject=message=>exporting?ctx.toast(message,true):panel(tr('التسوية البنكية'),message,'',
    link(page,tr('مسح الفلاتر'),{},'btn small')+link('bank-accounts',tr('حساب مصرفي'),{},'btn small'));
  try {
    const f=scope(ctx,localAccounts(ctx),activeConnections(state),{from:p.get('bfFrom'),to:p.get('bfTo'),limit:invoiceCutoff(ctx)});
    if (f.error || !f.selected || p.has('brBook') && p.get('brBook')!=='shared' &&
        !state.setup.some(b=>b.type==='finance_book' && b.ref===p.get('brBook')))
      return reject(f.error || tr('راجع الحساب والفترة وفلاتر الحركات البنكية.'));
    const renderer={dates:clearance.render,summary:reports.render,reconciliation:reports.render,invalid:reports.render,
      history:ledgerTable,imports:importLog,manual,match:movements,transactions:movements}[f.view];
    if (exporting) return f.view==='match' && !f.entries.length?manual(ctx,f,true):renderer(ctx,f,true);
    return '<div class="bf-desk br-desk" data-bf-view="'+f.view+'">'+reconciliationFilters(ctx,f)+tools(ctx,f)+
      reports.cards(ctx,f)+renderer(ctx,f,false)+(f.view==='match'?manual(ctx,f,false):'')+'</div>';
  } catch (error) {
    if (error instanceof RangeError) return reject(tr('تجاوز مجموع الأرصدة دقة الحساب.'));
    throw error;
  }
}

export function open(ctx,action,source) {
  if (action==='acc-br-pair' || action==='acc-br-unpair') {
    return openOffset(ctx,action,source,localAccounts(ctx));
  }
  if (action==='acc-br-dates') return clearance.open(ctx,action,source);
  if (action==='acc-br-transaction') return transaction.open(ctx,action,source);
  if (action==='acc-br-upload') {
    openLocalStatement(ctx,source);
    const form=document.getElementById('acc-feed-statement');
    if (form) {
      form.dataset.reconcile='1';
      form.querySelector('details').open=true;
    }
  }
}
export function payload(form,raw) {
  if (form.id==='acc-br-pair' || form.id==='acc-br-unpair') return offsetPayload(form,raw);
  if (form.id==='acc-br-dates') return clearance.payload(form,raw);
  if (form.id==='acc-br-transaction') return transaction.payload(form,raw);
}
