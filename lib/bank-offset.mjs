import {randomUUID} from 'node:crypto';
import {today,txt,fail} from './engine.mjs';
import {fiscalYearAt} from '../public/fiscal-year.js';

const invalid=()=>fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
const remaining=row=>row.remainingAmount ?? Math.abs(row.amount);

// A bank reversal offsets two statement rows. One stored pair is the
// source for both projections, even across statement periods or providers.
// No accounting voucher or GL clearance is created by this operation.
export function bankOffsetStore({feed,masters,datasets,scope,audit,localAccount,connection,
  ensureEnabled,allocatedRows,sameAccount,changed}) {
  const key=mode=>({...scope(mode),kind:'bankOffset'});
  async function apply(mode,byId) {
    const links=await masters.find({where:key(mode),select:{payload:true},order:{code:'ASC'}});
    for (const item of links) {
      const {rows,ref,date,allocatedAmount}=JSON.parse(item.payload);
      for (const [i,side] of rows.entries()) {
        const row=byId.get(side.connectionId+':'+side.id);
        if (!row) continue;
        if (row.clearanceRef || row.date!==side.date || row.amount!==side.amount ||
            !Number.isSafeInteger(allocatedAmount) || allocatedAmount<=0 || allocatedAmount>remaining(row)) changed();
        const peer=rows[1-i];
        (row.allocations ??= []).push({ref,date,allocatedAmount,offset:true,transactionRef:peer.description,
          peerId:peer.id,peerDate:peer.date});
        row.allocatedAmount=(row.allocatedAmount || 0)+allocatedAmount;
        row.remainingAmount=Math.abs(row.amount)-row.allocatedAmount;
        if (!row.remainingAmount) row.clearanceRef=ref;
      }
    }
  }
  async function save(mode,body,actor) {
    if (!body || typeof body!=='object' || Array.isArray(body)) invalid();
    const {c,professional}=await localAccount(mode,body);
    if (c.currency!==body.currency || c.precision!==body.precision) invalid();
    await ensureEnabled(mode,c);
    const ds=await datasets.findOneByOrFail(scope(mode));
    const undo=body.ref!==undefined;
    let sides,ref,reason;
    if (undo) {
      ref=txt(body.ref,'المرجع',80);
      reason=txt(body.reason,'سبب الإلغاء',500);
      if (body.rows!==undefined || body.allocatedAmount!==undefined) invalid();
      const saved=await masters.findOneBy({...key(mode),code:ref});
      if (!saved) changed();
      sides=JSON.parse(saved.payload).rows;
    } else {
      sides=body.rows;
      if (!Array.isArray(sides) || sides.length!==2 || sides[0]?.id===sides[1]?.id ||
          !Number.isSafeInteger(body.allocatedAmount) || body.allocatedAmount<=0) invalid();
      ref='BANK-OFFSET-'+randomUUID();
    }
    const stored=[];
    for (const item of sides) {
      if (typeof item?.id!=='string' || !/^[a-f0-9]{64}$/.test(item.id) ||
          item.manual!==undefined && item.manual!==true) invalid();
      const source=undo?item.connectionId:item.manual?c.id:(await connection(mode,body)).id;
      const row=await feed.findOneBy({...scope(mode),connection_id:source,row_id:item.id});
      if (!row || !sameAccount(row,c) || row.date!==item.date || Number(row.amount)!==item.amount || row.clearance_ref)
        changed();
      if (row.date<=ds.closed_through || row.date<ds.start || row.date<c.start || mode==='live' && row.date>today())
        invalid();
      if (fiscalYearAt({professional},row.date.slice(0,7))?.disabled)
        fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
      stored.push(row);
    }
    const rows=await allocatedRows(mode,stored);
    if (Math.sign(rows[0].amount)===Math.sign(rows[1].amount)) invalid();
    if (undo) {
      if (!rows.every(r=>r.allocations?.some(p=>p.offset && p.ref===ref))) changed();
      const result=await masters.delete({...key(mode),code:ref});
      if (result.affected!==1) changed();
    } else {
      const {allocatedAmount}=body;
      if (rows.some((r,i)=>r.clearanceRef || remaining(r)!==sides[i].remainingAmount)) changed();
      if (rows.some(r=>remaining(r)<allocatedAmount)) fail('مبلغ التوزيع يتجاوز المتبقي من حركة البنك أو السند.');
      const pair={ref,allocatedAmount,date:rows.map(r=>r.date).sort().at(-1),
        rows:rows.map(({id,date,amount,description},i)=>({id,date,amount,description,connectionId:stored[i].connection_id}))};
      await masters.insert({...key(mode),code:ref,payload:JSON.stringify(pair)});
    }
    await audit(mode,undo?'void':'bankOffset',actor,[ref,c.fxAccount || c.cashAccount,
      rows[0].id,rows[1].id,undo?reason:body.allocatedAmount].join(' · '));
    return {ref};
  }
  return {apply,save};
}
