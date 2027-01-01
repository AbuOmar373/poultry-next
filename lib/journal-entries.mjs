import { createHash } from 'node:crypto';
import { In, LessThanOrEqual } from 'typeorm';
import { chart, compute, date, dayNo, fail, monthEnd, previewDisposal, scale, txt } from './engine.mjs';
import { entryCommands } from './entry-drafts.mjs';
import { checkChequeNumber } from './cheque-number.mjs';
import { translator } from './server-locales.mjs';
import { dimensionPairs } from '../public/accounting-dimensions.js';
import { toHalalas } from '../public/invoice-currency.js';
import { materialAccounts } from '../public/periodic-inventory.js';
import { journalWithholding, withholdingVouchers } from '../public/journal-withholding.js';
import { withholdingAccounts } from '../public/withholding-categories.js';

const invalid = () => fail('راجع نوع القيد وبياناته وبنود الحسابات.');
const duplicate = ref => fail('رقم المستند مستخدم مسبقًا: {ref}',{ref});
const isJournal = event => event.type==='reverse_journal' || event.type==='journal' && !event.transfer;
const voucherTypes = new Set(['journal','bank','cash','contra','card','opening','write_off','periodic','period_closing',
  'deferred_revenue','deferred_expense','exchange_gain_loss','intercompany','excise','asset_disposal']);
const headerFields = {note:500,referenceNo:140,referenceDate:10,party:160,billNo:140,billDate:10,
  dueDate:10,paymentMode:80,journalTemplate:80,center:80,book:80,project:160,amendedFrom:80};
const rowFields = {account:12,debit:50,credit:50,center:80,book:80,project:160,party:160,reference:80,remark:500,rateRef:80,
  invoiceAmount:50};

// Drafts may be incomplete. Copy only editable fields and recalculate all
// exchange amounts, totals and accounting metadata on submission.
function fields(raw,limits) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) invalid();
  const out = {};
  for (const [name,limit] of Object.entries(limits)) {
    const value = raw[name];
    if (value==null || value==='') continue;
    const text = typeof value==='number' ? String(value) : value;
    if (typeof text!=='string' || text.includes('\0') || text.length>limit) invalid();
    if (text.trim()) out[name] = text.trim();
  }
  const pairs = dimensionPairs(raw.dimensions);
  if (!pairs) invalid();
  if (pairs.length) out.dimensions = Object.fromEntries(pairs);
  return out;
}

function editable(raw) {
  const voucherType = raw?.voucherType || 'journal';
  if (raw?.type!=='journal' || raw.transfer || !voucherTypes.has(voucherType)) invalid();
  if (raw.writeOffSide && (voucherType!=='write_off' || !['ar','ap'].includes(raw.writeOffSide))) invalid();
  const lines = raw.lines ?? [];
  if (!Array.isArray(lines) || lines.length>100) invalid();
  const result = {type:'journal',ref:txt(raw.ref,'رقم المستند',80),date:date(raw.date),voucherType,
    ...(raw.writeOffSide && {writeOffSide:raw.writeOffSide}),
    ...fields(raw,headerFields),lines:lines.map(row=>fields(row,rowFields))};
  if (result.ref.includes('\0')) invalid();
  if (voucherType==='period_closing' && (
    raw.postedDimensionOffsets !== undefined || raw.opening || raw.postedPeriodic || raw.postedDisposal || raw.postedWithholding || raw.postedWriteOff ||
    result.paymentMode || result.referenceNo || result.referenceDate || result.party || result.billNo ||
    result.billDate || result.dueDate || result.journalTemplate || raw.withholding ||
    result.lines.some(line=>line.party || line.rateRef || line.reference || line.invoiceAmount)
  )) fail('اختر بنود إيرادات أو مصروفات مع حساب حقوق ملكية بعملة الشركة، دون أطراف أو مراجع أو استقطاع.');
  if (raw.target) {
    if (voucherType!=='intercompany' || !Number.isSafeInteger(raw.grantVersion)) invalid();
    result.target=txt(raw.target,'الرمز',40);
    result.grantVersion=raw.grantVersion;
  }
  if (voucherType==='periodic') {
    if (!['all',...materialAccounts].includes(raw.stockAccount) || result.journalTemplate ||
        result.lines.some(line=>line.rateRef || line.invoiceAmount || line.reference)) invalid();
    result.stockAccount = raw.stockAccount;
    result.differenceAccount = txt(raw.differenceAccount,'حساب فرق المخزون',12);
  } else if (raw.stockAccount || raw.differenceAccount) invalid();
  if (voucherType==='asset_disposal') {
    if (result.journalTemplate || result.lines.some(line=>line.rateRef || line.reference)) invalid();
    result.asset=txt(raw.asset,'الأصل',80);
    result.lossAccount=txt(raw.lossAccount,'الحساب',12);
    result.assetVersion=txt(raw.assetVersion,'رقم المستند',80);
  } else if (raw.asset || raw.lossAccount || raw.assetVersion) invalid();
  if (raw.withholding!=null) {
    const w = raw.withholding;
    if (!withholdingVouchers.has(voucherType) || !['supplier','customer'].includes(w.side) ||
        w.line!=null && (!Number.isInteger(w.line) || w.line<1 || w.line>lines.length) ||
        w.ignoreThreshold!=null && typeof w.ignoreThreshold!=='boolean') invalid();
    const options = fields(w,{template:80,category:50,group:160,rate:8,override:50,reason:500});
    if (options.dimensions || options.template && options.rate || options.group && !options.category ||
        options.category && (options.template || options.rate)) invalid();
    result.withholding = {side:w.side,...options,...(w.line && {line:w.line}),
      ...(w.ignoreThreshold && {ignoreThreshold:true})};
  }
  if (!result.writeOffSide && result.lines.some(l=>l.invoiceAmount)) invalid();
  for (const key of ['referenceDate','billDate','dueDate']) if (result[key]) date(result[key]);
  return result;
}

