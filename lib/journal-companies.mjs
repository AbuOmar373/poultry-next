import {randomUUID} from 'node:crypto';
import {chart,date,fail,scale,today,txt} from './engine.mjs';
import {canAccessFarm} from './subscriptions.mjs';
import {toHalalas} from '../public/invoice-currency.js';

const permission = 'journalGrant', link = 'journalPair';
const invalid = ()=>fail('راجع تفويض القيود بين الشركتين والحسابين والحد اليومي.');
const denied = ()=>fail('تعذر إنشاء القيد المقابل. راجع التفويض والعملة والفترة والحد اليومي مع الشركة المستقبلة.');
const linked = ()=>fail('القيد مرتبط بشركة أخرى. على مالك الشركة المستقبلة إلغاء القيد المقابل أولًا.');
function amount(value,digits) {
  const number=String(value).padStart(digits+1,'0');
  return number.slice(0,-digits)+'.'+number.slice(-digits);
}

export function companyJournals({db,tenant,tenantCode,sessionRole,datasetKey,masters,audit,load,peer}) {
  const key = (mode,kind,code,id=tenant)=>({tenant_id:id,mode,kind,code});
  const get = async where=>{
    const record = await masters.findOneBy(where);
    return record && JSON.parse(record.payload);
  };
  const put = (where,value)=>masters.upsert({...where,payload:JSON.stringify(value)},['tenant_id','mode','kind','code']);
  async function lock(id) {
    // The current request already holds the sender's tenant lock. Do not
    // wait for a transaction moving in the opposite direction on PostgreSQL.
    if (db.pg) {
      const [row]=await db.manager.query('SELECT pg_try_advisory_xact_lock(hashtext(current_schema()::text),hashtext($1)) AS locked',[id]);
      if (!row.locked) fail('الشركة المقابلة مشغولة. أعد المحاولة بعد قليل.');
    }
  }
  async function status(mode,data) {
    const records=async kind=>(await masters.find({where:{...datasetKey(mode),kind}})).map(r=>JSON.parse(r.payload));
    // A stopped rule is still an audit record. Do not offer to resume it
    // while its source is cancelled or has a posted reversal.
    const rules=await records('journalRepeat');
    const sources=new Set(rules.map(r=>r.source));
    const active=new Set();
    for (const e of rules.length ? (data ?? await load(mode)).events : []) {
      if (e.type==='journal' && sources.has(e.ref)) active.add(e.ref);
      if (e.type==='reverse_journal') sources.delete(e.journalRef);
    }
    // An origin sees only grants explicitly addressed to its own tenant,
    // never the recipient's accounts, balances, limits or other companies.
    const targets=[];
    for (const row of await masters.find({where:{mode,kind:permission,code:tenant}})) {
      const grant=JSON.parse(row.payload);
      if (grant.enabled && grant.expires>=today())
        targets.push({id:row.tenant_id,label:grant.label,currency:grant.currency,version:grant.version});
    }
    return {targets,pairs:await records(link),repeats:rules.filter(r=>active.has(r.source) && sources.has(r.source)),
      ...(sessionRole==='owner' && {grants:await records(permission)})};
  }
  async function grant(mode,body,actor) {
    if (sessionRole!=='owner') fail('ليست لديك صلاحية لهذه العملية');
    const sender=tenantCode(body.sender);
    if (sender===tenant || typeof body.enabled!=='boolean') invalid();
    const where=key(mode,permission,sender);
    const old=await get(where);
    if ((old?.version ?? 0)!==body.version) return null;
    let rule;
    if (!body.enabled) {
      if (!old?.enabled) invalid();
      rule={...old,enabled:false};
    } else {
      if (!await db.manager.getRepository('tenants').existsBy({id:sender})) invalid();
      const data=await load(mode);
      const {debit,credit,rateRef}=body;
      const allowed=new Set(chart(data.customAccounts).filter(a=>a.manual && !a.disabled && !a.isGroup && !a.frozen).map(a=>a.code));
      const expires=date(body.expires);
      const limit=scale(body.limit,data.basePrecision,'المبلغ',false,Number.MAX_SAFE_INTEGER);
      if (!allowed.has(debit) || !allowed.has(credit) || debit===credit || expires<today() ||
          rateRef && !data.events.some(e=>e.type==='fx_rate' && e.ref===rateRef)) invalid();
      rule={enabled:true,sender,debit,credit,limit,expires,currency:data.baseCurrency,rateRef:rateRef || '',
        label:data.professional.find(r=>r.kind==='company')?.name || data.name};
    }
    const {time,id}=await audit(mode,'master',actor,'journalGrant '+JSON.stringify(rule));
    const value={...rule,version:Number(id),modified:time};
    await put(where,value);
    return value;
  }
  const pairFor = (mode,ref)=>get(key(mode,link,ref));
  async function pair(mode,body,actor,language) {
    const target=tenantCode(body.target);
    const ref=txt(body.originalRef,'رقم المستند',80);
    if (target===tenant) invalid();
    const prior=await pairFor(mode,ref);
    if (prior) {
      if (prior.direction==='sent' && prior.company===target) return prior;
      linked();
    }
    const source=await load(mode);
    const entry=source.journalEntries.find(e=>e.ref===ref);
    if (entry?.voucherType!=='intercompany' || !source.events.some(e=>e.type==='journal' && e.ref===ref) ||
        source.events.some(e=>e.journalRef===ref)) invalid();
    const where=key(mode,permission,tenant,target);
    if (!(await get(where))?.enabled) denied();
    await lock(target);
    const rule=await get(where);
    if (!rule?.enabled || rule.version!==body.grantVersion || rule.expires<today() || entry.date>rule.expires ||
        !canAccessFarm(await db.manager.getRepository('tenant_subscriptions').findOneBy({tenant_id:target}))) denied();
    const other=peer(target);
    const data=await other.load(mode);
    if (data.baseCurrency!==rule.currency) denied();
    const foreign=source.baseCurrency!==data.baseCurrency;
    const rate=rule.rateRef && data.events.find(e=>e.type==='fx_rate' && e.ref===rule.rateRef);
    if (foreign ? (!rate || rate.currency!==source.baseCurrency || rate.date>entry.date) : !!rule.rateRef) denied();
    const total=entry.lines.reduce((sum,line)=>sum+scale(line.baseDebit,source.basePrecision,'المبلغ',true,Number.MAX_SAFE_INTEGER),0);
    if (!Number.isSafeInteger(total) || !total) invalid();
    const equivalent=foreign ? toHalalas(total,source.basePrecision,scale(rate.fxRate,6,'سعر الصرف',false),data.basePrecision) : total;
    const sent=(await masters.find({where:{...datasetKey(mode),kind:link}})).map(r=>JSON.parse(r.payload))
      .filter(r=>r.company===target && r.direction==='sent' && r.date===entry.date);
    if (!equivalent || sent.reduce((sum,r)=>sum+r.equivalent,equivalent)>rule.limit) denied();
    const number='IC-'+randomUUID();
    const value=amount(total,source.basePrecision);
    const event={type:'journal',ref:number,date:entry.date,voucherType:'intercompany',
      note:'IC · '+tenant+' · '+ref,lines:[{account:rule.debit,debit:value,rateRef:rule.rateRef},
        {account:rule.credit,credit:value,rateRef:rule.rateRef}]};
    // Route the counterpart through the destination's regular fiscal, rate,
    // balance and budget checks, within this same database transaction.
    try {
      await other.journalEntry(mode,{action:'submit',event,version:0},'@intercompany',language);
    } catch { denied(); }
    const common={date:entry.date,currency:rule.currency,equivalent,originCurrency:source.baseCurrency,total,grantVersion:rule.version};
    const outbound={...common,ref,company:target,otherRef:number,direction:'sent'};
    const inbound={...common,ref:number,company:tenant,otherRef:ref,direction:'received'};
    await put(key(mode,link,ref),outbound);
    await put(key(mode,link,number,target),inbound);
    await audit(mode,'master',actor,'journalPair '+JSON.stringify(outbound));
    return outbound;
  }
  async function guard(mode,ref,cancel=false) {
    const pair=await pairFor(mode,ref);
    if (!pair) return;
    if (!cancel || pair.direction!=='received' || sessionRole!=='owner') linked();
    // Cancellation is local to the recipient. Release only the reciprocal
    // pointer, never cancel or modify the other company's ledger.
    await lock(pair.company);
    const other=key(mode,link,pair.otherRef,pair.company);
    const outgoing=await get(other);
    if (outgoing?.company!==tenant || outgoing.otherRef!==ref) linked();
    await masters.delete(other);
    await masters.delete(key(mode,link,ref));
    await audit(mode,'master','@intercompany','unlink '+JSON.stringify(pair));
    await db.manager.getRepository('audit').insert({tenant_id:pair.company,mode,actor:'@intercompany',
      action:'master',time:new Date().toISOString(),detail:'unlink '+JSON.stringify(outgoing)});
  }
  return {status,grant,pair,guard};
}
