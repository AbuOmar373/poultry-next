import { currencyPrecision } from '../public/base-currency.js';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { Between, In, IsNull } from 'typeorm';
import { compute, date, dayNo, fail, monthEnd, normalizeEvent, today, txt } from './engine.mjs';
import { bankConnections, fetchBankFeed } from './bank-feed.mjs';
import { bankScheduleStore } from './bank-schedule.mjs';
import { bankReviewStore } from './bank-review.mjs';
import { bankTransactionStore } from './bank-transaction.mjs';
import { bankOffsetStore } from './bank-offset.mjs';
import { postBankEntry } from './bank-entry.mjs';
import { bankRuleStore } from './bank-rules.mjs';
import { rulePreferences } from '../public/bank-rules.js';
import { automaticBankAllocations, automaticMatches, bankCandidateIndex, cashIndex, walletIndex } from '../public/bank-fx.js';
export { runBankSchedules } from './bank-schedule.mjs';

const unavailable = () => fail('تعذر تحديد الربط المصرفي لهذا الحساب.');
const unmatched = () => fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
const changed = () => fail('تغيّرت حركة بنكية محفوظة. راجع كشف البنك قبل المتابعة.');
const excess = () => fail('مبلغ التوزيع يتجاوز المتبقي من حركة البنك أو السند.');
// A request scoped to one row must never be interpreted as authorizing
// automatic allocation across an entire account and date range.
const hasMatchDetails = body => ['id','transactionRef','lineNo','ref','allocatedAmount','allocations']
  .some(key=>body[key]!==undefined);
// Provider IDs are hashes. A distinct namespace prevents an uploaded
// statement from impersonating a transaction received from an AIS provider.
const localId = 'statement';
const target = c => c.fxAccount ? {fxAccount:c.fxAccount} : {cashAccount:c.cashAccount};
const directoryKey = c => c.fxAccount ? 'fx:' + c.fxAccount : 'cash:' + c.cashAccount;
const accountFields = c => ({
  cash_account:c.cashAccount ?? '', fx_account:c.fxAccount ?? null,
  currency:c.currency ?? c.baseCurrency ?? 'SAR', currency_precision:c.precision ?? currencyPrecision(c.baseCurrency),
});
const sameAccount = (r,c) => Object.entries(accountFields(c)).every(([k,v]) => r[k] === v);
const validWallet = (a,c) => a && a.ref === c.fxAccount && a.currency === c.currency && a.precision === c.precision;
function publicRow(r) {
  return {id:r.row_id,date:r.date,amount:Number(r.amount),description:r.description,
    ...(r.connection_id===localId && {manual:true}),
    ...(r.fx_account ? {fxAccount:r.fx_account,currency:r.currency,precision:r.currency_precision}
      : {cashAccount:r.cash_account}),
    ...(r.clearance_ref ? {clearanceRef:r.clearance_ref} : {})};
}
function period(mode,from,to) {
  date(from);
  date(to);
  if (to < from || dayNo(to)-dayNo(from)>30 || (mode==='live' && to>today()))
    fail('اختر فترة مصرفية لا تتجاوز 31 يومًا.');
}

