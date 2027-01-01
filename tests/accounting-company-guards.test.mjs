import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { enforceCompanyGuards } from '../lib/company-guards.mjs';

const date = '2025-01-02';
const frozen = /تجميد الحسابات/;
const limit = /حد الائتمان/;

test('المهام المجدولة لا تستثنى من التجميد ولا يؤثر اختلاف ترجمة البيان على مقارنة القيد', () => {
  const company = {kind:'company', frozenThrough:date};
  const data = {professional:[company]};
  const entry = {date, ref:'A', lines:[{account:'111',debit:500,credit:0}]};
  const check = (journal,role) => enforceCompanyGuards(data, {journal}, () => ({journal:[entry]}), undefined, [], role);
  assert.throws(() => check([]), frozen);
  assert.throws(() => check([], 'owner'), frozen);
  check([{...entry,desc:'ترجمة'}]);
  company.frozenRole='accountant';
  assert.throws(() => check([]), frozen);
  check([], 'accountant');
});

test('حد الائتمان يميز أسماء الأطراف قبل الترجمة ويجمع القيم بالعملة الأساسية', () => {
  const a = {side:'ar', party:'العميل', ref:'A', balance:1800};
  const b = {...a, ref:'B', balance:1999, foreign:{balance:99000}};
  const ledger = {invoices:[a,b],collections:{advances:[]}};
  const data = {professional:[{kind:'company',creditLimit:2000}],
    events:[{type:'sale',ref:'B'}],partyKeys:new Map([['A','first'],['B','second']])};
  const check=()=>enforceCompanyGuards(data,ledger,null,new Set(['B']),[],'owner');
  check();
  data.partyKeys.set('A','second');
  assert.throws(check,limit);
  ledger.collections.advances.push({key:'second',side:'ar',balance:1799});
  check();
});

test('تجميد التاريخ واعتماد المبيعات بحد ائتماني مع التحصيل الفوري والدفعات المقدمة', async t => {
  await isolate(t);
  const { handle } = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const tenant='company-checks',password='Temporary-owner-123';
  async function api(cookie, path, body, status=200) {
    const response=await handle(new Request(origin+'/api/'+path,{
      method:body?'POST':'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result=await response.json();
    assert.equal(response.status,status,path+' '+(result.error || ''));
    return response.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const owner=await api('','register',{tenant,username:'owner',password,name:'المالك',
    farmName:'المزرعة',email:tenant+'@example.test'},201);
  await api(owner,'settings',{start:'2025-01-01',name:'المزرعة'});
  await api(owner,'users',{role:'accountant',username:'books',name:'المحاسب',password},201);
  const accountant=await api('','login',{tenant,username:'books',password});
  const configure=(version,values)=>api(owner,'accounting/professional',{
    kind:'company',code:'company',version,values:{name:'المزرعة',abbr:'HQ',...values},
  });
  const post=(event,status=201,user=owner)=>api(user,'event',{event:{date,...event}},status);
  const state=()=>api(owner,'state?month=2025-01');
  const capital={ref:'C',type:'capital',amount:'10'};
  await post(capital);
  await configure(0,{frozenThrough:date});
  const old=(await state()).documentEdits.C;
  if (old) assert.match((await api(owner,'audit/edit',{ref:'C',version:old.version,
    changes:{date:'2025-01-04'},reason:'تعديل'},403)).error,frozen);
  const cancel={ref:'C',reason:'تصحيح'};
  assert.match((await api(owner,'void',cancel,403)).error,frozen);
  assert.match((await post({...capital,ref:'B'},403,accountant)).error,frozen);
  await post({...capital,ref:'D',date:'2025-01-03'});
  assert.equal((await state()).balances['111'],2000);
  await configure(1,{frozenThrough:date,frozenRole:'accountant'});
  assert.match((await post({...capital,ref:'B'},403)).error,frozen);
  await post({...capital,ref:'B'},201,accountant);
  await api(accountant,'void',cancel);
  await configure(2,{frozenThrough:'',frozenRole:'',creditLimit:'10'});
  const stock={item:'F01',location:'MAIN'};
  await post({...stock,type:'purchase',ref:'P',qty:'20',price:'2',party:'المورد'});
  const sale = (ref,price,party='العميل')=>({ref,date,type:'sale',party,lines:[{...stock,product:'item',qty:'1',price}]});
  await post(sale('S','10'));
  assert.match((await post(sale('BILL','0.01'),400)).error,limit);
  await post(sale('OTHER','10','عميل آخر'));
  assert.match((await post({type:'debit_note',ref:'NOTE',invoice:'S',amount:'1',lineNo:1,note:'رسوم'},400)).error,limit);
  await post({type:'advance',ref:'ADV',direction:'ar',party:'العميل',amount:'3',cashAccount:'111'});
  await post(sale('NEXT','3'));
  const pay=(amount,status)=>api(owner,'accounting/sales-draft',{action:'submit',version:0,
    event:sale('CASH','25'),payment:{cashAccount:'111',amount}},status);
  const before=await state();
  assert.match((await pay(24.99,400)).error,limit);
  const rejected=await state();
  for (const key of ['inventory','balances','events']) assert.deepEqual(rejected[key],before[key]);
  await pay(25,201);
  const final=await state();
  assert.equal(final.invoices.find(b=>b.ref==='CASH').balance,0);
  assert.equal(final.balances['112'],2300);
});
