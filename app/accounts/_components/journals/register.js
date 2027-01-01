import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { fiscalPeriodAt } from '../../../../public/budget-period.js';
import { fiscalStart, fiscalMonthEnd } from '../../../../public/fiscal-year.js';
import { matchesSearch } from '../../../../public/search-text.js';
import { bankMovements, cashMovementKey } from '../../../../public/bank-fx.js';
import { lineScope } from '../../../../public/accounting-dimensions.js';
import { dimensionReport } from '../ledger/custom-dimensions.js';
import { centerScope } from '../ledger/cost-centers.js';
import { journalTotals } from './amounts.js';
import {journalWithholding,withholdingRows} from '../../../../public/journal-withholding.js';
import {netSource} from './withholding.js';
import { voucherTypes } from './types.js';

export const journalStates = tr=>({
  draft:tr('مسودة'),posted:tr('معتمدة'),manual:tr('القيود اليدوية'),automatic:tr('القيود الآلية'),
  reversed:tr('قيد معكوس'),reversal:tr('قيد عكسي'),cancelled:tr('ملغاة'),
  bank_cash:tr('البنك والنقدية'),opening:tr('القيود الافتتاحية'),depreciation:tr('قيود الإهلاك'),
  pending:tr('قيد المطابقة'),partial:tr('مطابقة جزئية'),cleared:tr('تمت المطابقة'),
});
export const journalTypes = tr=>({...voucherTypes(tr),reversal:tr('قيد عكسي'),
  depreciation:tr('قيد إهلاك'),revaluation:tr('إعادة تقييم العملات'),
  credit_note:tr('إشعار دائن'),debit_note:tr('إشعار مدين'),automatic:tr('قيد آلي')});
export const journalColumns = tr=>({
  party:tr('البيان'),type:tr('نوع القيد'),company:tr('الشركة'),date:tr('تاريخ الترحيل'),debit:tr('مدين'),credit:tr('دائن'),ref:tr('المرجع'),
  status:tr('الحالة'),lineCount:tr('عدد البنود'),difference:tr('الفرق'),books:tr('الدفتر المالي'),centers:tr('مركز التكلفة'),
  currency:tr('العملة'),payee:tr('الطرف'),referenceNo:tr('رقم الشيك أو المرجع'),referenceDate:tr('تاريخ المرجع'),
  billNo:tr('رقم الفاتورة'),billDate:tr('تاريخ الفاتورة'),dueDate:tr('تاريخ الاستحقاق'),mode:tr('طريقة الدفع'),
  clearance:tr('المطابقة البنكية'),related:tr('المستند المرتبط'),author:tr('أنشأه'),modified:tr('آخر تعديل'),
  assignee:tr('المكلّف'),tags:tr('الوسوم'),
});
export const journalPreferences = ()=>({
  selection:new Set(),stars:[],onlyStarred:false,advanced:false,view:'list',sort:'date',desc:true,
  size:20,limit:20,columns:['party','type','company','date','debit','credit','ref'],
  text:'',start:'',end:'',voucherType:'',referenceNo:'',party:'',currency:'',assignee:'',tag:'',min:'',max:'',
});
const index = rows=>new Map(rows?.map(r=>[r.ref,r]));
const distinct = values=>[...new Set(values.filter(Boolean))].join(' · ');
const sum = (rows,key)=>rows.reduce((total,r)=>total+(r[key] ?? 0),0);

function typeOf(event,ref,lines) {
  if (event?.type==='reverse_journal') return 'reversal';
  if (event?.transfer) return 'contra';
  if (event?.type==='journal') return event.voucherType || 'journal';
  if (event?.type?.startsWith('open_')) return 'opening';
  if (event?.type==='fx_revalue') return 'revaluation';
  if (['credit_note','debit_note'].includes(event?.type)) return event.type;
  if (!event && ref.startsWith('DEP-')) return 'depreciation';
  if (!event && ref.startsWith('AC-')) {
    if (lines.some(l=>l.account==='AC2' || l.account==='AC4')) return 'deferred_revenue';
    if (lines.some(l=>l.account==='AC1' || l.account==='AC3')) return 'deferred_expense';
  }
  return 'automatic';
}