export function bankFeedStore({ db, tenant, load, latestMonth, loadMasters, audit, saveClearances, insertEvent, checkAll,
  journals, payments, saveEvent }) {
  const feed = db.manager.getRepository('bank_feed');
  const masters = db.manager.getRepository('masters');
  const events = db.manager.getRepository('events');
  const datasets = db.manager.getRepository('datasets');
  const scope = mode => ({tenant_id:tenant, mode});
  const annotations=bankTransactionStore({masters,scope,audit,load,latestMonth,changed});
  const offsets=bankOffsetStore({feed,masters,datasets,scope,audit,localAccount,connection,
    ensureEnabled,allocatedRows,sameAccount,changed});

  // A split link is a clearance event. The bank row remains immutable and a
  // void releases only its own share. Older one-to-one links keep their
  // clearance_ref. Each allocation is dated on the original bank row.
  async function allocatedRows(mode, stored) {
    if (!stored.length) return [];
    const rows = stored.map(publicRow);
    const byId = new Map(stored.map((r,i)=>[r.connection_id + ':' + r.row_id,rows[i]]));
    const dates = [...new Set(stored.map(r=>r.date))].sort();
    const records = await events.find({select:{payload:true},where:{
      ...scope(mode),voided:0,date:Between(dates[0],dates.at(-1)),type:In(['clearance','fx_clearance','cheque_clearance']),
    },order:{seq:'ASC'}});
    for (const {payload} of records) {
      const {postedBankRow:link,ref,date,lineNo,allocatedAmount} = JSON.parse(payload);
      if (!link) continue;
      const row = byId.get(link.connectionId + ':' + link.id);
      if (!row) continue;
      if (row.clearanceRef || date!==row.date || !Number.isSafeInteger(allocatedAmount) ||
          allocatedAmount<=0 || allocatedAmount>(row.remainingAmount ?? Math.abs(row.amount))) changed();
      (row.allocations ??= []).push({ref,date,transactionRef:link.transactionRef,
        ...(lineNo && {lineNo}),allocatedAmount});
      row.allocatedAmount = (row.allocatedAmount ?? 0) + allocatedAmount;
      row.remainingAmount = Math.abs(row.amount) - row.allocatedAmount;
      if (!row.remainingAmount) row.clearanceRef = ref;
    }
    await offsets.apply(mode,byId);
    return rows;
  }
  async function localAccount(mode, {cashAccount,fxAccount}) {
    if ((cashAccount!==undefined)===(fxAccount!==undefined)) unavailable();
    const {baseCurrency,customAccounts,professional} = await loadMasters(mode);
    const c = {id:localId,baseCurrency,manual:true};
    if (fxAccount!==undefined) {
      if (typeof fxAccount!=='string' || !fxAccount || fxAccount.includes('\0')) unavailable();
      const saved = await events.findOneBy({...scope(mode),type:'fx_account',ref:fxAccount,voided:0});
      if (!saved) unavailable();
      const {currency,precision,date} = JSON.parse(saved.payload);
      Object.assign(c,{fxAccount,currency,precision,start:date});
    } else {
      if (cashAccount!=='111' && !customAccounts.some(a=>a.code===cashAccount && a.cash && !a.isGroup)) unavailable();
      Object.assign(c,{cashAccount,currency:baseCurrency,precision:currencyPrecision(baseCurrency)});
    }
    return {c,professional};
  }

  async function localStatement(mode,body,actor) {
    const {rows,removeId,reason,currency,precision} = body;
    const {c,professional} = await localAccount(mode,body);
    if (currency!==c.currency || precision!==c.precision || (rows!==undefined)===(removeId!==undefined)) unavailable();
    const ds = await datasets.findOneByOrFail(scope(mode));
    const cutoff = today();
    const checkDate = day => {
      if (day < ds.start || (c.start && day < c.start) || day <= ds.closed_through || (mode==='live' && day>cutoff)) unmatched();
      if (fiscalYearAt({professional},day.slice(0,7))?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
    };
    const fields = {...scope(mode),connection_id:localId,...accountFields(c)};
    const account = {...fields,fx_account:fields.fx_account ?? IsNull()};
    if (removeId!==undefined) {
      if (typeof removeId!=='string' || !/^[a-f0-9]{64}$/.test(removeId)) unmatched();
      const comment = txt(reason,'سبب الإلغاء',500);
      const where = {...account,row_id:removeId};
      const stored = await feed.findOneBy(where);
      if (!stored) unmatched();
      checkDate(stored.date);
      const [row] = await allocatedRows(mode,[stored]);
      if (row.clearanceRef || row.allocatedAmount) fail('ألغِ مطابقات الحركة البنكية قبل حذفها من الكشف.');
      const result = await feed.delete(where);
      if (result.affected!==1) unmatched();
      await annotations.remove(mode,stored);
      const digits = stored.amount.replace(/^-/, '').padStart(precision+1,'0');
      const amount = precision ? (stored.amount.startsWith('-') ? '-' : '') +
        digits.slice(0,-precision)+'.'+digits.slice(-precision) : stored.amount;
      await audit(mode,'void',actor,stored.description+' · '+stored.date+' · '+amount+' '+currency+' — '+comment);
      return {count:1};
    }
    await ensureEnabled(mode,c);
    if (!Array.isArray(rows) || !rows.length || rows.length>100)
      fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
    const ids = new Set();
    const memos = new Map();
    const batch = rows.map(r=>{
      const description = txt(r?.reference,'المرجع',80);
      if (/^[=+@-]|[\p{Cc}\p{Cf}\uFFFD]/u.test(description) || ids.has(description))
        fail('راجع مرجع كشف البنك وتأكد من عدم تكراره.');
      ids.add(description);
      if (r.memo!==undefined) {
        if (typeof r.memo!=='string' || r.memo.length>250 || /[\p{Cc}\p{Cf}\uFFFD]/u.test(r.memo))
          fail('راجع بيان الحركة البنكية.');
        if (r.memo.trim()) memos.set(description,r.memo.trim());
      }
      const day = date(r.date);
      checkDate(day);
      if (!Number.isSafeInteger(r.amount) || !r.amount) fail('راجع مبلغ الحركة البنكية بأجزاء عملة الحساب.');
      return {...fields,description,date:day,amount:String(r.amount),row_id:randomBytes(32).toString('hex'),clearance_ref:null};
    });
    // The farm lock serializes imports. Re-reading an identical statement is
    // safe, while a changed amount or date requires a deliberate correction.
    const found = await feed.findBy({...account,description:In([...ids])});
    const previous = new Map(found.map(r=>[r.description,r]));
    const additions = batch.filter(r=>{
      const old = previous.get(r.description);
      if (old && (old.date!==r.date || old.amount!==r.amount)) changed();
      return !old;
    });
    for (let i=0;i<additions.length;i+=70) await feed.insert(additions.slice(i,i+70));
    await review.record(mode,additions,actor,batch.length-additions.length,memos);
    if (additions.length) await audit(mode,'bankStatement',actor,(c.fxAccount ?? c.cashAccount)+' · '+currency+' · '+additions.length);
    return {count:additions.length};
  }

  async function connection(mode, {cashAccount,fxAccount,manual}) {
    if (manual!==undefined) unavailable();
    if ((cashAccount !== undefined) === (fxAccount !== undefined)) unavailable();
    const {baseCurrency,customAccounts} = await loadMasters(mode);
    const c = bankConnections(tenant,mode,baseCurrency).find(r => r.cashAccount===cashAccount && r.fxAccount===fxAccount);
    if (!c) unavailable();
    if (fxAccount) {
      const wallet = await events.findOneBy({...scope(mode),ref:fxAccount,type:'fx_account',voided:0});
      if (!wallet || !validWallet(JSON.parse(wallet.payload),c)) unavailable();
      return {...c,start:wallet.date};
    } else if (cashAccount !== '111') {
      if (!customAccounts.some(a=>a.code===cashAccount && a.cash && !a.isGroup)) unavailable();
    }
    return c;
  }
  // Old profiles and server-only bindings predate the account directory.
  // Keep a disconnected binding available for working with existing rows,
  // but never grant it permission to make a provider request.
  async function companyAccounts(mode) {
    const profiles = await masters.find({where:{...scope(mode),kind:'bankAccount'},select:{payload:true}});
    const byTarget = new Map();
    for (const row of profiles) {
      const account = JSON.parse(row.payload);
      if (account.isCompanyAccount) byTarget.set(directoryKey(account),account);
    }
    return byTarget;
  }
  async function ensureEnabled(mode,...accounts) {
    const directory=await companyAccounts(mode);
    if (accounts.some(c=>directory.get(directoryKey(c))?.disabled)) fail('الحساب المصرفي معطّل.');
  }
  async function providerConnection(mode,body) {
    const c = await connection(mode,body);
    const profile = (await companyAccounts(mode)).get(directoryKey(c));
    if (profile?.disabled || profile?.unlinked) unavailable();
    return profile ? {...c,lastIntegrationDate:profile.lastIntegrationDate,
      accountRevision:JSON.stringify([profile.ref,profile.version])} : c;
  }
  async function advanceIntegration(mode,c,rows) {
    if (!c.accountRevision || !rows.length) return;
    const latest = rows.reduce((day,r)=>day>r.date ? day : r.date,'');
    if (latest <= (c.lastIntegrationDate || '')) return;
    const [code,version] = JSON.parse(c.accountRevision);
    const key = {...scope(mode),kind:'bankAccount',code};
    const stored = await masters.findOneByOrFail(key);
    const account = JSON.parse(stored.payload);
    if (account.version!==version || account.disabled || account.unlinked) unavailable();
    const update = {...account,lastIntegrationDate:latest,version:version+1};
    await masters.update(key,{payload:JSON.stringify(update)});
  }
  async function updateTransaction(mode,body,actor) {
    if (typeof body?.id!=='string' || !/^[a-f0-9]{64}$/.test(body.id) ||
        body.manual!==undefined && body.manual!==true) unmatched();
    const c=body.manual?(await localAccount(mode,body)).c:await connection(mode,body);
    await ensureEnabled(mode,c);
    const stored=await feed.findOneBy({...scope(mode),connection_id:c.id,row_id:body.id});
    if (!stored || !sameAccount(stored,c)) unmatched();
    const [row]=await allocatedRows(mode,[stored]);
    return annotations.save(mode,body,stored,row,actor);
  }
  async function status(mode,month,wallets=[],baseCurrency,bankFrom) {
    const start=bankFrom && date(bankFrom)<month+'-01' ? bankFrom : month+'-01';
    const connections = bankConnections(tenant,mode,baseCurrency).filter(c=>!c.fxAccount || wallets.some(a=>validWallet(a,c)));
    if (connections.length) {
      const directory = await companyAccounts(mode);
      for (const c of connections) {
        const account = directory.get(directoryKey(c));
        if (account?.disabled) c.disabled = true;
        if (account?.unlinked) c.unlinked = true;
        if (account?.lastIntegrationDate) c.lastIntegrationDate = account.lastIntegrationDate;
      }
    }
    const rows = await feed.find({
      where:{...scope(mode),connection_id:In([localId,...connections.map(c=>c.id)]),date:Between(start,monthEnd(month))},
      order:{date:'DESC',row_id:'ASC'},
    });
    const visible = rows.filter(r=>r.connection_id===localId || connections.some(c=>c.id===r.connection_id && sameAccount(r,c)));
    const transactions=await allocatedRows(mode,visible);
    await annotations.read(mode,visible,transactions);
    return {connections,schedules:await scheduled.schedules(mode),rows:transactions,
      ...(bankFrom && {from:start}),...await review.read(mode,month,transactions),...await rules.status(mode,transactions)};
  }
  async function sync(mode, body, language) {
    if (hasMatchDetails(body)) unmatched();
    const {from,to,autoMatch,autoPartial=false} = body;
    const c = await providerConnection(mode,body);
    period(mode,from,to);
    if (typeof autoPartial!=='boolean' || (autoPartial && autoMatch===false) ||
        (autoMatch !== undefined && (typeof autoMatch !== 'boolean' || !c.fxAccount))) unavailable();
    // Both network IO and token refresh happen outside the database lock.
    return async resume => {
      const result = await fetchBankFeed({tenant,mode,...target(c),from,to},{baseCurrency:c.baseCurrency});
      if (result.connection.id !== c.id || !sameAccount(accountFields(result.connection),c)) unavailable();
      return resume((store,u) => store.bank.importRows(mode,result,u.username,language,
        {from,to,autoMatch:!!c.fxAccount && autoMatch!==false,autoPartial,accountRevision:c.accountRevision}));
    };
  }
  async function importRows(mode,result,actor,language,{from,to,autoMatch,autoPartial=false,accountRevision}) {
    const c = await providerConnection(mode,result.connection);
    if (c.accountRevision!==accountRevision || result.connection.id!==c.id || result.connection.baseCurrency!==c.baseCurrency ||
        !sameAccount(accountFields(result.connection),c)) unavailable();
    period(mode,from,to);
    const key = {...scope(mode),connection_id:c.id};
    // Never reinterpret stored amounts after a connection is reconfigured.
    const existing = await feed.findOneBy(key);
    if (existing && !sameAccount(existing,c)) changed();
    const previous = new Map();
    const ids = result.rows.map(r=>r.id);
    for (let i=0;i<ids.length;i+=400) {
      const found = await feed.findBy({...key,row_id:In(ids.slice(i,i+400))});
      for (const r of found) previous.set(r.row_id,r);
    }
    const additions = [];
    for (const row of result.rows) {
      if (!Number.isSafeInteger(row.amount) || !row.amount || !/^[a-f0-9]{64}$/.test(row.id) ||
          row.date < from || row.date > to || (c.fxAccount && !sameAccount(accountFields(row),c))) unavailable();
      const old = previous.get(row.id);
      if (old) {
        if (old.date !== row.date || Number(old.amount) !== row.amount || !sameAccount(old,c)) changed();
        continue;
      }
      additions.push({...key,row_id:row.id,...accountFields(c),date:date(row.date),amount:String(row.amount),
        description:row.description,clearance_ref:null});
    }
    for (let i=0;i<additions.length;i+=70) await feed.insert(additions.slice(i,i+70));
    await review.record(mode,additions,actor,result.rows.length-additions.length);
    await advanceIntegration(mode,c,additions);
    await audit(mode,'bankSync',actor,(c.fxAccount ?? c.cashAccount)+' · '+additions.length);
    const outcome = autoMatch || autoPartial ? await reconcile(mode,c,from,to,actor,language,autoPartial) : {};
    return {count:additions.length,...outcome};
  }

  async function link(mode,c,id,ref) {
    const where = {...scope(mode),connection_id:c.id,row_id:id,clearance_ref:IsNull()};
    const result = await feed.update(where,{clearance_ref:ref});
    if (result.affected!==1) unmatched();
  }
  async function postMatches(mode,c,pairs,actor,language) {
    if (!pairs.length) return;
    if (!c.fxAccount) {
      // The statement validator replays the signed amount, date and exact
      // journal line under the same transaction as the bank row links.
      for (let i=0; i<pairs.length; i+=100) {
        const batch = pairs.slice(i,i+100);
        const entries = batch.map(({row,movement,ref})=>({
          ref, transactionRef:movement.ref, date:row.date, amount:row.amount,
          ...(movement.lineNo !== undefined && {lineNo:movement.lineNo}),
        }));
        await saveClearances(mode,{cashAccount:c.cashAccount,entries},actor,language);
        for (const {row,ref} of batch) await link(mode,c,row.id,ref);
      }
      return;
    }
    const cutoff = today();
    const ds = await datasets.findOneByOrFail(scope(mode));
    for (const {row,movement,ref} of pairs) {
      if (row.date < ds.start || row.date <= ds.closed_through || (mode==='live' && row.date>cutoff)) unmatched();
      const e = normalizeEvent({ref,date:row.date,...(movement.chequeRef
        ? {type:'cheque_clearance',transactionRef:movement.chequeRef}
        : {type:'fx_clearance',fxAccount:c.fxAccount,transactionRef:movement.ref})});
      if (e.ref.includes('\0') || ['__proto__','constructor','prototype'].includes(e.ref))
        fail('راجع {label}',{label:'رقم المستند'});
      if (await events.existsBy({...scope(mode),ref:e.ref})) fail('رقم المستند مستخدم مسبقًا: {ref}',{ref:e.ref});
      await insertEvent(mode,e,actor);
      if (row.id) await link(mode,c,row.id,e.ref);
      await audit(mode,'add',actor,e.ref+' · '+e.type+' · '+movement.ref);
    }
    const result = await checkAll(mode,language);
    const movements = new Map(result.fx.movements.map(m=>[m.ref,m]));
    for (const {row,movement,ref} of pairs) {
      const leg = movements.get(movement.ref);
      if (leg?.clearance?.ref!==ref || leg.fxAccount!==c.fxAccount ||
          leg.units / 10 ** (3-c.precision)!==row.amount) unmatched();
    }
  }
  async function ledger(mode,language) {
    const {closed_through,start} = await datasets.findOneByOrFail(scope(mode));
    return {...await checkAll(mode,language),closedThrough:closed_through,start};
  }
  async function reconcile(mode,c,from,to,actor,language,autoPartial,filters) {
    // Local statements share one connection id, including when a wallet's
    // reference happens to be identical to a base-currency account code.
    const local = c.manual ? {cash_account:c.cashAccount ?? '',fx_account:c.fxAccount ?? IsNull()} : {};
    const stored = await feed.find({where:{...scope(mode),connection_id:c.id,
      ...local,date:Between(from,to),clearance_ref:IsNull()},order:{date:'ASC',row_id:'ASC'}});
    if (stored.some(r=>!sameAccount(r,c))) changed();
    const allocated=await allocatedRows(mode,stored);
    await annotations.read(mode,stored,allocated);
    const rows=allocated.filter(r=>!r.clearanceRef);
    // Use original names and bank references from the authorized vouchers,
    // independent of the language used for this request or scheduled run.
    const data=await load(mode);
    const state={...compute(data,latestMonth(data)),events:data.events,closedThrough:data.closedThrough,
      paymentEntries:data.paymentEntries,journalEntries:data.journalEntries};
    const prefix = c.fxAccount ? 'FX-MATCH-' : 'BANK-MATCH-';
    if (!autoPartial && !c.manual) {
      const pairs = automaticMatches(state,rows,filters).map(pair=>({...pair,ref:prefix+randomUUID()}));
      await postMatches(mode,c,pairs,actor,language);
      return {matched:pairs.length,remaining:rows.length-pairs.length};
    }
    // Plan across the entire period before splitting the writes. A competing
    // claim in a later batch must still block an ambiguous earlier selection.
    const plan = autoPartial ? automaticBankAllocations(state,rows,filters) :
      automaticMatches(state,rows,filters).map(pair=>({...pair,allocatedAmount:Math.abs(pair.row.amount)}));
    const byId = new Map(rows.map(row=>[row.id,row]));
    const touched = new Set();
    for (let i=0;i<plan.length;i+=100) {
      const requests = plan.slice(i,i+100).map(({row,movement,allocatedAmount})=>{
        const current = byId.get(row.id);
        touched.add(current);
        return {row:current,entry:{transactionRef:movement.ref,lineNo:movement.lineNo,
          allocatedAmount,ref:prefix+randomUUID()}};
      });
      // allocate debits each row's remaining amount. Re-read the voucher
      // side after each batch under the same tenant write transaction.
      await allocate(mode,c,i ? await ledger(mode,language) : state,requests,actor,language);
    }
    const matched = [...touched].filter(row=>row.remainingAmount===0).length;
    return {matched,...(autoPartial && {partial:touched.size-matched}),remaining:rows.length-matched};
  }
  async function auto(mode,body,actor,language) {
    const {manual,autoPartial=false} = body;
    if (hasMatchDetails(body) || body.autoMatch!==undefined || typeof autoPartial!=='boolean' ||
        (manual!==undefined && manual!==true)) unmatched();
    // Older feed clients send the same month-sized window as provider sync.
    // Only a reconciliation request may span multiple statement periods.
    if (body.reconciliation!==undefined && body.reconciliation!==true) unmatched();
    if (!body.reconciliation && body.referenceFrom===undefined) period(mode,body.from,body.to);
    const from=date(body.from),to=date(body.to);
    if (to<from || dayNo(to)-dayNo(from)>365 || mode==='live' && to>today())
      fail('اختر فترة تسوية لا تتجاوز 366 يومًا.');
    let filters;
    if (body.referenceFrom!==undefined || body.referenceTo!==undefined) {
      filters={referenceFrom:date(body.referenceFrom),referenceTo:date(body.referenceTo)};
      if (filters.referenceFrom>filters.referenceTo) fail('يجب ألا يسبق تاريخ النهاية تاريخ البداية.');
    }
    const c = manual ? (await localAccount(mode,body)).c : await connection(mode,body);
    return reconcile(mode,c,from,to,actor,language,autoPartial,filters);
  }
  async function statement(mode,{fxAccount,cashAccount,currency,precision,entries,lineNo},actor,language) {
    if ((cashAccount!==undefined)===(fxAccount!==undefined) || lineNo!==undefined) unavailable();
    if (!Array.isArray(entries) || !entries.length || entries.length>100)
      fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
    const state = await ledger(mode,language);
    if (entries.some(entry=>entry?.allocatedAmount!==undefined)) {
      const source = fxAccount ? {fxAccount,currency,precision} : {cashAccount};
      if (fxAccount!==undefined && (!fxAccount ||
        !state.fx.accounts.some(a=>validWallet(a,source)))) unavailable();
      if (cashAccount!==undefined && (!cashAccount || (currency!==undefined && currency!==state.baseCurrency) ||
        (precision!==undefined && precision!==state.basePrecision))) unavailable();
      // CSV may combine exact and explicitly split lines, but can never
      // supply a provider link, even with a valid imported row ID.
      const requests = entries.map(entry=>{
        if (!Number.isSafeInteger(entry?.amount) || !entry.amount || entry.id!==undefined ||
            (entry.allocatedAmount!==undefined && Math.abs(entry.amount)!==entry.allocatedAmount)) unmatched();
        return {entry,row:{...source,date:date(entry.date),amount:entry.amount}};
      });
      return allocate(mode,source,state,requests,actor,language);
    }
    if (!fxAccount) unavailable();
    const c = {fxAccount,currency,precision};
    if (!state.fx.accounts.some(a=>validWallet(a,c))) unavailable();
    const find = walletIndex(state);
    const seen = new Set();
    const pairs = entries.map(entry=>{
      if (!Number.isSafeInteger(entry?.amount) || !entry.amount || entry.lineNo!==undefined ||
          seen.has(entry.transactionRef)) unmatched();
      seen.add(entry.transactionRef);
      // CSV rows are reviewed in the browser. Rebuild their candidates
      // under the write lock without accepting provider row IDs from a file.
      const row = {...c,date:date(entry.date),amount:entry.amount};
      const movement = find(row).find(m=>m.ref===entry.transactionRef);
      if (!movement) unmatched();
      return {row,movement,ref:txt(entry.ref,'المرجع',80)};
    });
    await postMatches(mode,c,pairs,actor,language);
    return {count:pairs.length};
  }
  async function allocate(mode,c,state,requests,actor,language) {
    const candidates = bankCandidateIndex(state);
    const ds = await datasets.findOneByOrFail(scope(mode));
    const cutoff = today(), used = new Set(), refs = new Set(), batch = [];
    // Both sides of the allocation are bounded independently under the farm
    // writer lock. In a batch the same candidate can occur on several dates.
    const spent = new Map();
    for (const {row,entry} of requests) {
      if (row.date < ds.start || row.date <= ds.closed_through || (mode==='live' && row.date>cutoff)) unmatched();
      const {transactionRef,lineNo,allocatedAmount} = entry;
      const split = allocatedAmount !== undefined;
      if (split && (!Number.isSafeInteger(allocatedAmount) || allocatedAmount<=0)) unmatched();
      const movement = candidates(row).find(m=>m.ref===transactionRef && m.lineNo===lineNo);
      if (!movement) unmatched();
      const key = JSON.stringify([transactionRef,lineNo]);
      const amount = split ? allocatedAmount : Math.abs(row.amount);
      if (!split && (movement.allocatedAmount || movement.amount!==row.amount)) unmatched();
      const total = (spent.get(key) ?? 0) + amount;
      if (total>movement.remainingAmount) excess();
      spent.set(key,total);
      if (row.id) {
        const pair = row.id + ':' + key;
        if (used.has(pair)) fail('لا يمكن مطابقة الحركة نفسها مرتين.');
        used.add(pair);
        const balance = row.remainingAmount ?? Math.abs(row.amount);
        if (!split || amount>balance) excess();
        row.remainingAmount = balance-amount;
      }
      const ref = txt(entry.ref,'المرجع',80);
      if (ref.includes('\0') || ['__proto__','constructor','prototype'].includes(ref))
        fail('راجع {label}',{label:'رقم المستند'});
      if (refs.has(ref)) fail('رقم مستند مكرر: {ref}',{ref});
      refs.add(ref);
      const e = normalizeEvent({ref,date:row.date,allocatedAmount,
        ...(movement.chequeRef ? {type:'cheque_clearance',transactionRef:movement.chequeRef}
          : c.fxAccount ? {type:'fx_clearance',fxAccount:c.fxAccount,transactionRef}
          : {type:'clearance',cashAccount:c.cashAccount,transactionRef,lineNo})});
      if (split) e.postedBankAmount = movement.amount;
      if (row.id) e.postedBankRow = {connectionId:c.id,id:row.id,transactionRef};
      batch.push(e);
    }
    const duplicate = await events.findOne({select:{ref:true},where:{...scope(mode),ref:In([...refs])}});
    if (duplicate) fail('رقم المستند مستخدم مسبقًا: {ref}',{ref:duplicate.ref});
    for (const e of batch) {
      await insertEvent(mode,e,actor);
      await audit(mode,'add',actor,e.ref+' · '+e.type+' · '+e.transactionRef);
    }
    await checkAll(mode,language);
    return {count:batch.length};
  }

  // Recheck uniqueness even if a second matching row arrived while the
  // confirmation was open, including statements outside the visible month.
  async function transferPeer(mode,body,row) {
    const {peer,account}=body;
    if (body.kind!=='transfer' || body.rows.length!==1 || row.fxAccount || row.cashAccount===account ||
        !peer || peer.fxAccount!==undefined || peer.cashAccount!==account || peer.id===row.id ||
        (peer.manual!==undefined && peer.manual!==true)) unmatched();
    const c=peer.manual ? (await localAccount(mode,peer)).c : await connection(mode,peer);
    const days=(await rules.status(mode)).rules?.preferences.transferDays ?? rulePreferences.transferDays;
    const offset=n=>new Date((dayNo(row.date)+n)*86400000).toISOString().slice(0,10);
    const ds=await datasets.findOneByOrFail(scope(mode));
    const active=bankConnections(tenant,mode,body.currency).filter(v=>!v.fxAccount);
    const stored=await feed.find({where:{...scope(mode),connection_id:In([localId,...active.map(v=>v.id)]),
      date:Between(offset(-days),offset(days)),currency:body.currency,currency_precision:body.precision,
      fx_account:IsNull(),clearance_ref:IsNull()}});
    const eligible=stored.filter(r=>r.cash_account!==row.cashAccount && r.date>=ds.start &&
      r.date>ds.closed_through && (mode!=='live' || r.date<=today()) &&
      (r.connection_id===localId || active.some(v=>v.id===r.connection_id && sameAccount(r,v))));
    const others=(await allocatedRows(mode,eligible)).filter(r=>!r.clearanceRef &&
      Math.sign(r.amount)!==Math.sign(row.amount) &&
      (r.remainingAmount ?? Math.abs(r.amount))===(row.remainingAmount ?? Math.abs(row.amount)));
    if (others.length!==1 || others[0].id!==peer.id || others[0].cashAccount!==account ||
        others[0].manual!==peer.manual || !eligible.some(r=>r.connection_id===c.id &&
          r.row_id===peer.id && sameAccount(r,c))) changed();
    return {c,row:others[0]};
  }

  // Re-read the selected statement and its residuals under the same farm
  // writer lock that protects the new document and all its clearances.
  async function createEntry(mode,body,actor,language) {
    if (!['journal','payment','transfer'].includes(body?.kind) ||
        (body.manual!==undefined && body.manual!==true) || !Array.isArray(body.rows) ||
        !body.rows.length || body.rows.length>100) unmatched();
    const ids=new Set();
    for (const row of body.rows) {
      if (typeof row?.id!=='string' || !/^[a-f0-9]{64}$/.test(row.id) || ids.has(row.id)) unmatched();
      ids.add(row.id);
    }
    const c=body.manual ? (await localAccount(mode,body)).c : await connection(mode,body);
    const stored=await feed.find({where:{...scope(mode),connection_id:c.id,row_id:In([...ids])},
      order:{date:'ASC',row_id:'ASC'}});
    if (stored.length!==ids.size || stored.some(r=>!sameAccount(r,c) || r.clearance_ref ||
        r.currency!==body.currency || r.currency_precision!==body.precision)) changed();
    const rows=await allocatedRows(mode,stored);
    const peer=body.peer!==undefined && await transferPeer(mode,body,rows[0]);
    const post=(store,event)=>store.save(mode,{action:'submit',version:0,event},actor,language);
    const directory=await companyAccounts(mode);
    const profile=directory.get(directoryKey(c));
    if (profile?.disabled || body.kind==='transfer' && directory.get(directoryKey({cashAccount:body.account}))?.disabled)
      fail('الحساب المصرفي معطّل.');
    const result=await postBankEntry(body,rows,{
      journal:event=>post(journals,profile?.isCreditCard?{...event,voucherType:'card'}:event),
      payment:event=>post(payments,event),
      exchange:event=>saveEvent(mode,event,actor,language),
      ledger:()=>ledger(mode,language),
      allocate:(state,requests)=>allocate(mode,c,state,requests,actor,language),
      peer:peer?.row,
      allocatePeer:(state,requests)=>allocate(mode,peer.c,state,requests,actor,language),
    });
    await review.attach(mode,body.attachments,result,rows[0].date,actor);
    return result;
  }

  async function match(mode,body,actor,language) {
    const {id,transactionRef,ref} = body;
    if (body.manual!==undefined && (body.manual!==true || !Array.isArray(body.allocations))) unmatched();
    const c = body.manual ? (await localAccount(mode,body)).c : await connection(mode,body);
    if (body.allocations!==undefined || body.allocatedAmount!==undefined) {
      if (body.allocations!==undefined && [id,transactionRef,ref,body.lineNo,body.allocatedAmount].some(v=>v!==undefined))
        unmatched();
      const entries = body.allocations ?? [body];
      if (!Array.isArray(entries) || !entries.length || entries.length>100)
        fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
      const ids = new Set();
      for (const entry of entries) {
        if (typeof entry?.id!=='string' || !/^[a-f0-9]{64}$/.test(entry.id) ||
            !Number.isSafeInteger(entry.allocatedAmount) || entry.allocatedAmount<=0) unmatched();
        ids.add(entry.id);
      }
      const stored = await feed.find({where:{...scope(mode),connection_id:c.id,row_id:In([...ids])}});
      if (stored.length!==ids.size || stored.some(r=>!sameAccount(r,c) || r.clearance_ref)) unmatched();
      const rows = new Map((await allocatedRows(mode,stored)).map(r=>[r.id,r]));
      const requests = entries.map(entry=>({entry,row:rows.get(entry.id)}));
      const result = await allocate(mode,c,await ledger(mode,language),requests,actor,language);
      return body.allocations===undefined ? {ref:txt(ref,'المرجع',80)} : result;
    }
    const stored = await feed.findOneBy({...scope(mode),connection_id:c.id,row_id:txt(id,'المرجع',64)});
    if (!stored || !sameAccount(stored,c) || stored.clearance_ref) unmatched();
    const clearance = txt(ref,'المرجع',80);
    const [row] = await allocatedRows(mode,[stored]);
    if (c.fxAccount && body.lineNo!==undefined) unmatched();
    const state = await ledger(mode,language);
    const candidates = c.fxAccount ? walletIndex(state) : cashIndex(state);
    const movement = candidates(row).find(m=>m.ref===transactionRef && m.lineNo===body.lineNo);
    if (!movement) unmatched();
    await postMatches(mode,c,[{row,movement,ref:clearance}],actor,language);
    return {ref:clearance};
  }
  const review = bankReviewStore({db,scope,audit,localAccount,ensureEnabled});
  const scheduled = bankScheduleStore({db,scope,audit,connection:providerConnection,importRows});
  const rules = bankRuleStore({db,scope,audit,ledger,feedStatus:status});
  return {status,sync,importRows,match,auto,statement,localStatement,createEntry,ensureEnabled,updateTransaction,
    offset:offsets.save,
    attachment:review.attachment,balance:review.balance,saveRules:rules.save,ruleSettings:rules.status,...scheduled};
}
