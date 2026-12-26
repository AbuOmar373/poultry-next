import { currencyPrecision } from '../public/base-currency.js';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { Between, In, IsNull } from 'typeorm';
import { date, dayNo, fail, monthEnd, normalizeEvent, today, txt } from './engine.mjs';
import { bankConnections, fetchBankFeed } from './bank-feed.mjs';
import { bankScheduleStore } from './bank-schedule.mjs';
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

export function bankFeedStore({ db, tenant, loadMasters, audit, saveClearances, insertEvent, checkAll }) {
  const feed = db.manager.getRepository('bank_feed');
  const events = db.manager.getRepository('events');
  const datasets = db.manager.getRepository('datasets');
  const scope = mode => ({tenant_id:tenant, mode});

  // A split link is a clearance event. The bank row remains immutable and a
  // void releases only its own share. Older one-to-one links keep their
  // clearance_ref. Each allocation is dated on the original bank row.
  async function allocatedRows(mode, stored) {
    if (!stored.length) return [];
    const rows = stored.map(publicRow);
    const byId = new Map(stored.map((r,i)=>[r.connection_id + ':' + r.row_id,rows[i]]));
    const dates = [...new Set(stored.map(r=>r.date))];
    const records = await events.find({select:{payload:true},where:{
      ...scope(mode),voided:0,date:In(dates),type:In(['clearance','fx_clearance','cheque_clearance']),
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
      const digits = stored.amount.replace(/^-/, '').padStart(precision+1,'0');
      const amount = precision ? (stored.amount.startsWith('-') ? '-' : '') +
        digits.slice(0,-precision)+'.'+digits.slice(-precision) : stored.amount;
      await audit(mode,'void',actor,stored.description+' · '+stored.date+' · '+amount+' '+currency+' — '+comment);
      return {count:1};
    }
    if (!Array.isArray(rows) || !rows.length || rows.length>100)
      fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
    const ids = new Set();
    const batch = rows.map(r=>{
      const description = txt(r?.reference,'المرجع',80);
      if (/^[=+@-]|[\p{Cc}\p{Cf}\uFFFD]/u.test(description) || ids.has(description))
        fail('راجع مرجع كشف البنك وتأكد من عدم تكراره.');
      ids.add(description);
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
  async function status(mode,month,wallets=[],baseCurrency) {
    const connections = bankConnections(tenant,mode,baseCurrency).filter(c=>!c.fxAccount || wallets.some(a=>validWallet(a,c)));
    const rows = await feed.find({
      where:{...scope(mode),connection_id:In([localId,...connections.map(c=>c.id)]),date:Between(month+'-01',monthEnd(month))},
      order:{date:'DESC',row_id:'ASC'},
    });
    const visible = rows.filter(r=>r.connection_id===localId || connections.some(c=>c.id===r.connection_id && sameAccount(r,c)));
    return {connections,schedules:await scheduled.schedules(mode),rows:await allocatedRows(mode,visible)};
  }
  async function sync(mode, body, language) {
    if (hasMatchDetails(body)) unmatched();
    const {from,to,autoMatch,autoPartial=false} = body;
    const c = await connection(mode,body);
    period(mode,from,to);
    if (typeof autoPartial!=='boolean' || (autoPartial && autoMatch===false) ||
        (autoMatch !== undefined && (typeof autoMatch !== 'boolean' || !c.fxAccount))) unavailable();
    // Both network IO and token refresh happen outside the database lock.
    return async resume => {
      const result = await fetchBankFeed({tenant,mode,...target(c),from,to},{baseCurrency:c.baseCurrency});
      if (result.connection.id !== c.id || !sameAccount(accountFields(result.connection),c)) unavailable();
      return resume((store,u) => store.bank.importRows(mode,result,u.username,language,
        {from,to,autoMatch:!!c.fxAccount && autoMatch!==false,autoPartial}));
    };
  }
  async function importRows(mode,result,actor,language,{from,to,autoMatch,autoPartial=false}) {
    const c = await connection(mode,result.connection);
    if (result.connection.id!==c.id || result.connection.baseCurrency!==c.baseCurrency ||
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
    const {closed_through} = await datasets.findOneByOrFail(scope(mode));
    return {...await checkAll(mode,language),closedThrough:closed_through};
  }
  async function reconcile(mode,c,from,to,actor,language,autoPartial) {
    // Local statements share one connection id, including when a wallet's
    // reference happens to be identical to a base-currency account code.
    const local = c.manual ? {cash_account:c.cashAccount ?? '',fx_account:c.fxAccount ?? IsNull()} : {};
    const stored = await feed.find({where:{...scope(mode),connection_id:c.id,
      ...local,date:Between(from,to),clearance_ref:IsNull()},order:{date:'ASC',row_id:'ASC'}});
    if (stored.some(r=>!sameAccount(r,c))) changed();
    const rows = (await allocatedRows(mode,stored)).filter(r=>!r.clearanceRef);
    const state = await ledger(mode,language);
    const prefix = c.fxAccount ? 'FX-MATCH-' : 'BANK-MATCH-';
    if (!autoPartial && !c.manual) {
      const pairs = automaticMatches(state,rows).map(pair=>({...pair,ref:prefix+randomUUID()}));
      await postMatches(mode,c,pairs,actor,language);
      return {matched:pairs.length,remaining:rows.length-pairs.length};
    }
    // Plan across the entire period before splitting the writes. A competing
    // claim in a later batch must still block an ambiguous earlier selection.
    const plan = autoPartial ? automaticBankAllocations(state,rows) :
      automaticMatches(state,rows).map(pair=>({...pair,allocatedAmount:Math.abs(pair.row.amount)}));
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
    const {from,to,manual,autoPartial=false} = body;
    if (hasMatchDetails(body) || body.autoMatch!==undefined || typeof autoPartial!=='boolean' ||
        (manual!==undefined && manual!==true)) unmatched();
    period(mode,from,to);
    const c = manual ? (await localAccount(mode,body)).c : await connection(mode,body);
    return reconcile(mode,c,from,to,actor,language,autoPartial);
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
  const scheduled = bankScheduleStore({db,scope,audit,connection,importRows});
  return {status,sync,importRows,match,auto,statement,localStatement,...scheduled};
}