// One source may generate several postings (inventory, tax, separate books).
// Keep them together on the register and retain the scopes of the actual GL lines.
export function journalRows(ctx) {
  const {state,tr,TYPE} = ctx;
  const events = index(state.events), headers = index(state.journalEntries);
  const pairs = index(state.journalAutomation?.pairs);
  const schedules = new Map(state.journalAutomation?.repeats.map(r=>[r.source,r]));
  const payments = new Set(state.paymentEntries?.flatMap(p=>p.refs ?? [p.ref]));
  const remitted = new Set(state.collections?.remittances?.map(r=>r.transactionRef));
  const reversals = new Map(state.events.filter(e=>e.type==='reverse_journal').map(e=>[e.journalRef,e.ref]));
  const organization = index(state.journalOrganization), setup = index(state.setup);
  const staff = new Map(state.salesAssignees?.map(u=>[u.username,u.name]));
  const movements = new Map(bankMovements(state).map(m=>[cashMovementKey(m.account,m.ref,m.lineNo),m]));
  const states = journalStates(tr), types = journalTypes(tr);
  const rates = index(state.fx?.rates);
  const base = baseCurrency(state);
  const company = state.professional?.find(d=>d.kind==='company')?.name || state.name;
  const posted = new Map();
  for (const j of state.journal) {
    const key = JSON.stringify([j.date,j.ref]);
    if (!posted.has(key)) posted.set(key,{date:j.date,ref:j.ref,lines:[],descriptions:new Set()});
    const doc = posted.get(key);
    doc.descriptions.add(j.desc);
    // Generated dimension offsets belong in the ledger, not in the
    // source journal's line count, printable amounts or copy operation.
    for (const l of j.lines) if (!l.offsetDimension) doc.lines.push({...l,...lineScope(j,l),description:j.desc});
  }
  const rows = [];
  const reserved = new Set([...events.keys(),...(state.journalDrafts ?? []).map(r=>r.ref),...(state.cancelledJournals ?? []).map(r=>r.ref)]);
  const generated = new Set();
  function add(event,kind,doc) {
    const {date,ref:sourceRef} = doc ?? event;
    let ref = sourceRef;
    if (!event) {
      // A system-generated reference may recur on more than one day.
      while (reserved.has(ref) || generated.has(ref)) ref+=' · '+date;
      generated.add(ref);
    }
    const manual = !!event && ['journal','reverse_journal'].includes(event.type) && !event.transfer && !payments.has(ref);
    let w = event?.postedWithholding;
    let raw = manual ? event.lines ?? [] : [];
    if (manual && event.type==='reverse_journal' && kind==='posted') {
      const original = headers.get(event.journalRef) ?? events.get(event.journalRef);
      w = original?.postedWithholding;
      raw = (original?.lines ?? []).map(l=>({...l,debit:l.credit,credit:l.debit,
        baseDebit:l.baseCredit,baseCredit:l.baseDebit}));
    }
    const priced = doc ? null : journalTotals(state,raw.map(l=>
      l.baseDebit!=null && l.baseCredit!=null ? {...l,debit:l.baseDebit,credit:l.baseCredit,rateRef:''} : l),date);
    if (!doc && !w && event.withholding && priced.valid)
      w = journalWithholding(event,priced.rows,currencyPrecision(state),setup.get(event.withholding.template),state);
    const lines = (doc?.lines ?? withholdingRows(priced.rows,w,event.type==='reverse_journal')).map((l,i)=>{
      const entered = raw[i] ?? {};
      const rate = rates.get(entered.rateRef);
      const source = netSource(entered,w,i,currencyPrecision(state),entered.precision ?? l.precision,
        entered.fxRate ?? rate?.fxRate);
      const scope = w && i===raw.length ? raw[w.line-1] : source;
      const line = doc ? l : {account:source.account || l.account,...lineScope(event,scope),debit:l.debit,credit:l.credit};
      const movement = doc && movements.get(cashMovementKey(line.account,sourceRef,line.lineNo));
      return {...line,number:i+1,source,currency:source.currency || rate?.currency || base,
        fxRate:source.fxRate || rate?.fxRate,bank:movement?.date===date ? movement : undefined};
    });
    const type = typeOf(event,sourceRef,lines);
    const reversedBy = manual && reversals.get(ref);
    const badge = kind!=='posted'?kind:reversedBy?'reversed':type==='reversal'?'reversal':'posted';
    const editable = manual && kind==='posted' && !reversedBy && !remitted.has(ref);
    const bank = lines.map(l=>l.bank).filter(Boolean);
    const cleared = !bank.length ? '' : bank.every(m=>m.clearance) ? 'cleared' :
      bank.some(m=>m.clearance || m.allocatedAmount) ? 'partial':'pending';
    const org = organization.get(ref);
    const description = distinct([...(doc?.descriptions ?? [])]);
    const title = manual && event.note || description || event?.note || types[type];
    const details = manual ? event : {};
    const pair = pairs.get(ref), rule = schedules.get(ref);
    const status = states[badge];
    rows.push({ref,sourceRef,company,event,kind,date,manual,lines,bank,badge,status,cleared,clearance:states[cleared],
      voucherType:type,type:type==='automatic' ? TYPE?.[event?.type] || types[type] : types[type] ?? types.journal,
      title,party:title,description,reversedBy,related:reversedBy || details.journalRef || details.amendedFrom,
      payee:distinct([event?.party,...raw.map(l=>l.party)]),
      referenceNo:details.referenceNo,referenceDate:details.referenceDate,billNo:details.billNo,billDate:details.billDate,
      dueDate:details.dueDate,mode:setup.get(event?.paymentMode)?.name,author:event?.author,modified:details.modified || event?.created,
      organization:org,assignee:staff.get(org?.assignee) || org?.assignee,tags:org?.tags,
      pair,rule,canReverse:editable && event.type==='journal' && type!=='asset_disposal' && !pair && !rule?.enabled,
      canCancel:editable && !rule?.enabled && (!pair || pair.direction==='received' && ctx.isOwner) && date>(state.closedThrough || '') &&
        (!cleared || cleared==='pending'),canCopy:manual && event.type==='journal',
      debit:sum(lines,'debit'),credit:sum(lines,'credit'),valid:priced?.valid ?? true});
  }
  for (const doc of posted.values()) {
    const source = events.get(doc.ref);
    add(source?.date===doc.date ? headers.get(doc.ref) ?? source : null,'posted',doc);
  }
  for (const draft of state.journalDrafts ?? []) add(draft,'draft');
  for (const cancelled of state.cancelledJournals ?? []) add(cancelled,'cancelled');
  const amendments = new Map(rows.filter(r=>r.event?.amendedFrom).map(r=>[r.event.amendedFrom,r.ref]));
  for (const row of rows) if (row.kind==='cancelled') row.successor = amendments.get(row.ref);
  return rows;
}

