import {compute,date,fail,monthEnd,today,txt} from './engine.mjs';
import {currencyPrecision} from '../public/base-currency.js';
import {bankConnections} from './bank-feed.mjs';
import {openBankFields,protectBankFields} from './bank-account-private.mjs';

const invalid=()=>fail('راجع بيانات الحساب المصرفي وصاحب الحساب.');
const stale=()=>fail('تغيّر الحساب المصرفي. حدّث الصفحة وأعد المحاولة.');
const duplicate=()=>fail('اسم الحساب مستخدم لدى هذا البنك.');
const used=()=>fail('الحساب مرتبط بحركات أو خدمات مصرفية. يمكنك تعطيله.');
const target=a=>a.fxAccount?'fx:'+a.fxAccount:'cash:'+a.cashAccount;
const normalize=s=>s.trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
const scopeOf=a=>a.isCompanyAccount?'company':a.partyType+':'+normalize(a.party);
const flag=(value,fallback=false)=>value===undefined?fallback:typeof value==='boolean'?value:invalid();
const clean=(value,max,required=false)=>{
  if (value==null && !required) return '';
  if (typeof value!=='string' || value.trim().length>max || required && !value.trim() ||
      /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value)) invalid();
  return value.trim();
};
const subRows=(items=[],parse)=>{
  if (!Array.isArray(items) || items.length>10 || items.some(i=>!i || typeof i!=='object' || Array.isArray(i))) invalid();
  return items.map(parse);
};

function information(row) {
  const swift=clean(row.swift,11).toUpperCase(),website=clean(row.website,254);
  if (swift && !/^[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?$/.test(swift)) invalid();
  if (website) {
    if (!URL.canParse(website)) invalid();
    const url=new URL(website);
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password) invalid();
  }
  const addresses=subRows(row.addresses,a=>({title:clean(a.title,160),address:clean(a.address,500,true)}));
  const contacts=subRows(row.contacts,c=>{
    const name=clean(c.name,160,true),phone=clean(c.phone,40),email=clean(c.email,254);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) invalid();
    return {name,phone,email};
  });
  return {accountName:clean(row.accountName,160,true),bank:clean(row.bank,160,true),
    accountType:clean(row.accountType,60),subtype:clean(row.subtype,60),
    branchCode:clean(row.branchCode,60),swift,website,addresses,contacts};
}

// Legacy cheque profiles are immutable posting evidence. Until their first
// edit they also act as version 1 of a directory account.
function legacy(e) {
  const {ref,date,accountType,subtype,accountTail,name:bank}=e;
  return {ref,date,version:1,bank,accountName:e.fxAccount || e.cashAccount,accountType,subtype,accountTail,
    isCompanyAccount:true,isCreditCard:false,disabled:false,isDefault:false,addresses:[],contacts:[],
    ...e.fxAccount?{fxAccount:e.fxAccount}:{cashAccount:e.cashAccount}};
}

