import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { bankMovements } from '../../../../public/bank-fx.js';
import { matchesSearch } from '../../../../public/search-text.js';
import { invoiceCutoff, invoiceYearStart, partyDirectory, paymentAmounts, paymentPartyLabels, paymentPartyTypes } from '../parties/statements.js';
import { decimal } from './allocation.js';

export const paymentTypes = tr => ({ar:tr('قبض'),ap:tr('دفع'),transfer:tr('تحويل داخلي')});
export const paymentStates = tr => ({
  draft:tr('مسودة'),posted:tr('معتمدة'),unallocated:tr('غير مخصص'),uncleared:tr('غير مطابق'),
  partial:tr('مطابقة جزئية'),cleared:tr('تمت المطابقة'),cancelled:tr('ملغاة'),
});
export const paymentColumns = tr => ({
  party:tr('الطرف'),status:tr('الحالة'),type:tr('نوع الدفع'),date:tr('تاريخ الترحيل'),amount:tr('المبلغ المدفوع'),
  from:tr('مدفوع من'),to:tr('مدفوع إلى'),ref:tr('المرجع'),partyType:tr('نوع الطرف'),mode:tr('طريقة الدفع'),
  referenceNo:tr('رقم الشيك أو المرجع'),referenceDate:tr('تاريخ المرجع'),invoices:tr('الفواتير'),installments:tr('الأقساط'),
  unallocated:tr('غير مخصص'),discount:tr('خصم السداد المبكر'),tax:tr('الاستقطاع'),net:tr('صافي السداد'),currency:tr('عملة السداد'),
  clearance:tr('المطابقة البنكية'),cleared:tr('تاريخ المطابقة'),note:tr('ملاحظة / سبب الحركة'),
  author:tr('أنشأه'),modified:tr('آخر تعديل'),assignee:tr('المكلّف'),tags:tr('الوسوم'),
});
export const paymentPreferences = ()=>({
  selection:new Set(),stars:[],onlyStarred:false,advanced:false,view:'list',sort:'date',desc:true,
  size:20,limit:20,columns:['party','status','type','date','amount','from','to','ref'],
  text:'',start:'',end:'',mode:'',referenceNo:'',account:'',invoice:'',currency:'',assignee:'',tag:'',min:'',max:'',
});

const index = rows => new Map((rows ?? []).map(row=>[row.ref,row]));
const group = (rows,key)=>{
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row[key])) map.set(row[key],[]);
    map.get(row[key]).push(row);
  }
  return map;
};

function historicalPayment({e,doc,incoming,fx,movement,gross},wallet,precision) {
  const units = e.postedAllocation?.paymentAmount ?? fx?.paymentAmount ??
    (movement && wallet ? Math.abs(movement.units)/10**(3-wallet.precision) : gross);
  return {...e,type:incoming?'receive':'pay',party:doc.party,partyRef:doc.ref,amount:decimal(units,wallet?.precision ?? precision),
    entries:e.invoice?[{invoice:e.invoice,amount:e.amount,...(e.installmentNo && {installmentNo:e.installmentNo})}]:[]};
}

function historicalTransfer(event) {
  const from = event.lines.find(l=>Number(l.credit)>0);
  const to = event.lines.find(l=>Number(l.debit)>0);
  return {...event,type:'transfer',cashAccount:from.account,toAccount:to.account,amount:from.credit,entries:[]};
}

