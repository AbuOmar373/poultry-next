import assert from 'node:assert/strict';
import { isolate } from './isolate.mjs';

const tenant = 'wallet-bank';
const account = {tenant,mode:'live',provider:'plaid',clientId:'private-client',clientSecret:'private-secret',
  accessToken:'private-access',accountId:'private-dollar-account',fxAccount:'111',currency:'USD',precision:2};
const otherWallet = {...account,accountId:'private-account-b',fxAccount:'DOLLAR-B'};
const cash = {...account,accountId:'private-riyal-account',cashAccount:'111',fxAccount:undefined,currency:undefined,precision:undefined};
const period = {fxAccount:account.fxAccount,from:'2024-03-01',to:'2024-03-31'};
const day = '2024-03-05', due = '2024-03-06', later = '2024-03-07';
const sync = 'accounting/bank-sync?mode=live', match = 'accounting/bank-match?mode=live';
const auto = 'accounting/bank-auto?mode=live', statePath = 'state?month=2024-03&mode=live';

async function setup(t) {
  await isolate(t);
  const previous = process.env.FARM_BANK_CONNECTIONS;
  t.after(() => {
    if (previous === undefined) delete process.env.FARM_BANK_CONNECTIONS;
    else process.env.FARM_BANK_CONNECTIONS = previous;
  });
  const configure = (...rows) => { process.env.FARM_BANK_CONNECTIONS = JSON.stringify(rows); };
  configure(account,otherWallet,cash);
  const {handle} = await import('../../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const api = async (cookie,path,body,status=200) => {
    const response = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const json = await response.json();
    assert.equal(response.status,status,path+' '+(body?.event?.ref ?? '')+' '+(json.error ?? ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? json;
  };
  const bank = {rows:[],requests:0};
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    bank.requests++;
    assert.equal(url,'https://production.plaid.com/transactions/get');
    const request = JSON.parse(init.body);
    assert.deepEqual(request.options.account_ids,[account.accountId]);
    assert.equal(request.access_token,account.accessToken);
    await bank.onRead?.();
    const transactions = bank.rows.filter(r => r.date >= request.start_date && r.date <= request.end_date);
    return Response.json({transactions,total_transactions:transactions.length});
  });
  const credentials = {username:'owner',password:'Temporary-owner-123'};
  const register = tenant => api('','register',{...credentials,tenant,email:tenant+'@example.test',farmName:tenant,name:'مالك'},201);
  const owner = await register(tenant), other = await register('wallet-other');
  await api(owner,'users',{role:'worker',name:'عامل',username:'worker',password:'Temporary-worker-123'},201);
  const worker = await api('','login',{tenant,username:'worker',password:'Temporary-worker-123'});
  await api(owner,'settings?mode=live',{start:period.from,name:'اختبار'});
  await api(other,'settings?mode=live',{start:period.from,name:'مزرعة أخرى'});
  await api(other,'event?mode=live',{event:{type:'fx_account',ref:'111',date:day,
    fxName:'Other tenant wallet',currency:'USD',precision:2}},201);
  const state = () => api(owner,statePath);
  const post = (path,body,status=201) => api(owner,path,body,status);
  const add = (type,ref,values) => post('event?mode=live',{event:{date:day,type,ref,...values}});
  const undo = (ref,status=200) => post('void?mode=live',{ref,reason:'تصحيح'},status);
  return {owner,other,worker,api,post,state,add,undo,bank,configure,
    login:()=>api('','login',{tenant,...credentials})};
}

// Input here uses the wallet sign. Plaid expresses positive payments as debits.
const entry = (name,amount,date=day) => ({name,date,amount:-amount,account_id:account.accountId,
  pending:false,transaction_id:'private-id-'+encodeURIComponent(name),iso_currency_code:account.currency});
const bankRow = (state,description) => state.bankFeed.rows.find(r=>r.description === description);
const leg = (state,ref) => state.fx.movements.find(row=>row.ref === ref);

export { tenant, account, otherWallet, cash, period, day, due, later, sync, match, auto, statePath, setup, entry, bankRow, leg };
