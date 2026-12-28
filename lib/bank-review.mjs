import {randomUUID} from 'node:crypto';
import {Raw} from 'typeorm';
import {date,fail,monthEnd,today} from './engine.mjs';
import {fiscalYearAt} from '../public/fiscal-year.js';

// Bank-confirmed balances are checkpoints, never journal entries. Retain a
// revision on deletion so a stale editor cannot resurrect a cleared value.
export function bankReviewStore({db,scope,audit,localAccount,ensureEnabled}) {
  const masters=db.manager.getRepository('masters');
  const datasets=db.manager.getRepository('datasets');
  const identity=c=>({...c.fxAccount?{fxAccount:c.fxAccount}:{cashAccount:c.cashAccount},
    currency:c.currency,precision:c.precision});
  const invalid=()=>fail('راجع رصيد كشف البنك وتاريخه وعملة الحساب.');
  async function balance(mode,body,actor) {
    const {amount,version}=body;
    const day=date(body.date);
    const {c,professional}=await localAccount(mode,body);
    await ensureEnabled(mode,c);
    if (body.currency!==c.currency || body.precision!==c.precision || !Number.isSafeInteger(version) || version<0 ||
        (amount!==null && !Number.isSafeInteger(amount))) invalid();
    const ds=await datasets.findOneByOrFail(scope(mode));
    if (day<ds.start || day<c.start || day<=ds.closed_through || (mode==='live' && day>today()) ||
        fiscalYearAt({professional},day.slice(0,7))?.disabled) invalid();
    const account=c.fxAccount?'fx:'+c.fxAccount:c.cashAccount;
    const code=JSON.stringify([day,account,c.currency,c.precision]);
    const key={...scope(mode),kind:'bankBalance',code};
    const old=await masters.findOneBy(key);
    const previous=old && JSON.parse(old.payload);
    if ((previous?.version ?? 0)!==version) fail('تغيّر رصيد كشف البنك. حدّث الصفحة وأعد المحاولة.');
    if (amount===null && previous?.amount==null) invalid();
    const payload={...identity(c),date:day,amount,version:version+1};
    await masters.upsert({...key,payload:JSON.stringify(payload)},['tenant_id','mode','kind','code']);
    const value=n=>n==null?'—':(n/10**c.precision).toFixed(c.precision);
    await audit(mode,'bankBalance',actor,[account,day,c.currency,value(previous?.amount),value(amount)].join(' · '));
    return payload;
  }

  // Store the row identifiers of each committed import, not the bank file,
  // connection credentials or a second copy of the provider transactions.
  async function record(mode,added,actor,skipped,memos) {
    if (!added.length) return;
    const first=added[0],days=added.map(row=>row.date).sort();
    const id=randomUUID();
    const item={id,actor,at:new Date().toISOString(),from:days[0],to:days.at(-1),
      ...first.fx_account?{fxAccount:first.fx_account}:{cashAccount:first.cash_account},
      currency:first.currency,precision:first.currency_precision,manual:first.connection_id==='statement',
      skipped,items:added.map(r=>({id:r.row_id,...memos?.get(r.description)?{memo:memos.get(r.description)}:{}}))};
    // Keep the covered interval in the key. Both SQLite and PostgreSQL can
    // skip the row-id lists of unrelated batches before loading the payload.
    const code=item.to+'/'+item.from+'/'+id;
    await masters.insert({...scope(mode),kind:'bankImport',code,payload:JSON.stringify(item)});
  }
  async function read(mode,month,rows) {
    const end=monthEnd(month);
    const where=[{...scope(mode),kind:'bankBalance'},{...scope(mode),kind:'bankReceipt'}];
    if (rows.length) {
      const first=rows.reduce((day,r)=>r.date<day?r.date:day,end);
      where.push({...scope(mode),kind:'bankImport',code:Raw(column=>
        `${column} >= :first AND substr(${column},12,10) <= :end`,{first,end})});
    }
    const stored=await masters.find({where,
      select:{kind:true,payload:true},order:{code:'ASC'}});
    const balances=[],imports=[],receipts=[];
    const index=new Map(rows.map(r=>[r.id,r]));
    for (const record of stored) {
      const data=JSON.parse(record.payload);
      if (record.kind==='bankReceipt') {
        if (data.date<=end) receipts.push(data);
        continue;
      }
      if (record.kind==='bankBalance') {
        if (data.date<=end) balances.push(data);
        continue;
      }
      const {items,...log}=data;
      let count=0;
      for (const {id,memo} of items) {
        const row=index.get(id);
        if (!row || row.cashAccount!==data.cashAccount || row.fxAccount!==data.fxAccount || !!row.manual!==data.manual) continue;
        if (memo) row.memo=memo;
        row.batch=log.id;
        count++;
      }
      if (count) imports.push({...log,count:items.length});
    }
    return {...balances.length && {balances},...receipts.length && {receipts},
      ...imports.length && {imports:imports.sort((a,b)=>b.at.localeCompare(a.at))}};
  }
  // Receipt bytes stay out of dashboard snapshots and are only returned by
  // the authenticated, farm-scoped download endpoint.
  async function attach(mode,files,result,day,actor) {
    if (files===undefined) return;
    const reject=()=>fail('أرفق حتى 4 ملفات PDF أو PNG أو JPEG بحجم إجمالي لا يتجاوز 512 كيلوبايت.');
    if (!Array.isArray(files) || files.length<1 || files.length>4) reject();
    let size=0;
    for (const file of files) {
      const {name,data}=file ?? {};
      if (typeof name!=='string' || !name.trim() || name.length>128 || /[\\/\p{Cc}\p{Cf}]/u.test(name) ||
          typeof data!=='string' || !data || data.length>700000) reject();
      const bytes=Buffer.from(data,'base64');
      size+=bytes.length;
      if (size>512*1024 || bytes.toString('base64')!==data) reject();
      const sig=bytes.subarray(0,8).toString('hex');
      if (!(/\.pdf$/i.test(name) && sig.startsWith('255044462d') ||
        /\.png$/i.test(name) && sig==='89504e470d0a1a0a' ||
        /\.jpe?g$/i.test(name) && sig.startsWith('ffd8ff'))) reject();
      const code=randomUUID();
      const meta={id:code,name,date:day,ref:result.ref,refs:result.refs,size:bytes.length};
      await masters.insert([{...scope(mode),kind:'bankReceipt',code,payload:JSON.stringify(meta)},
        {...scope(mode),kind:'bankFile',code,payload:JSON.stringify({data})}]);
    }
    await audit(mode,'bankReceipt',actor,result.ref+' · '+files.length);
  }
  async function attachment(mode,code) {
    const key={...scope(mode),code};
    const meta=code && await masters.findOneBy({...key,kind:'bankReceipt'});
    if (!meta) fail('المرفق غير متاح.');
    const {name}=JSON.parse(meta.payload);
    const file=await masters.findOneByOrFail({...key,kind:'bankFile'});
    return {name,data:JSON.parse(file.payload).data};
  }
  return {balance,record,read,attach,attachment};
}
