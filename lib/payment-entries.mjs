import { checkChequeNumber } from './cheque-number.mjs';
import { createHash } from 'node:crypto';
import { In, LessThanOrEqual } from 'typeorm';
import { compute, date, fail, monthEnd, normalizeEvent, scale, txt } from './engine.mjs';
import { prepareProfessionalEvent, snapshotProfessional } from './professional-accounting.mjs';
import { validateInvoiceDate } from './sales-bulk.mjs';
import { entryCommands } from './entry-drafts.mjs';
import { payableDrafts } from './payable-drafts.mjs';
import { dimensionPairs } from '../public/accounting-dimensions.js';
import { translator } from './server-locales.mjs';

const invalid = () => fail('راجع نوع السند وبياناته والفواتير المحددة.');
const duplicate = ref => fail('رقم المستند مستخدم مسبقًا: {ref}', {ref});
const invalidAllocation = () => fail('راجع توزيع مبلغ السند على الفواتير وأي استقطاع.');
const ledgerTypes = ['pay','receive','advance','refund_advance','journal'];
const isPayment = e => ledgerTypes.includes(e.type) && (e.type !== 'journal' || e.transfer);

const signature = event => createHash('sha256').update(JSON.stringify(event)).digest('hex');
const minor = (value,precision) => scale(value,precision,'المبلغ',false,Number.MAX_SAFE_INTEGER);
const decimal = (minor,precision) => {
  const digits = String(minor).padStart(precision+1,'0');
  return precision ? digits.slice(0,-precision)+'.'+digits.slice(-precision) : digits;
};
const limits = {
  party:160,partyRef:80,cashAccount:12,toAccount:12,feeAccount:12,amount:50,receivedAmount:50,
  fxAccount:80,paymentRateRef:80,settlementRateRef:80,paymentMode:80,withholdingRate:20,taxTemplate:80,withholdingCategory:50,withholdingGroup:160,
  referenceNo:140,referenceDate:10,note:500,center:80,book:80,amendedFrom:80,
};

// Never persist client-provided balances, statuses, journal lines, identities
// or rate calculations. Incomplete values may be kept only as editable drafts.
function fields(raw, allowed) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) invalid();
  const out = {};
  for (const [key,max] of Object.entries(allowed)) {
    const value = raw[key];
    if (value == null || value === '') continue;
    const text = typeof value === 'number' ? String(value) : value;
    if (typeof text !== 'string' || text.length > max || text.includes('\0')) invalid();
    if (text.trim()) out[key] = text.trim();
  }
  return out;
}

function editable(raw) {
  if (!['pay','receive','transfer'].includes(raw?.type)) invalid();
  const entries = raw.entries ?? [];
  const pairs = dimensionPairs(raw.dimensions);
  if (!Array.isArray(entries) || entries.length > 100 || !pairs) invalid();
  const event = {type:raw.type,ref:txt(raw.ref,'رقم المستند',80),date:date(raw.date),...fields(raw,limits),
    entries:entries.map(row => fields(row,{invoice:80,amount:50,installmentNo:2}))};
  if (event.ref.includes('\0')) invalid();
  if ((event.withholdingGroup && !event.withholdingCategory) || (event.withholdingCategory &&
      (event.type!=='pay' || event.taxTemplate || Number(event.withholdingRate)))) invalid();
  if (event.referenceDate) date(event.referenceDate);
  if (pairs.length) event.dimensions = Object.fromEntries(pairs);
  return event;
}

function transfer(event, gross, precision, language) {
  const {cashAccount,toAccount,receivedAmount,feeAccount} = event;
  if (event.party || event.partyRef || event.entries.length || event.fxAccount || event.settlementRateRef ||
      event.paymentRateRef || Number(event.withholdingRate) || event.taxTemplate) invalid();
  const net = receivedAmount ? minor(receivedAmount,precision) : gross;
  if (net > gross || (net < gross && !feeAccount)) invalidAllocation();
  const lines = [{account:cashAccount,credit:event.amount},{account:toAccount,debit:decimal(net,precision)}];
  if (gross > net) lines.push({account:feeAccount,debit:decimal(gross-net,precision)});
  return {type:'journal',transfer:true,lines,note:event.note || translator(language)('تحويل داخلي')};
}

