import { randomUUID } from 'node:crypto';
import { transact } from './database.mjs';
import { dayNo, fail, fromDay, nextDay, prevDay, today } from './engine.mjs';
import { bankConnections, fetchBankFeed } from './bank-feed.mjs';

const kind = 'bankSchedule';
const actor = '@bank-feed';
const dayFormat = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'});
const timeFormat = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Riyadh',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const invalid = () => fail('راجع وقت المزامنة البنكية وعدد الأيام من 1 إلى 31.');
const unavailable = () => fail('تعذر تحديد الربط المصرفي لهذا الحساب.');
const account = s => s.fxAccount ?? s.cashAccount;
const matches = (s,c) => c && c.id === s.connectionId && c.cashAccount === s.cashAccount &&
  c.fxAccount === s.fxAccount && c.currency === s.currency && c.precision === s.precision &&
  c.provider === s.provider && c.sandbox === s.sandbox && c.baseCurrency === s.baseCurrency;
const valid = s => typeof s.time === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.time) &&
  Number.isInteger(s.lookback) && s.lookback >= 1 && s.lookback <= 31 &&
  (s.autoPartial===undefined || typeof s.autoPartial==='boolean') &&
  (!s.autoPartial || !s.fxAccount || s.autoMatch) &&
  (s.autoMatch === false || (s.autoMatch === true && !!s.fxAccount));

function due(s,now) {
  if (s?.enabled !== true || !valid(s) || Date.parse(s.retryAt) > now || Date.parse(s.leaseUntil) > now) return;
  // A restart before today's time can still catch up yesterday's missed run.
  const day = dayFormat.format(now);
  const slot = timeFormat.format(now) >= s.time ? day : prevDay(day);
  if (slot < s.enabledSince || slot <= s.scheduledDay) return;
  return slot;
}

function summary({lease,leaseUntil,...s}) {
  return s;
}