// Invoice identities, unlike editable remarks, must come from the same farm.
// The engine verifies the exact outstanding amount again on every replay.
function prepareWriteOff(data,event,lines) {
  const side = event.writeOffSide;
  if (!side) return;
  if (lines.length<2 || lines.some(l=>l.rateRef) || lines.at(-1).reference || lines.at(-1).invoiceAmount) invalid();
  const invoices = new Map(data.events.filter(e=>e.type===(side==='ar'?'sale':'purchase')).map(e=>[e.ref,e]));
  const held = new Set(data.purchaseHolds.filter(h=>!h.releaseDate || h.releaseDate>event.date).map(h=>h.invoice));
  // Use the two independently rounded residuals, never today's exchange
  // rate. Partial settlements and tax rounding can leave a one-unit gap.
  const latest = data.events.reduce((day,e)=>day>e.date?day:e.date,data.start);
  const ledger = compute(data,latest.slice(0,7));
  const outstanding = new Map(ledger.invoices.map(bill=>[bill.ref,bill]));
  const financed = new Set(ledger.collections.loans.filter(l=>l.balance).map(l=>l.invoice));
  const later = new Set(data.events.filter(e=>e.invoice && e.type!=='electronic_record' && e.date>event.date).map(e=>e.invoice));
  const book = value=>scale(value || '0',data.basePrecision,'المبلغ',true,Number.MAX_SAFE_INTEGER);
  const ar = side==='ar';
  const offset = lines.at(-1);
  const account = ledger.chartOfAccounts.find(a=>a.code===offset.account);
  if (!account?.manual || account.disabled || account.frozen || account.group!==(ar?'expense':'income'))
    fail('راجع حساب الشطب وبنود الفواتير المختارة.');
  const foreign = [];
  const refs = lines.slice(0,-1).map(line=>{
    const source = invoices.get(line.reference);
    const bill = outstanding.get(line.reference);
    if (!source || source.date>event.date || !bill?.balance || later.has(source.ref) || financed.has(source.ref))
      fail('اختر فاتورة مستحقة دون تمويل قائم أو حركات لاحقة لشطب كامل رصيدها.');
    if (held.has(source.ref)) fail('فاتورة الشراء {ref} معلّقة ولا تقبل السداد.',{ref:source.ref});
    const f = bill.foreign;
    if (line.account!==bill.account || !!f!==!!line.invoiceAmount ||
        book(ar?line.debit:line.credit) || book(ar?line.credit:line.debit)!==bill.balance ||
        f && scale(line.invoiceAmount,f.precision,'المبلغ',false,Number.MAX_SAFE_INTEGER)!==f.balance)
      fail('تغيّر رصيد الفاتورة {ref}. اجلب فواتير الشطب مجددًا.',{ref:source.ref});
    if (f) {
      Object.assign(line,{currency:f.currency,precision:f.precision,fxRate:f.fxRate,
        invoiceRateRef:f.rateRef,invoiceAmount:decimal(f.balance,f.precision)});
      foreign.push({currency:f.currency,precision:f.precision,rateRef:f.rateRef,amount:f.balance});
    } else foreign.push(null);
    line.party = source.party;
    return source.ref;
  });
  const total = refs.reduce((sum,ref)=>sum+outstanding.get(ref).balance,0);
  if (!Number.isSafeInteger(total) || new Set(refs).size!==refs.length ||
      book(ar?offset.credit:offset.debit) || book(ar?offset.debit:offset.credit)!==total)
    fail('راجع حساب الشطب وبنود الفواتير المختارة.');
  return {side,refs,...(foreign.some(Boolean) && {foreign})};
}

