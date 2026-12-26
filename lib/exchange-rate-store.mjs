import { randomUUID } from 'node:crypto';
import { LessThanOrEqual } from 'typeorm';
import { date, fail, normalizeEvent, today } from './engine.mjs';
import { fetchExchangeRates } from './exchange-rates.mjs';

export const rateSettingsKey = {kind:'exchangeRateSync',code:'daily'};
const provider = 'Frankfurter';

export function exchangeRateStore({db,tenant,audit,insertEvent,checkAll,loadMasters}) {
  const masters = db.manager.getRepository('masters');
  const events = db.manager.getRepository('events');
  const scope = mode => ({tenant_id:tenant,mode});
  const key = mode => ({...scope(mode),...rateSettingsKey});
  async function status(mode) {
    const row = await masters.findOneBy(key(mode));
    return {enabled:false,...(row ? JSON.parse(row.payload) : {}),provider};
  }
  async function update(mode,values) {
    const next = {...await status(mode),...values};
    await masters.upsert({...key(mode),payload:JSON.stringify(next)},['tenant_id','mode','kind','code']);
    return next;
  }
  async function settings(mode,enabled,actor) {
    if (typeof enabled!=='boolean') fail('راجع إعداد جلب أسعار الصرف.');
    await audit(mode,'rateSchedule',actor,enabled ? 'ON' : 'OFF');
    return update(mode,{enabled});
  }

  async function targets(mode,day,scheduled=false) {
    date(day);
    if (day > today()) fail('لا يمكن جلب أسعار صرف لتاريخ مستقبلي.');
    const period = await db.manager.getRepository('datasets').findOneByOrFail(scope(mode));
    if (scheduled && (day < period.start || day <= period.closed_through)) return [];
    if (day < period.start) fail('التاريخ قبل بداية التسجيل؛ راجع الإعدادات');
    if (day <= period.closed_through) fail('الفترة مقفلة؛ لا يمكن التعديل');
    const read = async (type,when) => (await events.find({
      select:{payload:true},where:{...scope(mode),type,voided:0,date:when},
    })).map(r=>JSON.parse(r.payload));
    const wallets = await read('fx_account',LessThanOrEqual(day));
    if (!wallets.length && !scheduled) fail('افتح حساب عملة أجنبية قبل جلب الأسعار.');
    const existing = new Set((await read('fx_rate',day)).filter(r=>r.purpose==='market').map(r=>r.currency));
    return [...new Set(wallets.map(a=>a.currency))].filter(code=>!existing.has(code)).sort();
  }
  async function plan(mode,day,scheduled=false) {
    const currencies = await targets(mode,day,scheduled);
    const {baseCurrency} = await loadMasters(mode);
    return {currencies,date:day,baseCurrency};
  }
  // Never hold a transaction open while fetching. Re-read the wallet list,
  // period, and any intervening manual prices under the tenant lock.
  async function sync(mode,day) {
    const request = await plan(mode,day);
    return async resume => {
      let rates;
      try {
        rates = await fetchExchangeRates(request);
      } catch (error) {
        await resume(store=>store.rates.failure(mode));
        throw error;
      }
      return resume((store,u)=>store.rates.importQuotes(mode,day,rates,u.username,false,request.baseCurrency));
    };
  }
  async function importQuotes(mode,day,rates,actor,scheduled,requestedBase) {
    const {currencies,baseCurrency} = await plan(mode,day,scheduled);
    if (baseCurrency !== requestedBase)
      fail('تغيّرت عملة الشركة. حدّث الصفحة وأعد جلب أسعار الصرف.');
    const received = new Map(rates.map(q=>[q.currency,q]));
    const missing = [];
    let count = 0;
    for (const currency of currencies) {
      const row = received.get(currency);
      if (!row) { missing.push(currency); continue; }
      const ref = 'FX-'+day+'-'+currency+'-'+randomUUID().slice(0,12);
      const event = normalizeEvent({type:'fx_rate',date:day,currency,ref,purpose:'market',fxRate:row.fxRate},baseCurrency);
      await insertEvent(mode,{...event,provider,sourceDate:date(row.sourceDate)},actor);
      await audit(mode,'add',actor,ref+' · '+provider+' · '+row.sourceDate);
      count++;
    }
    if (count) await checkAll(mode);
    const time = new Date().toISOString();
    await update(mode,{lastSync:time,lastAttempt:time,lastDate:day,missing,failed:false,
      ...(scheduled ? {scheduledDay:day} : {})});
    await audit(mode,'rateSync',actor,[provider,day,count,missing.join(', ')].filter(x=>x!=='').join(' · '));
    return {count,missing};
  }
  async function failure(mode) {
    await update(mode,{lastAttempt:new Date().toISOString(),failed:true});
  }
  return {status,settings,plan,sync,importQuotes,failure};
}