// Compute balances and clearance from replay, never the amounts stored in a draft.
// A payment with several allocations has one list row but retains each ledger reference.
export function paymentRows(ctx) {
  const {state,tr} = ctx;
  const types = paymentTypes(tr), labels = paymentStates(tr);
  const base = baseCurrency(state), precision = currencyPrecision(state);
  const documents = index(state.invoices), wallets = index(state.fx?.accounts);
  const advances = index(state.collections?.advances);
  const modes = index(state.setup?.filter(d=>d.type==='payment_mode'));
  const organization = index(state.paymentOrganization);
  const assignees = new Map((state.salesAssignees ?? []).map(u=>[u.username,u.name]));
  const detached = new Map((state.collections?.unlinks ?? []).map(u=>[u.source,u.advance]));
  const allocations = group(state.collections?.allocations ?? [],'source');
  const cheques = new Map((state.banking?.cheques ?? []).map(c=>[c.paymentRef,c]));
  const movements = group(bankMovements(state),'ref');
  const legs = new Map();
  for (const payment of paymentAmounts(state)) {
    const {e,movement,refund,doc,fx,value} = payment;
    const cheque = cheques.get(e.ref);
    const advance = !refund && advances.get(detached.get(e.ref) || e.ref);
    const bank = movement ? [{...movement,clearance:movement.clearance ?? cheque?.clearance}] : movements.get(e.ref) ?? [];
    const applied = e.postedAllocation?.applied ?? fx?.applied ?? fx?.value ?? payment.gross;
    const unlink = !!e.invoice && !detached.has(e.ref) && applied<=doc.paid && (!doc.foreign || fx?.amount<=doc.foreign.paid);
    legs.set(e.ref,{...payment,advance,cheque,bank,unlink,detached:detached.has(e.ref),value,
      allocations:advance ? (allocations.get(advance.ref) ?? []) : []});
  }
  const rows = [], grouped = new Set();
  const cutoff = invoiceCutoff(ctx);
  const classify=paymentPartyTypes(state,cutoff),partyLabels=paymentPartyLabels(tr);
  const accountName = code => code && [code,state.accounts[code]?.[0]].filter(Boolean).join(' · ');
  function add(event,kind) {
    if (kind==='posted' && event.date>cutoff) return;
    const {ref,date,partyRef,fxAccount,cashAccount,referenceDate,note,author,modified} = event;
    const refs = event.refs ?? [ref];
    const parts = kind==='posted' ? refs.map(id=>legs.get(id)).filter(Boolean) : [];
    const main = parts[0];
    const transfer = event.type==='transfer';
    const side = transfer ? 'transfer' : event.type==='receive' ? 'ar' : 'ap';
    const doc = main?.doc ?? documents.get(partyRef) ?? advances.get(partyRef) ?? documents.get(event.entries?.[0]?.invoice);
    const wallet = wallets.get(fxAccount);
    const currency = wallet?.currency || event.paymentCurrency || base;
    const digits = wallet?.precision ?? event.paymentPrecision ?? precision;
    const amount = minorUnits(event.amount,digits);
    const cash = fxAccount ? [fxAccount,wallet?.fxName,currency].filter(Boolean).join(' · ') : accountName(cashAccount || '111');
    const partySide = doc?.side ?? side;
    const partyKind = transfer?'':classify(doc,partySide);
    const accounts = new Set(parts.map(p=>p.doc.account || p.doc.advanceAccount || (p.doc.side==='ar'?'AD2':'AD1')));
    if (!accounts.size && !transfer) accounts.add(doc?.account || doc?.advanceAccount || (side==='ar'?'AD2':'AD1'));
    const counter = [...accounts].map(accountName).join('، ');
    const bank = kind!=='posted' ? [] : transfer ? movements.get(ref) ?? [] : parts.flatMap(p=>p.bank);
    const matched = bank.length && bank.every(m=>m.clearance);
    const partial = bank.some(m=>m.clearance || m.allocatedAmount);
    const clearanceKey = !bank.length ? '' : matched ? 'cleared' : partial ? 'partial' : 'uncleared';
    const tax = parts.reduce((n,p)=>n+p.tax,0);
    const discount = parts.reduce((n,p)=>n+(p.e.postedAllocation?.baseDiscount ?? p.fx?.baseDiscount ?? 0),0);
    const net = kind!=='posted' ? null : transfer ? amount : parts.reduce((n,p)=>n+p.value,0);
    const unallocated = parts.reduce((n,p)=>n+(p.advance?.balance ?? 0),0);
    const status = unallocated ? 'unallocated' : kind;
    const org = organization.get(ref);
    const entries = event.entries ?? [];
    const invoices = [...new Set([...entries.map(r=>r.invoice),...parts.flatMap(p=>p.allocations.map(a=>a.invoice))].filter(Boolean))];
    const installments=entries.filter(r=>r.installmentNo).map(r=>r.invoice+' · '+r.installmentNo).join('، ');
    rows.push({ref,event,refs,date,kind,parts,transfer,side,bank,entries,organization:org,status,badge:status,statusText:labels[status],
      type:main?.refund ? tr('رد دفعة مقدمة') : types[side],party:transfer?types.transfer:(doc?.party || event.party || '—'),
      partyType:partyLabels[partyKind] || '',partySide,partyKind,
      key:transfer?'':doc?.partyKey || doc?.key || event.partyKey || event.party,
      from:side==='ar'?counter:cash,to:transfer?accountName(event.toAccount):side==='ar'?cash:counter,
      currency,digits,amount,discount,tax,net,unallocated,invoices:invoices.join(' · '),installments,clearanceKey,clearance:labels[clearanceKey],
      cleared:matched ? bank.map(m=>m.clearance.date).sort().at(-1) : '',
      referenceNo:event.referenceNo || main?.cheque?.chequeNo,referenceDate:referenceDate || main?.cheque?.chequeDate,
      mode:modes.get(event.paymentMode)?.name || event.paymentMode,note,author,modified,
      assignee:assignees.get(org?.assignee) ?? org?.assignee,tags:org?.tags,
      canCancel:kind==='posted' && (!state.closedThrough || date>state.closedThrough) && !partial && !parts.some(p=>p.detached),
      canCopy:!main?.refund && event.type!=='refund_advance'});
  }
  for (const e of state.paymentEntries ?? []) {
    for (const ref of e.refs ?? [e.ref]) grouped.add(ref);
    add(e,'posted');
  }
  for (const [ref,p] of legs) if (!grouped.has(ref)) add(historicalPayment(p,wallets.get(p.e.fxAccount),precision),'posted');
  const reversed = new Map(state.events.filter(e=>e.type==='reverse_journal').map(e=>[e.journalRef,e]));
  for (const e of state.events) if (e.type==='journal' && e.transfer && !grouped.has(e.ref)) {
    const undo = reversed.get(e.ref);
    const payment = historicalTransfer(e);
    if (undo) {
      add({...payment,voidReason:undo.note || undo.ref},'cancelled');
      rows.at(-1).canCopy = false;
    } else add(payment,'posted');
  }
  for (const e of state.paymentDrafts ?? []) add(e,'draft');
  for (const e of state.cancelledPayments ?? []) add(e,'cancelled');
  const names = new Map(partyDirectory(rows.filter(r=>r.key)).map(p=>[p.key,p.name]));
  const successors = new Map(rows.filter(r=>r.event.amendedFrom).map(r=>[r.event.amendedFrom,r.ref]));
  for (const row of rows) {
    if (row.key) row.party = names.get(row.key);
    row.successor = successors.get(row.ref);
  }
  return {all:rows,names,cutoff};
}

