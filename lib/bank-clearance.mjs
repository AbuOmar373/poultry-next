import {randomUUID} from 'node:crypto';
import {In} from 'typeorm';
import {compute,date,fail,today,txt} from './engine.mjs';
import {fiscalYearAt} from '../public/fiscal-year.js';
import {clearanceKey,clearanceRows,clearanceSnapshot} from '../public/bank-clearance.js';

const changed=()=>fail('تغيّر السند أو لم يعد متاحًا ضمن الفلاتر. حدّث التسوية وراجع التواريخ.');
const linked=()=>fail('افصل المطابقة المرتبطة بكشف البنك أو المطابقات الجزئية قبل تعديل التاريخ.');

export function bankClearanceStore({db,datasetKey,load,latestMonth,bank,cancelEvents,saveClearances,audit}) {
  const feed=db.manager.getRepository('bank_feed');
  return async function updateClearanceDates(mode,body,actor,language) {
    const {entries,cashAccount,fxAccount,currency,precision,basis,includeCleared,includeInvoices}=body ?? {};
    if (!Array.isArray(entries) || !entries.length || entries.length>100)
      fail('اختر من حركة واحدة إلى 100 حركة للمطابقة.');
    const from=date(body.from),to=date(body.to),cutoff=today();
    if (from>to || !['posting','reference'].includes(basis) ||
        typeof includeCleared!=='boolean' || typeof includeInvoices!=='boolean' ||
        (cashAccount===undefined)===(fxAccount===undefined)) changed();
    const data=await load(mode);
    const ledger=compute(data,latestMonth(data));
    if (fxAccount!==undefined) {
      if (!ledger.fx.accounts.some(w=>w.ref===fxAccount && w.currency===currency && w.precision===precision)) changed();
    } else if (currency!==ledger.baseCurrency || precision!==ledger.basePrecision ||
        !ledger.chartOfAccounts.some(a=>a.code===cashAccount && a.cash && !a.isGroup)) changed();
    await bank.ensureEnabled(mode,{cashAccount,fxAccount});
    const rows=clearanceRows({...ledger,events:data.events,journalEntries:data.journalEntries,paymentEntries:data.paymentEntries},
      {cashAccount,fxAccount,precision,from,to,basis,includeCleared,includeInvoices});
    const eligible=new Map(rows.map(r=>[clearanceKey(r),r]));
    const events=new Map(data.events.map(e=>[e.ref,e]));
    const removed=[],added=[],changes=[];
    for (const item of entries) {
      if (!item || typeof item.transactionRef!=='string') changed();
      const key=clearanceKey(item),row=eligible.get(key);
      if (!row || Object.entries(clearanceSnapshot(row)).some(([name,value])=>item[name]!==value)) changed();
      eligible.delete(key);
      if (row.allocated) linked();
      const day=item.date===null?null:date(item.date);
      if (day===row.previousDate) changed();
      if (day) {
        if (day<row.earliest) fail('لا يمكن أن يسبق تاريخ المطابقة تاريخ الترحيل أو المرجع أو استحقاق الشيك.');
        if (day<=data.closedThrough) fail('الفترة مقفلة؛ لا يمكن التعديل');
        if (mode==='live' && day>cutoff) fail('لا يمكن تسجيل مطابقة بتاريخ مستقبلي.');
        if (fiscalYearAt(data,day.slice(0,7))?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
      }
      if (row.clearanceRef) {
        const old=events.get(row.clearanceRef);
        if (!old || !['clearance','cheque_clearance','fx_clearance'].includes(old.type)) changed();
        if (old.allocatedAmount || old.postedBankRow) linked();
        removed.push(old);
      }
      if (day) added.push({ref:'CLEAR-'+randomUUID(),date:day,transactionRef:row.transactionRef,
        lineNo:row.lineNo,amount:row.amount});
      changes.push([key,row.previousDate || '—',day || '—']);
    }
    // Older one-to-one feed records store the link on the bank row. Check
    // all periods, including integrations no longer visible in the browser.
    if (removed.length) {
      if (await feed.existsBy({...datasetKey(mode),clearance_ref:In(removed.map(e=>e.ref))})) linked();
      const reason=txt(body.reason,'سبب الإلغاء',500);
      await cancelEvents(mode,data,removed,reason,actor,language);
    }
    // Preserve immutable clearance history. Reuse the regular cash/FX
    // posting paths inside this same locked tenant transaction.
    if (added.length) {
      const request={cashAccount,fxAccount,currency,precision,entries:added};
      if (fxAccount) await bank.statement(mode,request,actor,language);
      else await saveClearances(mode,request,actor,language);
    }
    for (const change of changes)
      await audit(mode,'bankClearance',actor,[fxAccount || cashAccount,currency,...change].join(' · '));
    return {count:entries.length};
  };
}
