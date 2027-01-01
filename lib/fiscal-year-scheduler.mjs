import { Like } from 'typeorm';
import { transact } from './database.mjs';
import { dayNo, FarmError, fromDay, today } from './engine.mjs';
import {
  fiscalEnd, fiscalStart, fiscalYearName, isShortYear, nextFiscalDay, standardFiscalEnd,
} from '../public/fiscal-year.js';

const onDay = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Asia/Riyadh', year:'numeric', month:'2-digit', day:'2-digit',
});
const mode = 'live';
const fiscalScope = {mode, kind:'professional', code:Like('fiscal-year:%')};

// Take just one step from each existing standard year. A missed maintenance
// day can be caught up, but a new year cannot itself trigger another today.
export function pendingFiscalYears(years, day) {
  const threshold = fromDay(dayNo(day) + 3);
  const names = new Set(years.map(row => row.name.normalize('NFKC')));
  const codes = new Set(years.map(row => row.code.normalize('NFKC').toUpperCase()));
  const periods = years.map(row => ({row, start:fiscalStart(row), end:fiscalEnd(row)}))
    .sort((a,b) => a.start.localeCompare(b.start));
  const result = [];
  for (const [i,{row,end}] of periods.entries()) {
    if (isShortYear(row) || end > threshold || end >= '2099-12-31') continue;
    const startDate = nextFiscalDay(end);
    // A year starting later than January 1, 2099 ends outside the ledger.
    if (startDate > '2099-01-01') continue;
    const endDate = standardFiscalEnd(startDate);
    if (periods[i+1]?.start <= endDate) continue;
    const name = fiscalYearName(startDate,endDate);
    if (names.has(name)) continue;
    const base = 'FY-' + startDate;
    let code = base;
    for (let n=2; codes.has(code); n++) code = base + '-' + n;
    codes.add(code);
    names.add(name);
    result.push({kind:'fiscal-year',code,version:0,values:{
      name,startDate,endDate,isShortYear:false,disabled:!!row.disabled,
    }});
  }
  return result;
}

// The shared journal timer fires every 15 minutes. Persist a successful
// day's marker under the same tenant lock as the records and audit entries.
export async function runFiscalYearSchedules(connection, access, now = new Date()) {
  const day = onDay.format(now);
  if (day < '2000-01-01' || day > '2099-12-31' || day > today()) return;
  const rows = await transact(db => db.manager.getRepository('masters').find({
    where:fiscalScope, select:{tenant_id:true,payload:true},
  }),false,undefined,connection);
  for (const [tenant, snapshot] of Map.groupBy(rows, row => row.tenant_id)) {
    try {
      if (!pendingFiscalYears(snapshot.map(row => JSON.parse(row.payload)),day).length) continue;
      await access(tenant,async (store,db) => {
        const masters = db.manager.getRepository('masters');
        const key = {tenant_id:tenant,mode,kind:'fiscalYearSchedule',code:'last'};
        const marker = await masters.findOneBy(key);
        if (marker && JSON.parse(marker.payload).day >= day) return;
        // Repeat eligibility checks after acquiring the lock. An owner may
        // have disabled a year or entered a successor in the meantime.
        const locked = await masters.find({
          where:{...fiscalScope,tenant_id:tenant}, select:{payload:true},
        });
        let created = false;
        for (const command of pendingFiscalYears(locked.map(row => JSON.parse(row.payload)),day)) {
          try {
            const record = await store.saveProfessional(mode,command,'@fiscal-year',{autoCreated:true});
            if (record) created = true;
          } catch (error) {
            // A conflicting budget can prevent one gap from being filled.
            // Database errors must roll back the entire tenant transaction.
            if (!(error instanceof FarmError)) throw error;
          }
        }
        if (created) await masters.upsert({...key,payload:JSON.stringify({day})},
          ['tenant_id','mode','kind','code']);
      });
    } catch {
      // Leave a failed farm eligible for retry without stopping other jobs.
      console.error('تعذّر إنشاء السنة المالية التالية تلقائيًا.');
    }
  }
}