export function bankAccountStore({db,tenant,datasetKey,load,latestMonth,insertEvent,cancelEvents,
  checkAll,bank,audit,partyKey}) {
  const masters=db.manager.getRepository('masters'),events=db.manager.getRepository('events');
  const key=(mode,code)=>({...datasetKey(mode),kind:'bankAccount',code});
  async function all(mode,data) {
    const accounts=new Map(data.events.filter(e=>e.type==='bank_profile' && !e.voided).map(e=>[e.ref,legacy(e)]));
    const saved=await masters.findBy({...datasetKey(mode),kind:'bankAccount'});
    for (const row of saved) accounts.set(row.code,JSON.parse(row.payload));
    return accounts;
  }
  const put=(mode,item)=>masters.upsert({...key(mode,item.ref),payload:JSON.stringify(item)},['tenant_id','mode','kind','code']);
  function project(item,ledger,connections) {
    const {privateFields,...publicRow}=item;
    const wallet=item.fxAccount && ledger.fx.accounts.find(a=>a.ref===item.fxAccount);
    const provider=item.isCompanyAccount && connections.find(c=>target(item)===target(c));
    return {...publicRow,linked:!!provider && !item.unlinked && !item.disabled,configured:!!provider,
      currency:wallet?.currency || ledger.baseCurrency,precision:wallet?.precision ?? currencyPrecision(ledger.baseCurrency)};
  }
  async function list(mode,data,ledger) {
    const connections=ledger.bankFeed.connections;
    const profiles=ledger.banking.profiles;
    const rows=await all(mode,data);
    const accounts=[];
    for (const item of rows.values()) {
      if (item.date>monthEnd(ledger.month)) continue;
      if (item.isCompanyAccount) {
        const profile=profiles.find(p=>p.ref===item.ref);
        if (!profile) continue;
        Object.assign(profile,{name:item.bank,accountType:item.accountType,subtype:item.subtype,accountTail:item.accountTail});
      }
      accounts.push(project(item,ledger,connections));
    }
    const disabled=new Set(accounts.filter(a=>a.disabled && a.isCompanyAccount).map(target));
    ledger.banking.eligible=ledger.banking.eligible.filter(p=>!disabled.has(target(p)));
    return {accounts:accounts.sort((a,b)=>Number(b.isDefault)-Number(a.isDefault) || b.date.localeCompare(a.date))};
  }
  async function details(mode,ref,version,password) {
    if (typeof ref!=='string' || !ref || !version) invalid();
    const saved=await masters.findOneBy(key(mode,ref));
    if (!saved) stale();
    const row=JSON.parse(saved.payload);
    if (String(row.version)!==String(version)) stale();
    if (password && (!row.hasStatementPassword || !row.isCompanyAccount || row.disabled)) invalid();
    const {statementPassword,iban,accountNumber}=openBankFields({tenant,mode,ref},row);
    return password?{statementPassword}:{iban,accountNumber};
  }
  function identify(mode,row,old,data,ledger) {
    const ref=clean(row.ref,80,true),day=date(row.date);
    if (!/^[^=+@-]/.test(ref)) invalid();
    const isCompanyAccount=flag(row.isCompanyAccount);
    if (old && (day!==old.date || isCompanyAccount!==old.isCompanyAccount)) invalid();
    if (!old && (day<data.start || day<=data.closedThrough || mode==='live' && day>today())) invalid();
    if (row.company && row.company!==data.name) invalid();
    const result={ref,date:day,isCompanyAccount,...information(row),
      disabled:flag(row.disabled),isDefault:flag(row.isDefault),isCreditCard:flag(row.isCreditCard)};
    if (result.disabled) result.isDefault=false;
    if (isCompanyAccount) {
      if (!!row.fxAccount===!!row.cashAccount || row.party || row.partyRef || row.partyType) invalid();
      if (row.fxAccount) {
        result.fxAccount=clean(row.fxAccount,80,true);
        if (!ledger.fx.accounts.some(w=>w.ref===result.fxAccount && day>=w.date)) invalid();
      } else {
        result.cashAccount=clean(row.cashAccount,30,true);
        const a=ledger.chartOfAccounts.find(a=>a.code===result.cashAccount);
        if (!a?.cash || a.isGroup || !old && (a.disabled || a.frozen ||
            a.code!=='111' && a.accountType && a.accountType!=='Bank')) invalid();
      }
      if (old && target(old)!==target(result)) invalid();
      result.lastIntegrationDate=row.lastIntegrationDate?date(row.lastIntegrationDate):'';
      if (result.lastIntegrationDate && (result.lastIntegrationDate<data.start ||
          mode==='live' && result.lastIntegrationDate>today())) invalid();
      result.unlinked=!!old?.unlinked;
    } else {
      if (row.cashAccount || row.fxAccount || row.lastIntegrationDate || row.statementPassword ||
          !['customer','supplier','employee'].includes(row.partyType)) invalid();
      result.partyType=row.partyType;
      result.partyRef=clean(row.partyRef,80);
      if (result.partyRef) {
        const invoice=ledger.invoices.find(i=>i.ref===result.partyRef);
        if (!invoice || (invoice.account==='212'?'employee':invoice.side==='ar'?'customer':'supplier')!==row.partyType) invalid();
        result.party=invoice.party;
      } else result.party=clean(row.party,160,true);
      result.partyKey=partyKey(mode,result.party);
    }
    return {...result,...protectBankFields({tenant,mode,ref},row,old),version:(old?.version ?? 0)+1};
  }
  async function validateDocument(mode,e,data) {
    const account=(await all(mode,data)).get(e.bankAccountRef);
    if (!account?.isCompanyAccount || account.disabled || account.date>e.date ||
        e.type==='bank_guarantee' && (account.cashAccount!==e.cashAccount || account.bank!==e.bank)) invalid();
  }
  async function remove(mode,item,data,actor,language,reason) {
    if (data.events.some(e=>e.bankAccountRef===item.ref)) used();
    if (item.isCompanyAccount) {
      const source=data.events.find(e=>e.type==='bank_profile' && e.ref===item.ref);
      if (!source || bankConnections(tenant,mode,data.baseCurrency).some(c=>target(c)===target(item))) used();
      const where={...datasetKey(mode),...item.fxAccount?{fx_account:item.fxAccount}:{cash_account:item.cashAccount}};
      if (await db.manager.getRepository('bank_feed').existsBy(where)) used();
      await cancelEvents(mode,data,[source],reason,actor,language);
      const checkpoints=await masters.findBy({...datasetKey(mode),kind:'bankBalance'});
      for (const b of checkpoints) if (target(JSON.parse(b.payload))===target(item))
        await masters.delete({...datasetKey(mode),kind:b.kind,code:b.code});
    }
    await masters.delete(key(mode,item.ref));
    await audit(mode,'bankAccount',actor,'delete · '+item.ref+' · '+reason);
  }
  async function change(mode,body,actor,language) {
    const {action}=body ?? {};
    const data=await load(mode),ledger=compute(data,latestMonth(data));
    const accounts=await all(mode,data);
    const records=action==='import'?body.rows:action==='save'?[body.account]:[body];
    if (!Array.isArray(records) || !records.length || records.length>100) invalid();
    const refs=new Set();
    for (const row of records) {
      const ref=clean(row?.ref,80,true);
      if (refs.has(ref)) invalid();
      refs.add(ref);
      const old=accounts.get(ref);
      if ((row.version ?? 0)!==(old?.version ?? 0) || action==='import' && old) stale();
      let item;
      if (action==='import' || action==='save') {
        if (!old && await events.existsBy({...datasetKey(mode),ref})) stale();
        item=identify(mode,row,old,data,ledger);
        for (const other of accounts.values()) {
          if (ref===other.ref) continue;
          if (item.isCompanyAccount && other.isCompanyAccount && target(item)===target(other))
            fail('للحساب النقدي بيانات مصرفية مسجلة بالفعل.');
          if (normalize(item.bank)===normalize(other.bank) && normalize(item.accountName)===normalize(other.accountName))
            duplicate();
        }
        if (item.isCompanyAccount && !old) {
          const {date,accountType,subtype,accountTail,bank:name}=item;
          await insertEvent(mode,{type:'bank_profile',date,ref,name,accountType,subtype,
            accountTail:/^\d{4}$/.test(accountTail)?accountTail:'',note:'',
            ...item.fxAccount?{fxAccount:item.fxAccount}:{cashAccount:item.cashAccount}},actor);
        }
      } else {
        if (!old) stale();
        if (action==='delete') {
          await remove(mode,old,data,actor,language,txt(row.reason,'سبب الإلغاء',500));
          return {ref,deleted:true};
        }
        item={...old,version:old.version+1};
        if (action==='default' && !old.disabled) item.isDefault=true;
        else if (action==='disable') {item.disabled=true;item.isDefault=false;}
        else if (action==='enable') item.disabled=false;
        else if (['link','unlink'].includes(action) && old.isCompanyAccount &&
            bankConnections(tenant,mode,data.baseCurrency).some(c=>target(old)===target(c))) {
          if (action==='unlink' && row.confirm!==true || action==='link' && old.disabled) invalid();
          item.unlinked=action==='unlink';
        } else invalid();
        if (item.isCompanyAccount) Object.assign(item,protectBankFields({tenant,mode,ref},{},old));
      }
      if (item.isDefault) for (const previous of accounts.values()) {
        if (previous.ref===ref || !previous.isDefault || scopeOf(previous)!==scopeOf(item)) continue;
        const reset={...previous,isDefault:false,version:previous.version+1};
        await put(mode,reset);
        accounts.set(previous.ref,reset);
        await audit(mode,'bankAccount',actor,'unset-default · '+previous.ref);
      }
      if (item.isCompanyAccount && (item.disabled || item.unlinked))
        await bank.stopAccountSchedules(mode,item,actor);
      await put(mode,item);
      accounts.set(ref,item);
      await audit(mode,'bankAccount',actor,action+' · '+ref+' · '+item.version);
    }
    if ([...refs].some(ref=>accounts.get(ref).isCompanyAccount)) await checkAll(mode,language);
    const [ref]=refs;
    return action==='import'?{count:refs.size}:{ref,version:accounts.get(ref).version};
  }
  return {list,change,details,validateDocument,remove};
}