function applies(r,status) {
  if (!status) return true;
  if (status==='manual') return r.manual && r.kind==='posted';
  if (status==='automatic') return !r.manual && r.kind==='posted';
  if (status==='bank_cash') return r.kind==='posted' && ['bank','cash','contra'].includes(r.voucherType);
  if (['opening','depreciation'].includes(status)) return r.kind==='posted' && r.voucherType===status;
  return [r.kind,r.badge,r.cleared].includes(status);
}

export function journalRegister(ctx) {
  const {state,params,month,tr,journals:s} = ctx;
  const all = journalRows(ctx);
  const status = params.get('status') || '';
  const period = params.get('period') || 'all';
  const cutoff=[ctx.today?.() || '2099-12-31',fiscalMonthEnd(month)].sort()[0];
  const from=period==='year'?fiscalStart(fiscalPeriodAt(state,cutoff)):period==='month'?month+'-01':'';
  const custom = dimensionReport(state,params,tr);
  const account = params.get('account') || '', center = params.get('center') || '';
  const centers = center && centerScope(state,center);
  const scoped = !!(account || center || Object.keys(custom.filters).length || s.currency);
  const factor = moneyScale(state);
  const rows = [];
  for (const r of all) {
    if (!applies(r,status) || from && (r.date<from || r.date>cutoff)) continue;
    if (s.voucherType && r.voucherType!==s.voucherType || s.start && r.date<s.start || s.end && r.date>s.end) continue;
    if (s.onlyStarred && !s.stars.includes(r.ref) || s.assignee && s.assignee!==r.organization?.assignee) continue;
    const included = scoped ? r.lines.filter(l=>custom.matches(l) && (!centers || centers.has(l.center)) &&
      (!account || account===l.account) && (!s.currency || s.currency===l.currency)) : r.lines;
    if (scoped && !included.length) continue;
    if (!matchesSearch(s.tag,r.tags) || !matchesSearch(s.party,r.payee) ||
        !matchesSearch(s.referenceNo,r.referenceNo) || !matchesSearch(s.text,r.sourceRef,r.party,r.description,r.payee,r.tags,
          r.referenceNo,r.billNo,r.related,r.type,included.flatMap(l=>[l.account,state.accounts[l.account]?.[0],
            l.source.reference,l.source.remark,l.book,l.center,l.project]))) continue;
    const debit = sum(included,'debit'),credit = sum(included,'credit');
    const amount = Math.max(debit,credit)/factor;
    if (s.min && amount<Number(s.min) || s.max && amount>Number(s.max)) continue;
    rows.push({...r,included,debit,credit,lineCount:included.length,difference:debit-credit,
      books:distinct(included.map(l=>l.book)),centers:distinct(included.map(l=>l.center)),currency:distinct(included.map(l=>l.currency))});
  }
  const collator = new Intl.Collator(undefined,{numeric:true});
  rows.sort((a,b)=>{
    const diff = typeof a[s.sort]==='number' && typeof b[s.sort]==='number' ? a[s.sort]-b[s.sort] :
      collator.compare(a[s.sort] ?? '',b[s.sort] ?? '');
    return (s.desc?-1:1)*(diff || collator.compare(a.ref,b.ref));
  });
  const entries = rows.filter(r=>r.kind==='posted');
  const totals = {count:entries.length,debit:sum(entries,'debit'),credit:sum(entries,'credit'),
    drafts:rows.filter(r=>r.kind==='draft').length};
  return {rows,all,totals,custom,account,center,period,status,scoped,visible:rows.slice(0,s.limit),
    selected:rows.filter(r=>s.selection.has(r.ref))};
}