export function bankScheduleStore({db,scope,audit,connection,importRows}) {
  const masters = db.manager.getRepository('masters');
  const datasets = db.manager.getRepository('datasets');
  const key = (mode,code) => ({...scope(mode),kind,code});
  async function read(mode,id) {
    const row = await masters.findOneBy(key(mode,id));
    return row && JSON.parse(row.payload);
  }
  async function write(mode,s) {
    await masters.upsert({...key(mode,s.connectionId),payload:JSON.stringify(s)},['tenant_id','mode','kind','code']);
  }
  async function schedules(mode) {
    const rows = await masters.find({where:{...scope(mode),kind},order:{code:'ASC'}});
    return rows.map(row=>summary(JSON.parse(row.payload)));
  }
  async function schedule(mode,body,user) {
    const {connectionId,enabled,time,lookback,autoMatch,autoPartial} = body;
    if (typeof connectionId !== 'string' || !/^[a-f0-9]{64}$/.test(connectionId)) unavailable();
    if (typeof enabled !== 'boolean' || (autoPartial!==undefined && typeof autoPartial!=='boolean')) invalid();
    const existing = await read(mode,connectionId);
    let s;
    if (enabled) {
      const c = await connection(mode,body);
      if (c.id !== connectionId || (existing?.enabled && !matches(existing,c))) unavailable();
      if (autoMatch !== undefined && (!c.fxAccount || typeof autoMatch !== 'boolean')) invalid();
      const target = c.fxAccount ? {fxAccount:c.fxAccount,currency:c.currency,precision:c.precision}
        : {cashAccount:c.cashAccount};
      const same = existing && matches(existing,c);
      s = {...(same ? summary(existing) : {}),connectionId,provider:c.provider,sandbox:c.sandbox,...target,
        ...(c.baseCurrency && {baseCurrency:c.baseCurrency}),
        enabled,time,lookback,autoMatch:autoMatch ?? (!!c.fxAccount && autoPartial===true),autoPartial,
        enabledSince:same && existing.enabled ? existing.enabledSince : today()};
      if (!valid(s)) invalid();
    } else {
      // Disabling is always possible, even after credentials or a wallet disappear.
      if (!existing) unavailable();
      s = {...summary(existing),enabled:false,failed:false,retryAt:null};
    }
    await write(mode,s);
    await audit(mode,kind,user,[account(s),enabled ? 'ON' : 'OFF',s.time,s.lookback,
      s.autoPartial ? 'AUTO-PARTIAL' : s.autoMatch ? 'AUTO' : ''].filter(Boolean).join(' · '));
    return s;
  }
  async function stopAccountSchedules(mode,profile,user) {
    if (!profile.isCompanyAccount) return;
    for (const s of await schedules(mode)) {
      if (!s.enabled || !(profile.fxAccount ? s.fxAccount===profile.fxAccount :
          profile.cashAccount && s.cashAccount===profile.cashAccount)) continue;
      await schedule(mode,{connectionId:s.connectionId,enabled:false},user);
    }
  }

  async function window(mode,s,to) {
    const c = await connection(mode,s);
    if (!matches(s,c)) unavailable();
    const ds = await datasets.findOneByOrFail(scope(mode));
    // Re-read the integration day itself to catch late bookings on that day.
    const from = [fromDay(dayNo(to)-s.lookback+1),ds.start,c.start ?? '',c.lastIntegrationDate ?? '',
      ds.closed_through ? nextDay(ds.closed_through) : ''].sort().at(-1);
    return {from,to,accountRevision:c.accountRevision};
  }
  async function claimSchedule(mode,id,now) {
    const s = await read(mode,id);
    const to = due(s,now);
    if (!to || s.connectionId !== id) return;
    const {from,accountRevision} = await window(mode,s,to);
    if (from > to) return;
    const lease = randomUUID();
    await write(mode,{...s,lease,leaseUntil:new Date(+now+300000).toISOString(),lastAttempt:now.toISOString()});
    return {s,lease,from,to,accountRevision};
  }
  async function finishSchedule(mode,plan,now,result) {
    const {lease,from,to} = plan;
    const s = await read(mode,plan.s.connectionId);
    // Saving or disabling a schedule invalidates the pending request.
    if (!s?.enabled || s.lease !== lease) return;
    if (!result) {
      await write(mode,{...summary(s),failed:true,retryAt:new Date(+now+3600000).toISOString()});
      await audit(mode,kind,actor,account(s)+' · FAILED');
      return;
    }
    if (!matches(s,result.connection)) unavailable();
    const current = await window(mode,s,to);
    // Reject the response if an intervening close or a changed wallet start
    // invalidated any day requested. The retry will use the new open interval.
    if (current.from !== from || current.accountRevision!==plan.accountRevision) unavailable();
    const {count,matched=0,partial,remaining} = await importRows(mode,result,actor,'ar',
      {from,to,autoMatch:s.autoMatch,autoPartial:s.autoPartial,accountRevision:plan.accountRevision});
    await write(mode,{...summary(s),failed:false,retryAt:null,scheduledDay:to,lastSuccess:now.toISOString(),
      lastFrom:from,lastTo:to,lastCount:count,lastMatched:matched,lastPartial:partial,lastRemaining:remaining});
  }
  return {schedules,schedule,stopAccountSchedules,claimSchedule,finishSchedule};
}

// Claim under the tenant write lock, then release it while talking to the
// provider. Another replica can recover the lease if the worker disappears.
export async function runBankSchedules(connection,withBank,now=new Date()) {
  // Earlier requests in this pass can be slow. Start each lease when its
  // own account is claimed, so a long queue cannot expire it prematurely.
  const started = Date.now();
  const clock = () => new Date(+now + (Date.now()-started));
  const schedules = await transact(db=>db.manager.getRepository('masters').find({where:{kind,mode:'live'}}),
    false,undefined,connection);
  for (const {tenant_id:tenant,mode,code,payload} of schedules) {
    let plan;
    try {
      const s = JSON.parse(payload);
      if (!due(s,clock()) || !bankConnections(tenant,mode,s.baseCurrency).some(c=>matches(s,c))) continue;
      plan = await withBank(tenant,true,bank=>bank.claimSchedule(mode,code,clock()));
      if (!plan) continue;
      const {cashAccount,fxAccount,baseCurrency} = plan.s;
      if (!bankConnections(tenant,mode,baseCurrency).some(c=>matches(plan.s,c))) unavailable();
      const result = await fetchBankFeed({tenant,mode,cashAccount,fxAccount,from:plan.from,to:plan.to},{baseCurrency});
      await withBank(tenant,true,bank=>bank.finishSchedule(mode,plan,clock(),result));
    } catch {
      // Do not record raw provider errors or block other farms on one outage.
      if (plan) await withBank(tenant,true,bank=>bank.finishSchedule(mode,plan,clock())).catch(()=>{});
    }
  }
}