// A single Payment Entry owns all of its settlement, advance or transfer
// events. Existing banking, cheque, tax and FX code still sees real legs.
function groups(data) {
  const entries = new Map(data.paymentEntries.map(entry => [entry.ref,entry]));
  const children = new Set(data.paymentEntries.flatMap(entry => entry.refs.slice(1)));
  const documents = new Map();
  const rows = new Map(data.events.map(e => [e.ref,e]));
  for (const row of data.events) if (isPayment(row) && !children.has(row.ref)) {
    const refs = entries.get(row.ref)?.refs ?? [row.ref];
    documents.set(row.ref,refs.map(ref => rows.get(ref)));
  }
  return documents;
}

export function paymentEntryStore(deps) {
  const {masters,events,datasetKey,load,latestMonth,partySource,partyKey,audit,insertEvent,checkAll,
    freezeAllocations,cancelEvents,texts} = deps;
  const key = (mode,code,kind) => ({...datasetKey(mode),kind,code});

  async function checkAmendment(mode,data,event,old) {
    const ref = event.amendedFrom;
    if (!ref) return;
    const prior = await events.findOneBy({...datasetKey(mode),ref,voided:1});
    const source = prior && JSON.parse(prior.payload);
    if (!source || !isPayment(source) || source.type === 'refund_advance' ||
        data.paymentEntries.some(p => p.amendedFrom === ref || p.refs.slice(1).includes(ref)) ||
        data.paymentDrafts.some(p => p.ref !== old?.ref && p.amendedFrom === ref))
      fail('اختر سندًا ملغى لم يسبق تعديله.');
  }

  async function cancel(mode,data,body,actor,language) {
    if (body.refs !== undefined && body.originalRef !== undefined) invalid();
    const refs = body.refs ?? [body.originalRef];
    if (!Array.isArray(refs) || !refs.length || refs.length > 100 || new Set(refs).size !== refs.length) invalid();
    const reason = txt(body.reason,'سبب الإلغاء',500);
    const documents = groups(data);
    const targets = refs.flatMap(ref => documents.get(ref) ?? [null]);
    if (targets.length > 500 || targets.some(e => !e)) invalid();
    await cancelEvents(mode,data,targets,reason,actor,language);
    return {count:refs.length,refs};
  }

  async function post(mode,data,event,old,actor,language) {
    const {ref,date:day,entries,type,fxAccount,referenceNo,referenceDate} = event;
    const hash = signature(event);
    const prior = data.paymentEntries.find(p => p.ref === ref);
    if (prior) {
      const live = new Set(data.events.map(e => e.ref));
      if (old || hash !== prior.signature || prior.refs.some(r => !live.has(r))) duplicate(ref);
      return {ref,refs:prior.refs,alreadySaved:true};
    }
    await checkAmendment(mode,data,event,old);
    validateInvoiceDate(data,day);
    const lookup = new Map(data.events.filter(e => e.date <= day).map(e => [e.ref,e]));
    const policy = data.professional.find(r => r.kind === 'policy' && !r.disabled);
    const method = lookup.get(event.paymentMode || policy?.paymentMode);
    if (event.paymentMode && method?.type !== 'payment_mode') fail('التعريف غير متاح بتاريخ المستند.');
    if (method?.type === 'payment_mode') event.paymentMode = method.ref;
    if ((method?.modeType === 'bank' || referenceNo || referenceDate) && !(referenceNo && referenceDate))
      fail('أدخل رقم المرجع المصرفي وتاريخه.');
    if (!event.cashAccount && !fxAccount) event.cashAccount = method?.defaultAccount || data.accountingSettings.cashAccount;
    if (Boolean(event.cashAccount) === Boolean(fxAccount) || Boolean(fxAccount) !== Boolean(event.paymentRateRef))
      fail('اختر حسابًا واحدًا للسداد بالعملة الأساسية أو الأجنبية.');
    if (method?.isCheque===true && type!=='receive') checkChequeNumber(data,event);
    if (method?.modeType==='bank')
      await deps.ensureBankEnabled(mode,event,...(type==='transfer'?[{cashAccount:event.toAccount}]:[]));
    const wallet = fxAccount && lookup.get(fxAccount);
    if (fxAccount && wallet?.type !== 'fx_account') fail('حساب العملة غير متاح في تاريخ الحركة.');
    const precision = wallet?.precision ?? data.basePrecision;
    const gross = minor(event.amount,precision);
    const planned = [];
    const {center,book,dimensions,note,paymentMode,cashAccount,paymentRateRef,settlementRateRef,taxTemplate,withholdingRate,withholdingCategory,withholdingGroup} = event;
    const direction = type === 'pay' ? 'ap' : 'ar';
    function plan(raw) {
      const leg = planned.length ? ref+'-'+(planned.length+1) : ref;
      const draft = {ref:leg,date:day,center,book,dimensions,note,paymentMode,...raw};
      const prepared = prepareProfessionalEvent(draft,data);
      const normalized = normalizeEvent(prepared.event,data.baseCurrency);
      if (draft.referenceDate && ['pay','receive'].includes(normalized.type)) normalized.paymentReferenceDate=date(draft.referenceDate);
      snapshotProfessional(normalized,data,prepared.defaulted);
      planned.push(normalized);
      return normalized;
    }
    if (type === 'transfer') {
      plan(transfer(event,gross,precision,language));
    } else {
      if (event.toAccount || event.feeAccount || event.receivedAmount || (!entries.length && settlementRateRef)) invalid();
      if (event.partyRef) event.party = partySource(data,'advance',{direction},event.partyRef).party;
      const ledger = entries.length && compute(data,latestMonth(data));
      const invoices = new Map((ledger?.invoices ?? []).map(row => [row.ref,row]));
      const selected = new Map();
      let denomination;
      for (const row of entries) {
        const bill = invoices.get(row.invoice);
        if (!bill || bill.side !== direction || bill.date > day) invalid();
        // One automatic allocation or one row per distinct installment.
        // Compare normalized indices ("01" and 1 identify the same term).
        const number=row.installmentNo ? scale(row.installmentNo,0,'رقم القسط',false,12) : 0;
        const allocated=selected.get(row.invoice) ?? {terms:new Set(),remaining:(bill.foreign ?? bill).balance};
        if (allocated.terms.has(number) || allocated.terms.has(0) || (!number && allocated.terms.size))
          fail('اختر قسطًا مختلفًا لكل سطر من الفاتورة نفسها أو استخدم التوزيع التلقائي في سطر واحد.');
        allocated.terms.add(number);
        selected.set(row.invoice,allocated);
        if (!event.party) event.party = bill.party;
        const currency = bill.foreign?.currency ?? data.baseCurrency;
        denomination ??= currency;
        if (currency !== denomination || bill.party !== event.party)
          fail('اختر فواتير لطرف واحد وبعملة واحدة.');
        const amount=minor(row.amount,bill.foreign?.precision ?? data.basePrecision);
        if (amount>allocated.remaining) fail('المبلغ يتجاوز رصيد الفاتورة');
        allocated.remaining-=amount;
        if (number) {
          const term=bill.paymentSchedule?.[number-1];
          if (!term || amount>(term.foreign ?? term).balance)
            fail('راجع القسط المحدد ورصيده والمبلغ بعد خصم السداد المبكر.');
        }
        plan({type,...row,referenceDate,cashAccount,fxAccount,paymentRateRef,settlementRateRef,withholdingRate,taxTemplate,withholdingCategory,withholdingGroup});
      }
      if (!event.party) invalid();
      if ((taxTemplate || Number(withholdingRate)) && (type !== 'pay' || !entries.length)) invalidAllocation();
    }
    const reserve = async legs => {
      const duplicateRow = await events.findOne({
        where:{...datasetKey(mode),ref:In(legs.map(e => e.ref))},select:{ref:true},
      });
      if (duplicateRow) duplicate(duplicateRow.ref);
      for (const leg of legs) await insertEvent(mode,leg,actor);
      return await checkAll(mode,language);
    };
    // FX allocation amounts are in the invoice currency. Read actual gross
    // wallet amounts from the replay, including rounding on partial payments.
    let allocated = 0;
    if (planned.length) {
      const posted = await reserve(planned);
      if (type !== 'transfer') {
        await freezeAllocations(mode,planned,posted);
        const settlements = new Map([...posted.fx.settlements,...posted.installmentPayments].map(row => [row.ref,row]));
        for (const leg of planned) {
          const settlement = settlements.get(leg.ref);
          allocated += settlement?.paymentAmount ?? settlement?.value ?? minor(leg.amount,precision);
          if (allocated > gross) invalidAllocation();
        }
      }
    }
    const excess = type === 'transfer' ? 0 : gross - allocated;
    if (excess) {
      if (Number(withholdingRate) || taxTemplate || withholdingCategory) invalidAllocation();
      const advance = plan({type:'advance',direction,party:event.party,partyRef:event.partyRef,
        cashAccount,fxAccount,paymentRateRef,amount:decimal(excess,precision)});
      await reserve([advance]);
    }
    for (const leg of planned) {
      await texts.saveOriginal(mode,'event',leg.ref,leg,language);
      await audit(mode,'add',actor,leg.ref+' · '+leg.type);
    }
    const refs = planned.map(e => e.ref);
    const {time,id} = await audit(mode,'master',actor,'paymentEntry '+ref);
    const saved = {...event,refs,signature:hash,paymentCurrency:wallet?.currency ?? data.baseCurrency,
      paymentPrecision:precision,allocatedAmount:decimal(allocated,precision),
      unallocatedAmount:decimal(excess,precision),author:old?.author ?? actor,version:Number(id),modified:time,modifiedBy:actor};
    await masters.insert({...key(mode,ref,'paymentEntry'),payload:JSON.stringify(saved)});
    return {ref,refs,alreadySaved:false};
  }

  const command = entryCommands('payment',deps,{editable,invalid,checkAmendment,cancel,post,
    available:data=>groups(data).keys(),weight:d=>d.entries.length+1,limit:500});

  async function save(mode,body,actor,language) {
    if (!['previewPayables','draftPayables'].includes(body?.action)) return command(mode,body,actor,language);
    const data = await load(mode);
    return payableDrafts(data,body,{
      scope:datasetKey(mode),through:latestMonth(data),signature,editable,decimal,
      saveDraft:event=>command(mode,{action:'save',version:0,event},actor,language,data),
    });
  }

  async function cancelled(mode,month) {
    const records = await events.find({
      where:{...datasetKey(mode),voided:1,type:In(ledgerTypes),date:LessThanOrEqual(monthEnd(month))},
      select:{payload:true,author:true,created:true,void_reason:true},order:{seq:'DESC'},
    });
    const payments = records.map(record => {
      const {cancelledLedger,...raw} = JSON.parse(record.payload);
      return {record,raw};
    }).filter(({raw}) => isPayment(raw));
    if (!payments.length) return [];
    const data = await load(mode,true);
    const documents = new Map(data.paymentEntries.map(entry => [entry.ref,entry]));
    const children = new Set(data.paymentEntries.flatMap(entry => entry.refs.slice(1)));
    const byRef = new Map(data.events.map(event => [event.ref,event]));
    const cancelled = [];
    for (const {record,raw} of payments) {
      if (children.has(raw.ref)) continue;
      const saved = documents.get(raw.ref);
      const {signature:ignored,...entry} = saved ?? legacy(raw,byRef,data.basePrecision);
      cancelled.push({...entry,partyKey:entry.party && partyKey(mode,entry.party),author:entry.author ?? record.author,
        created:record.created,cancelledBy:raw.cancelledBy,cancelledAt:raw.cancelledAt,
        voided:true,voidReason:record.void_reason});
    }
    return cancelled;
  }
  return {save,cancelled};
}

