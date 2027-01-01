import { randomUUID } from 'node:crypto';
import { compute, dayNo, fromDay, scale, today } from './engine.mjs';
import { transact } from './database.mjs';
import { fiscalYearAt } from '../public/fiscal-year.js';
import { toHalalas } from '../public/invoice-currency.js';

const onDay = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'});
const mode = 'live';
const profile = data => data.professional?.find(row=>row.kind==='company');

export function revaluationPeriod(day,frequency) {
  if (frequency==='Monthly') return day.slice(0,7)+'-01';
  if (frequency==='Weekly') return fromDay(dayNo(day)-new Date(day+'T00:00:00Z').getUTCDay());
  if (frequency==='Daily') return day;
}

function openDay(data,company,day) {
  return day>=data.start && day>(data.closedThrough || '') && day>(company.frozenThrough || '') &&
    !fiscalYearAt(data,day)?.disabled;
}

// Use the same integer conversion and quote rules as a manual wallet posting.
// A buy/sell quote must never replace the latest market quote.
export function revaluationRows(data,fx,day) {
  const policy=data.professional?.find(row=>row.kind==='policy');
  const market=new Map();
  for (const rate of fx.rates) {
    if (rate.purpose!=='market' || rate.date>day || market.get(rate.currency)?.date>=rate.date) continue;
    market.set(rate.currency,rate);
  }
  const rows=[];
  for (const {ref:fxAccount,currency,precision,units,book} of fx.accounts) {
    const rate=market.get(currency);
    if (!units || !rate || policy?.enforceFreshRates && dayNo(day)-dayNo(rate.sourceDate || rate.date)>policy.staleDays) continue;
    const value=toHalalas(units,3,scale(rate.fxRate,6,'سعر الصرف',false),data.basePrecision);
    if (!value || value===book) continue;
    rows.push({fxAccount,currency,precision,units,book,rateRef:rate.ref,fxRate:rate.fxRate,value,difference:value-book});
  }
  return rows;
}

// The scheduler creates suggestions only. Hide stale amounts as soon as the
// quote, balance, or policy changes, including manual submission of a row.
export function currentCompanyRevaluation(data,ledger) {
  const status=data.companyRevaluation;
  if (!status || status.date.slice(0,7)>ledger.month) return;
  const company=profile(data);
  if (!company?.autoExchangeRateRevaluation || company.autoErrFrequency!==status.frequency) return;
  if (status.submitted) {
    const posted=new Map(ledger.fx.movements.map(m=>[m.ref,m]));
    const rows=status.rows.filter(row=>{
      const actual=posted.get(row.ref);
      return actual?.type==='fx_revalue' && actual.book===row.value && actual.bookChange===row.difference;
    });
    if (rows.length) return {...status,rows};
    return;
  }
  const day=today();
  if (!openDay(data,company,day) || revaluationPeriod(day,status.frequency)!==status.period) return;
  if (status.failed) return status;
  const current=new Map(revaluationRows(data,ledger.fx,day).map(row=>[row.fxAccount,row]));
  const rows=status.rows.filter(row=>{
    const next=current.get(row.fxAccount);
    return next?.rateRef===row.rateRef && next.units===row.units && next.book===row.book && next.value===row.value;
  });
  if (rows.length) return {...status,rows};
}

async function saveStatus(db,tenant,status) {
  await db.manager.getRepository('masters').upsert({
    tenant_id:tenant,mode,kind:'companyRevaluation',code:'status',payload:JSON.stringify(status),
  },['tenant_id','mode','kind','code']);
}

function due(data,day) {
  const company=profile(data);
  if (!company?.autoExchangeRateRevaluation || !openDay(data,company,day)) return;
  const frequency=company.autoErrFrequency;
  const period=revaluationPeriod(day,frequency);
  const previous=data.companyRevaluation;
  if (!period || previous?.date>day || (previous?.submitted && previous.frequency===frequency && previous.period===period)) return;
  return {date:day,frequency,period,submitted:!!company.submitErrJv};
}

// Use the existing tenant write lock, subscription check, normal posting path
// and audit log. Commit every wallet and the period marker in one transaction.
export async function runCompanyRevaluations(connection,access,now) {
  const day=onDay.format(now);
  if (day>today()) return;
  const companies=await transact(db=>db.manager.getRepository('masters').find({
    where:{mode,kind:'professional',code:'company:company'},select:{tenant_id:true,payload:true},
  }),false,undefined,connection);
  for (const {tenant_id:tenant,payload} of companies) {
    if (!JSON.parse(payload).autoExchangeRateRevaluation) continue;
    try {
      await access(tenant,async(store,db)=>{
        const data=await store.load(mode);
        const status=due(data,day);
        if (!status || !data.events.some(event=>event.type==='fx_account')) return;
        const ledger=model=>compute({...model,events:model.events.filter(event=>event.date<=day)},day.slice(0,7));
        const rows=revaluationRows(data,ledger(data).fx,day);
        if (!rows.length) return;
        if (status.submitted) {
          for (const row of rows) {
            row.ref='FXR-'+randomUUID();
            const event={type:'fx_revalue',ref:row.ref,date:day,fxAccount:row.fxAccount,rateRef:row.rateRef};
            const result=await store.saveEvent(mode,event,'@fx-revaluation','ar');
            if (!result || result.alreadySaved) throw new Error('Duplicate revaluation');
          }
          // Replaying same-day settlements must yield exactly the amounts
          // proposed at the end of this day, or the entire batch rolls back.
          const postings=new Map(ledger(await store.load(mode)).fx.movements.map(m=>[m.ref,m]));
          if (rows.some(row=>postings.get(row.ref)?.book!==row.value || postings.get(row.ref).bookChange!==row.difference))
            throw new Error('Revaluation balance changed');
        }
        const next={...status,rows};
        if (JSON.stringify(next)!==JSON.stringify(data.companyRevaluation)) await saveStatus(db,tenant,next);
      });
    } catch {
      // A failed company must not prevent other farms from being processed.
      // Do not overwrite a concurrent worker's successful cursor.
      await access(tenant,async(store,db)=>{
        const status=due(await store.load(mode),day);
        if (status) await saveStatus(db,tenant,{...status,submitted:false,failed:true,rows:[]});
      }).catch(()=>{});
    }
  }
}