export function paymentRegister(ctx) {
  const {state,month,params,payments:s} = ctx;
  const data = paymentRows(ctx);
  const side = params.get('side') || '', status = params.get('status') || '', party = params.get('party') || '';
  const period = params.get('period') || 'all';
  const partyType = params.get('partyType') || '';
  const from = period==='year' ? invoiceYearStart(state,data.cutoff) : '';
  const rows = data.all.filter(r=>{
    if (side && r.side!==side || party && r.key!==party || partyType && partyType!==r.partyKind) return false;
    if (status==='uncleared' ? !['partial','uncleared'].includes(r.clearanceKey) :
      status && ![r.kind,r.status,r.clearanceKey].includes(status)) return false;
    if (period==='month' && r.date.slice(0,7)!==month || from && (r.date<from || r.date>data.cutoff)) return false;
    if (s.start && r.date<s.start || s.end && r.date>s.end || s.onlyStarred && !s.stars.includes(r.ref)) return false;
    if (s.currency && r.currency!==s.currency || s.mode && r.event.paymentMode!==s.mode ||
        s.assignee && r.organization?.assignee!==s.assignee) return false;
    if ((s.min || s.max) && r.amount==null || s.min && r.amount/10**r.digits<Number(s.min) ||
        s.max && r.amount/10**r.digits>Number(s.max)) return false;
    return matchesSearch(s.tag,r.tags) && matchesSearch(s.referenceNo,r.referenceNo) &&
      matchesSearch(s.account,r.from,r.to) && matchesSearch(s.invoice,r.invoices) &&
      matchesSearch(s.text,r.ref,r.party,r.refs,r.referenceNo,r.invoices,r.from,r.to,r.note,r.tags,r.mode);
  });
  const collator = new Intl.Collator(undefined,{numeric:true});
  const sort = s.sort;
  rows.sort((a,b)=>{
    const diff = sort==='amount'?a.amount/10**a.digits-b.amount/10**b.digits:
      typeof a[sort]==='number' && typeof b[sort]==='number'?a[sort]-b[sort]:
      collator.compare(a[sort] ?? '',b[sort] ?? '');
    return (s.desc?-1:1)*(diff || collator.compare(a.ref,b.ref));
  });
  const totals = {ar:0,ap:0,transfer:0,unallocated:0};
  for (const row of rows) if (row.kind==='posted') {
    totals[row.side] += row.net;
    totals.unallocated += row.unallocated;
  }
  return {...data,rows,totals,side,status,party,partyType,period,selected:rows.filter(r=>s.selection.has(r.ref)),visible:rows.slice(0,s.limit)};
}

export function exportPayments(ctx,report) {
  const {csv,tr,state} = ctx;
  const rows = report.selected.length ? report.selected : report.rows;
  const labels = paymentColumns(tr);
  const keys = Object.keys(labels);
  const base = baseCurrency(state);
  const monetary = ['net','unallocated','tax','discount'];
  return csv('payments',[...keys.map(k=>labels[k]+(monetary.includes(k)?' · '+base:'')),tr('مراجع القيود'),tr('سبب الإلغاء')],
    rows.map(r=>[...keys.map(k=>k==='status'?r.statusText:k==='amount'?r.amount==null?'':decimal(r.amount,r.digits):
      monetary.includes(k)?r.kind==='posted'?r[k]/moneyScale(state):'':r[k] ?? ''),r.refs.join(' · '),r.event.voidReason || '']));
}
