import {In} from 'typeorm';
import {compute,fail,today} from './engine.mjs';
import {fiscalYearAt} from '../public/fiscal-year.js';

const invalid=()=>fail('راجع بيان الحركة البنكية.');
const wrongParty=()=>fail('راجع ارتباط المستند والطرف وتاريخ الحركة.');
const columns=new Set(['id','date','amount','remainingAmount','currency','precision','manual',
  'cashAccount','fxAccount','version','reference','party','partyType','partyRef','comment']);
const clean=(value='',limit)=>{
  if (typeof value!=='string' || value.length>limit || /[\p{Cc}\p{Cf}\uFFFD]/u.test(value)) invalid();
  return value.trim();
};

// Statement references on local rows are also import identity keys. Keep
// corrections separate from both the provider payload and the original CSV.
export function bankTransactionStore({masters,scope,audit,load,latestMonth,changed}) {
  const code=r=>r.connection_id+':'+r.row_id;
  const key=(mode,r)=>({...scope(mode),kind:'bankTransaction',code:code(r)});

  async function read(mode,stored,rows) {
    const byCode=new Map(stored.map((r,i)=>[code(r),rows[i]]));
    const ids=[...byCode.keys()];
    for (let i=0;i<ids.length;i+=400) {
      const values=await masters.findBy({...scope(mode),kind:'bankTransaction',code:In(ids.slice(i,i+400))});
      for (const value of values) {
        const {reference,comment,party,partyType,partyRef,version}=JSON.parse(value.payload);
        Object.assign(byCode.get(value.code),{reference,comment,party,partyType,partyRef,version});
      }
    }
  }

  async function save(mode,body,stored,row,actor) {
    if (Object.keys(body).some(k=>!columns.has(k))) invalid();
    if (row.clearanceRef || row.date!==body.date || row.amount!==body.amount ||
        stored.currency!==body.currency || stored.currency_precision!==body.precision ||
        (row.remainingAmount ?? Math.abs(row.amount))!==body.remainingAmount) changed();
    const where=key(mode,stored);
    const current=await masters.findOneBy(where);
    const version=current?JSON.parse(current.payload).version:0;
    if (body.version!==version) changed();
    const data=await load(mode);
    if (row.date<data.start || row.date<=data.closedThrough || mode==='live' && row.date>today())
      fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
    if (fiscalYearAt(data,row.date.slice(0,7))?.disabled) fail('السنة المالية معطّلة. راجع تاريخ الحركة.');
    const reference=clean(body.reference,140),comment=clean(body.comment,250);
    const partyType=clean(body.partyType,10),partyRef=clean(body.partyRef,80);
    let party=clean(body.party,160);
    if (partyRef) {
      const invoice=compute(data,latestMonth(data)).invoices.find(i=>i.ref===partyRef);
      if (!invoice || partyType!==(invoice.account==='212'?'employee':invoice.side==='ar'?'customer':'supplier'))
        wrongParty();
      party=invoice.party;
    }
    if (!!party!==!!partyType || partyType && !['customer','supplier','employee','other'].includes(partyType))
      wrongParty();
    const saved={version:version+1,reference,comment,party,partyType,partyRef};
    await masters.upsert({...where,payload:JSON.stringify(saved)},['tenant_id','mode','kind','code']);
    await audit(mode,'bankTransaction',actor,[row.fxAccount || row.cashAccount,row.date,row.id,saved.version].join(' · '));
    return {id:row.id,version:saved.version};
  }
  return {read,save,remove:(mode,row)=>masters.delete(key(mode,row))};
}