function decimal(n,digits) {
  const data = String(n).padStart(digits+1,'0');
  return digits ? data.slice(0,-digits)+'.'+data.slice(-digits) : data;
}

function disposalPlan(data,body) {
  const request={asset:txt(body.asset,'الأصل',80),lossAccount:txt(body.lossAccount,'الحساب',12),date:date(body.date)};
  const loss=chart(data.customAccounts).find(a=>a.code===request.lossAccount);
  if (!loss?.manual || loss.group!=='expense' || loss.disabled || loss.frozen ||
      data.events.some(e=>e.date>request.date && (e.asset===request.asset || e.postedDisposal?.asset===request.asset)))
    fail('اختر أصلًا جاهزًا لم يُستبعد وحساب مصروف لخسارة الاستبعاد.');
  if (request.date<=data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
  const {versionRef,lines}=previewDisposal(data,request);
  return {...request,versionRef,lines:lines.map(([account,dr,cr])=>
    ({account,[dr?'debit':'credit']:decimal(dr || cr,data.basePrecision)}))};
}

function checkDisposal(data,event) {
  const {asset,lossAccount,versionRef,lines}=disposalPlan(data,event);
  const units=v=>scale(v || '0',data.basePrecision,'المبلغ',true,Number.MAX_SAFE_INTEGER);
  if (versionRef!==event.assetVersion || event.lines.length!==lines.length ||
      lines.some((line,i)=>line.account!==event.lines[i].account || units(line.debit)!==units(event.lines[i].debit) ||
        units(line.credit)!==units(event.lines[i].credit)))
    fail('تغيّرت بيانات الأصل أو مبالغ الاستبعاد. أعد احتساب القيد.');
  return {asset,lossAccount,versionRef};
}

// Journal accounts are denominated in company currency. A line may retain
// the source amount and quote; wallet units move only in the FX subledger.
function priceLines(data,event) {
  const {voucherType,lines,referenceNo,referenceDate,billNo,billDate,dueDate} = event;
  const bankMode = event.paymentMode && data.events.some(row=>row.type==='payment_mode' &&
    row.ref===event.paymentMode && row.date<=event.date && row.modeType==='bank');
  if ((voucherType==='bank' || bankMode || referenceNo || referenceDate) && !(referenceNo && referenceDate))
    fail('أدخل رقم المرجع المصرفي وتاريخه.');
  if (!!billNo!==!!billDate || (dueDate && dueDate<(billDate || event.date)))
    fail('أدخل رقم الفاتورة وتاريخها معًا وتحقق من تاريخ الاستحقاق.');
  const accounts = new Map(chart(data.customAccounts).map(a=>[a.code,a]));
  const cash = new Set(lines.filter(l=>accounts.get(l.account)?.cash).map(l=>l.account));
  if (['bank','cash'].includes(voucherType) && !cash.size)
    fail('يتطلب القيد النقدي أو البنكي حسابًا نقديًا واحدًا على الأقل.');
  if (voucherType==='contra' && (cash.size<2 || lines.some(l=>!cash.has(l.account))))
    fail('اختر حسابين نقديين مختلفين للتحويل الداخلي.');

  const refs = new Map(), precisionByCurrency = new Map();
  for (const source of data.events) if (source.date<=event.date) {
    refs.set(source.ref,source);
    if (source.type==='fx_account') precisionByCurrency.set(source.currency,source.precision);
  }
  const policy = data.professional.find(r=>r.kind==='policy');
  const places = data.basePrecision;
  return lines.map(line=>{
    if (line.reference && !refs.has(line.reference))
      fail('مرجع بند القيد غير متاح في تاريخ الترحيل.');
    const quote = line.rateRef && refs.get(line.rateRef);
    if (line.rateRef && (quote?.type!=='fx_rate' || !precisionByCurrency.has(quote.currency)))
      fail('سعر الصرف غير متاح في تاريخ القيد.');
    if (quote && policy?.enforceFreshRates && dayNo(event.date)-dayNo(quote.sourceDate || quote.date)>policy.staleDays)
      fail('سعر الصرف أقدم من المهلة المحددة. اختر سعرًا أحدث.');
    const currency = quote?.currency ?? data.baseCurrency;
    const precision = quote ? precisionByCurrency.get(currency) : places;
    const fxRate = quote?.fxRate ?? '1';
    const amount = value=>scale(value || '0',precision,'المبلغ',true,Number.MAX_SAFE_INTEGER);
    const debit = amount(line.debit), credit = amount(line.credit);
    if (!!debit===!!credit) fail('أدخل مبلغًا مدينًا أو دائنًا واحدًا لكل سطر.');
    const base = quote ? toHalalas(debit || credit,precision,scale(fxRate,6,'سعر الصرف',false),places) : debit || credit;
    if (!base) fail('راجع مبلغ بند القيد وسعر صرفه.');
    return {...line,currency,precision,fxRate,debit:decimal(debit,precision),credit:decimal(credit,precision),
      baseDebit:decimal(debit?base:0,places),baseCredit:decimal(credit?base:0,places)};
  });
}

// Include generic void requests in this guard. Otherwise an invoice or quote
// could disappear while a posted journal still points at its reference.
export function checkJournalLinks(data,targets) {
  const active = new Set(data.events.filter(isJournal).map(e=>e.ref));
  for (const event of data.journalEntries) {
    if (targets.has(event.ref) || !active.has(event.ref)) continue;
    if (event.lines.some(line=>targets.has(line.reference) || targets.has(line.rateRef)))
      fail('المستند مرتبط بالقيد {ref}. ألغِ القيد أولًا.',{ref:event.ref});
  }
  if (data.events.some(e=>e.type==='reverse_journal' && targets.has(e.journalRef)))
    fail('ألغِ القيد العكسي قبل إلغاء القيد الأصلي.');
}

export function journalEntryStore(deps) {
  const {events,masters,datasetKey,saveEvent,cancelEvents,audit} = deps;
  const journalKey = mode=>({...datasetKey(mode),kind:'journalEntry'});
  const active = data=>new Map(data.events.filter(isJournal).map(e=>[e.ref,e]));

  async function checkAmendment(mode,data,event,old) {
    const ref = event.amendedFrom;
    if (!ref) return;
    const prior = await events.findOneBy({...datasetKey(mode),ref,type:'journal',voided:1});
    if (!prior || JSON.parse(prior.payload).transfer ||
        data.journalEntries.some(e=>e.amendedFrom===ref) ||
        data.journalDrafts.some(e=>e.ref!==old?.ref && e.amendedFrom===ref))
      fail('اختر قيدًا ملغى لم يسبق تعديله.');
  }

  async function post(mode,data,event,old,actor,language) {
    const {ref} = event;
    const signature = createHash('sha256').update(JSON.stringify(event)).digest('hex');
    const prior = data.journalEntries.find(e=>e.ref===ref);
    if (prior) {
      if (old || prior.signature!==signature || !active(data).has(ref)) duplicate(ref);
      return {ref,alreadySaved:true};
    }
    if (await events.existsBy({...datasetKey(mode),ref})) duplicate(ref);
    await checkAmendment(mode,data,event,old);
    const lines = priceLines(data,event);
    if (event.referenceNo && data.events.some(e=>e.ref===event.paymentMode && e.isCheque)) {
      const cash=new Set(chart(data.customAccounts).filter(a=>a.cash).map(a=>a.code));
      const accounts=new Set(lines.filter(l=>cash.has(l.account) && Number(l.baseCredit)>0).map(l=>l.account));
      for (const cashAccount of accounts)
        checkChequeNumber(data,{cashAccount,referenceNo:event.referenceNo});
    }
    const writeOff = prepareWriteOff(data,event,lines);
    let withholding;
    if (event.withholding) {
      const category = data.events.find(e=>e.ref===event.withholding.template);
      const units = value=>scale(value,data.basePrecision,'المبلغ',true,Number.MAX_SAFE_INTEGER);
      withholding = journalWithholding(event,lines.map(l=>({debit:units(l.baseDebit),credit:units(l.baseCredit)})),
        data.basePrecision,category,data);
      if (!withholding || withholding.account &&
          !withholdingAccounts(chart(data.customAccounts)).some(a=>a.code===withholding.account))
        fail('اختر طرفًا واحدًا وبندًا مناسبًا وراجع نسبة الاستقطاع وحدّه ومبلغ التعديل.');
    }
    const note = event.note || lines.find(l=>l.remark)?.remark || event.referenceNo || event.billNo ||
      translator(language)('قيد يومية')+' · '+ref;
    const journal = {...event,note,opening:event.voucherType==='opening',
      lines:lines.map(line=>({...line,debit:line.baseDebit,credit:line.baseCredit}))};
    // Reuse all date, account, dimension, budget and replay checks. The event
    // is the sole accounting source; this header adds document fields only.
    const periodic = event.voucherType==='periodic' ? {scope:event.stockAccount,offset:event.differenceAccount} : undefined;
    const disposal = event.voucherType==='asset_disposal' ? checkDisposal(data,event) : undefined;
    const closing = event.voucherType==='period_closing';
    const result = await saveEvent(mode,journal,actor,language,{writeOff,withholding,periodic,disposal,closing});
    const {time,id} = await audit(mode,'master',actor,'journalEntry '+ref);
    const record = {...event,note,lines,signature,...(withholding && {postedWithholding:withholding}),
      baseCurrency:data.baseCurrency,basePrecision:data.basePrecision,
      author:old?.author ?? actor,version:Number(id),modified:time,modifiedBy:actor};
    await masters.insert({...journalKey(mode),code:ref,payload:JSON.stringify(record)});
    if (event.target) await deps.companies.pair(mode,{originalRef:ref,target:event.target,
      grantVersion:event.grantVersion},actor,language);
    return result;
  }

  async function cancel(mode,data,body,actor,language) {
    if (body.refs!==undefined && body.originalRef!==undefined) invalid();
    const refs = body.refs ?? [body.originalRef];
    if (!Array.isArray(refs) || !refs.length || refs.length>100 || new Set(refs).size!==refs.length) invalid();
    const reason = txt(body.reason,'سبب الإلغاء',500);
    const journals = active(data);
    const targets = refs.map(ref=>journals.get(ref));
    if (targets.some(e=>!e)) invalid();
    await cancelEvents(mode,data,targets,reason,actor,language);
    return {count:refs.length,refs};
  }

  async function cancelled(mode,month,data) {
    const records = await events.find({
      where:{...datasetKey(mode),voided:1,type:In(['journal','reverse_journal']),date:LessThanOrEqual(monthEnd(month))},
      select:{payload:true,author:true,created:true,void_reason:true},order:{seq:'DESC'},
    });
    if (!records.length) return [];
    const byRef = new Map(data.journalEntries.map(entry=>[entry.ref,entry]));
    const originals = new Map(data.events.filter(e=>e.type==='journal').map(e=>[e.ref,e]));
    const rows = [];
    for (const record of records) {
      const {cancelledLedger,...raw} = JSON.parse(record.payload);
      if (!isJournal(raw)) continue;
      if (raw.type==='journal') originals.set(raw.ref,raw);
      const {signature,...entry} = byRef.get(raw.ref) ?? raw;
      rows.push({...entry,author:entry.author ?? record.author,created:record.created,cancelledBy:raw.cancelledBy,
        cancelledAt:raw.cancelledAt,voided:true,voidReason:record.void_reason});
    }
    // A reversal stores only a pointer. Recover its lines from the original
    // regardless of whether that entry was subsequently cancelled as well.
    for (const row of rows) if (row.type==='reverse_journal') {
      const original = byRef.get(row.journalRef) ?? originals.get(row.journalRef);
      if (original?.postedWithholding) row.postedWithholding = original.postedWithholding;
      row.lines = original?.lines.map(line=>({...line,debit:line.credit,credit:line.debit,
        baseDebit:line.baseCredit,baseCredit:line.baseDebit}));
    }
    return rows;
  }
  async function checkDraft(mode,data,event,old) {
    await checkAmendment(mode,data,event,old);
    if (event.writeOffSide) prepareWriteOff(data,event,event.lines);
    if (event.voucherType==='asset_disposal') checkDisposal(data,event);
  }
  const save = entryCommands('journal',deps,{editable,invalid,checkAmendment:checkDraft,cancel,post,
    available:data=>active(data).keys(),weight:d=>d.lines.length,limit:1000});
  return {save,cancelled,preview:async (mode,body)=>disposalPlan(await deps.load(mode),body)};
}
