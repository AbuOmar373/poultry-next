import { randomUUID } from 'node:crypto';
import { Between, In, IsNull } from 'typeorm';
import { date, dayNo, fail, monthEnd, normalizeEvent, today, txt } from './engine.mjs';
import { bankConnections, fetchBankFeed } from './bank-feed.mjs';
import { bankScheduleStore } from './bank-schedule.mjs';
import { automaticMatches, fxCandidates, walletIndex } from '../public/bank-fx.js';
export { runBankSchedules } from './bank-schedule.mjs';

const unavailable = () => fail('تعذر تحديد الربط المصرفي لهذا الحساب.');
const unmatched = () => fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
const changed = () => fail('تغيّرت حركة بنكية محفوظة. راجع كشف البنك قبل المتابعة.');
const target = c => c.fxAccount ? {fxAccount:c.fxAccount} : {cashAccount:c.cashAccount};
const accountFields = c => ({
  cash_account:c.cashAccount ?? '', fx_account:c.fxAccount ?? null,
  currency:c.currency ?? 'SAR', currency_precision:c.precision ?? 2,
});
const sameAccount = (r,c) => Object.entries(accountFields(c)).every(([k,v]) => r[k] === v);
const validWallet = (a,c) => a && a.ref === c.fxAccount && a.currency === c.currency && a.precision === c.precision;
function publicRow(r) {
  return {id:r.row_id,date:r.date,amount:Number(r.amount),description:r.description,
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
  async function connection(mode, {cashAccount,fxAccount}) {
    if ((cashAccount !== undefined) === (fxAccount !== undefined)) unavailable();
    const c = bankConnections(tenant,mode).find(r => r.cashAccount===cashAccount && r.fxAccount===fxAccount);
    if (!c) unavailable();
    if (fxAccount) {
      const wallet = await events.findOneBy({...scope(mode),ref:fxAccount,type:'fx_account',voided:0});
      if (!wallet || !validWallet(JSON.parse(wallet.payload),c)) unavailable();
      return {...c,start:wallet.date};
    } else if (cashAccount !== '111') {
      const {customAccounts} = await loadMasters(mode);
      if (!customAccounts.some(a=>a.code===cashAccount && a.cash && !a.isGroup)) unavailable();
    }
    return c;
  }
  async function status(mode,month,wallets=[]) {
    const connections = bankConnections(tenant,mode).filter(c=>!c.fxAccount || wallets.some(a=>validWallet(a,c)));
    const rows = connections.length ? await feed.find({
      where:{...scope(mode),connection_id:In(connections.map(c=>c.id)),date:Between(month+'-01',monthEnd(month))},
      order:{date:'DESC',row_id:'ASC'},
    }) : [];
    return {connections,schedules:await scheduled.schedules(mode),
      rows:rows.filter(r=>connections.some(c=>c.id===r.connection_id && sameAccount(r,c))).map(publicRow)};
  }
  async function sync(mode, body, language) {
    const {from,to,autoMatch} = body;
    const c = await connection(mode,body);
    period(mode,from,to);
    if (autoMatch !== undefined && (typeof autoMatch !== 'boolean' || !c.fxAccount)) unavailable();
    // Both network IO and token refresh happen outside the database lock.
    return async resume => {
      const result = await fetchBankFeed({tenant,mode,...target(c),from,to});
      if (result.connection.id !== c.id || !sameAccount(accountFields(result.connection),c)) unavailable();
      return resume((store,u) => store.bank.importRows(mode,result,u.username,language,
        {from,to,autoMatch:c.fxAccount && autoMatch!==false}));
    };
  }
  async function importRows(mode,result,actor,language,{from,to,autoMatch}) {
    const c = await connection(mode,result.connection);
    if (result.connection.id!==c.id || !sameAccount(accountFields(result.connection),c)) unavailable();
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
    const outcome = autoMatch ? await reconcile(mode,c,from,to,actor,language) : {};
    return {count:additions.length,...outcome};
  }

  async function link(mode,c,id,ref) {
    const where = {...scope(mode),connection_id:c.id,row_id:id,clearance_ref:IsNull()};
    const result = await feed.update(where,{clearance_ref:ref});
    if (result.affected!==1) unmatched();
  }
  async function postMatches(mode,c,pairs,actor,language) {
    if (!pairs.length) return;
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
  async function reconcile(mode,c,from,to,actor,language) {
    if (!c.fxAccount) unavailable();
    const stored = await feed.find({where:{...scope(mode),connection_id:c.id,
      date:Between(from,to),clearance_ref:IsNull()},order:{date:'ASC',row_id:'ASC'}});
    if (stored.some(r=>!sameAccount(r,c))) changed();
    const rows = stored.map(publicRow);
    const state = await ledger(mode,language);
    const pairs = automaticMatches(state,rows).map(pair=>({...pair,ref:'FX-MATCH-'+randomUUID()}));
    await postMatches(mode,c,pairs,actor,language);
    return {matched:pairs.length,remaining:rows.length-pairs.length};
  }
  async function auto(mode,body,actor,language) {
    period(mode,body.from,body.to);
    const c = await connection(mode,body);
    return reconcile(mode,c,body.from,body.to,actor,language);
  }
  async function statement(mode,{fxAccount,cashAccount,currency,precision,entries},actor,language) {
    if (cashAccount!==undefined || !fxAccount) unavailable();
    if (!Array.isArray(entries) || !entries.length || entries.length>100)
      fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
    const state = await ledger(mode,language);
    const c = {fxAccount,currency,precision};
    if (!state.fx.accounts.some(a=>validWallet(a,c))) unavailable();
    const find = walletIndex(state);
    const seen = new Set();
    const pairs = entries.map(entry=>{
      if (!Number.isSafeInteger(entry?.amount) || !entry.amount || seen.has(entry.transactionRef)) unmatched();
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
  async function match(mode,body,actor,language) {
    const {id,transactionRef,ref} = body;
    const c = await connection(mode,body);
    const stored = await feed.findOneBy({...scope(mode),connection_id:c.id,row_id:txt(id,'المرجع',64)});
    if (!stored || !sameAccount(stored,c) || stored.clearance_ref) unmatched();
    const clearance = txt(ref,'المرجع',80);
    if (c.fxAccount) {
      const row = publicRow(stored);
      const movement = fxCandidates(await ledger(mode,language),row).find(m=>m.ref===transactionRef);
      if (!movement) unmatched();
      await postMatches(mode,c,[{row,movement,ref:clearance}],actor,language);
    } else {
      await saveClearances(mode,{cashAccount:c.cashAccount,entries:[{ref:clearance, transactionRef,
        date:stored.date,amount:Number(stored.amount)}]},actor,language);
      await link(mode,c,id,clearance);
    }
    return {ref:clearance};
  }
  const scheduled = bankScheduleStore({db,scope,audit,connection,importRows});
  return {status,sync,importRows,match,auto,statement,...scheduled};
}