export function exportJournals({tr,csv,state},report) {
  const rows = report.selected.length ? report.selected : report.rows;
  const labels = journalColumns(tr);
  const keys = ['ref','date','type','status','company','party','payee','referenceNo','referenceDate','billNo','billDate','dueDate','mode','related','assignee','tags'];
  const scale = moneyScale(state);
  const base = baseCurrency(state);
  const amount = n=>n==null?'':n/scale;
  const original = (line,side)=>line.source?.invoiceAmount ?
    (line[side] ? line.source.invoiceAmount : 0) : line.source?.[side] ?? amount(line[side]);
  return csv('journal-entry',[...keys.map(k=>labels[k]),tr('رقم البند'),tr('الحساب'),tr('اسم الحساب'),
    tr('مدين')+' · '+base,tr('دائن')+' · '+base,tr('العملة'),tr('سعر الصرف'),tr('مدين بعملة الحساب'),tr('دائن بعملة الحساب'),
    tr('مركز التكلفة'),...report.custom.heads,tr('الطرف'),tr('المستند المرتبط'),tr('ملاحظة / سبب الحركة'),tr('سبب الإلغاء')],
    rows.flatMap(r=>(r.included.length?r.included:[{}]).map(l=>[
      ...keys.map(k=>k==='ref'?r.sourceRef:r[k] || ''),l.number ?? '',l.account || '',state.accounts[l.account]?.[0] || '',
      amount(l.debit),amount(l.credit),l.currency || '',l.fxRate || '',original(l,'debit'),original(l,'credit'),
      l.center || '',...report.custom.cells(l),l.source?.party || '',l.source?.reference || '',l.source?.remark || '',r.event?.voidReason || '',
    ])));
}