// Older payments have one event and no paymentEntry master. Reconstruct their
// editable header without assuming that the original invoice is still active.
function legacy(raw,byRef,basePrecision) {
  const row = {...raw,refs:[raw.ref],entries:[]};
  const wallet = byRef.get(raw.fxAccount);
  if (wallet) Object.assign(row,{paymentCurrency:wallet.currency,paymentPrecision:wallet.precision});
  if (raw.type === 'journal') {
    const source = raw.lines.find(line => Number(line.credit));
    const destination = raw.lines.find(line => Number(line.debit));
    return {...row,type:'transfer',cashAccount:source.account,toAccount:destination.account,amount:source.credit,
      receivedAmount:destination.debit,feeAccount:raw.lines[2]?.account};
  }
  if (raw.type === 'advance') return {...row,type:raw.direction === 'ar' ? 'receive' : 'pay',unallocatedAmount:raw.amount};
  if (raw.type === 'refund_advance') {
    const advance = byRef.get(raw.transactionRef);
    return {...row,party:advance?.party ?? byRef.get(advance?.invoice)?.party};
  }
  const billed = byRef.get(raw.invoice);
  const precision = wallet?.precision ?? basePrecision;
  const amount = raw.postedAllocation?.paymentAmount ?? raw.postedAllocation?.value;
  return {...row,party:billed?.party,partyRef:raw.invoice,entries:[{invoice:raw.invoice,amount:raw.amount,...(raw.installmentNo && {installmentNo:raw.installmentNo})}],
    amount:amount == null ? raw.amount : decimal(amount,precision)};
}
