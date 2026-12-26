import assert from 'node:assert/strict';
import test from 'node:test';
import { isolate } from './fixtures/isolate.mjs';

test('تعديل الشجرة يعزل المزارع ويحفظ روابط القيود ويحمي المجموعات والحسابات المجمّدة', async t => {
  await isolate(t);
  const {handle} = await import('../lib/server.mjs');
  const origin = 'http://localhost:3000';
  const date = '2025-03-01';
  let cookie = '';
  async function api(path,body,status=200) {
    const res = await handle(new Request(origin+'/api/'+path,{
      method:body ? 'POST' : 'GET',body:JSON.stringify(body),
      headers:{Cookie:cookie,Origin:origin,'Content-Type':'application/json'},
    }));
    const result = await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(result).slice(0,260));
    return res.headers.get('set-cookie')?.split(';')[0] ?? result;
  }
  const create = (value,status=201) => api('master',{kind:'account',value},status);
  const edit = ({code,version=0},value,status=200) =>
    api('master',{kind:'account',originalCode:code,value:{...value,version}},status);
  const state = () => api('state?month=2025-03');
  const post = (type,ref,values,status=201) => api('event',{event:{type,date,ref,...values}},status);
  cookie = await api('register',{tenant:'chart',farmName:'بيّاض',username:'owner',
    name:'مدير',email:'chart@example.test',password:'Temporary-owner-123'},201);
  await api('settings',{name:'بيّاض',start:date});
  let parent = await create({name:'المصروفات التشغيلية',number:'590',group:'expense',isGroup:true});
  assert.equal(parent.code,'590');
  const child = await create({name:'تشغيل',group:'expense',isGroup:true,parent:parent.code});
  assert.match(child.code,/^\d+$/);
  await edit(parent,{parent:child.code},400);
  await edit(parent,{parent:parent.code},400);
  await edit(parent,{isGroup:false},400);
  await edit(parent,{remove:true},400);
  await edit(parent,{group:'asset'},400);
  const basic = {name:'نقل',number:'595',group:'expense',parent:child.code};
  let expense = await create(basic);
  await edit(expense,{code:'992'},400);
  await edit(expense,{number:'590'},400);
  await edit(expense,{category:'missing',name:'خاطئ'},400);
  assert.equal((await state()).accounts['595'][0],basic.name);
  const converting = await create({...basic,number:'TMP-1',name:'مجموعة فرعية'});
  const group = await edit(converting,{isGroup:true});
  assert.equal(group.manual,false);
  const leaf = await edit(group,{isGroup:false});
  assert.equal(leaf.manual,true);
  await edit(leaf,{remove:true});
  assert.ok(!(await state()).accounts[leaf.code]);
  await edit(leaf,{remove:true},409);
  await api('accounting/professional',{kind:'account-category',code:'TRAVEL',version:0,
    values:{group:'expense',name:'مصروفات انتقال',accounts:[]}});
  expense = await edit(expense,{category:'TRAVEL',includeInGross:true});
  const travel = async () => (await state()).professional.find(r => r.code === 'TRAVEL');
  assert.deepEqual((await travel()).accounts,['595']);
  await edit(expense,{remove:true},400);
  expense = await edit(expense,{category:''});
  assert.deepEqual((await travel()).accounts,[]);
  const lines = [{account:'595',debit:'12'},{account:'406',credit:'12'}];
  await post('journal','J1',{lines,note:'نقل'});
  await edit(expense,{remove:true},400);
  await edit(expense,{isGroup:true},400);
  await edit(expense,{balanceMustBe:'Credit'},400);
  const renamed = await edit(expense,{name:'نقل الطيور',number:'597',parent:parent.code,balanceMustBe:'Debit'});
  await edit(expense,{name:'قديم'},409);
  await create({...basic,number:'597'},400);
  await api('accounting/import',{kind:'account',rows:[{name:'آخر',code:'597',group:'income'}]},400);
  const copy = await state();
  assert.equal(copy.accounts['595'][0],renamed.name);
  assert.equal(copy.balances['595'],1200);
  assert.equal(copy.journal.find(r => r.ref === 'J1').lines[0].account,'595');
  await post('journal','OVER',{note:'تجاوز',lines:[{account:'595',credit:'15'},{account:'406',debit:'15'}]},400);
  parent = await edit(parent,{frozen:true});
  await post('journal','J2',{lines,note:'بعد التجميد'},400);
  await api('void',{ref:'J1',reason:'تصحيح'},400);
  assert.equal((await state()).balances['595'],1200);
  await post('capital','CAP1',{amount:'5'});
  parent = await edit(parent,{frozen:false});
  await post('journal','J2',{lines,note:'بعد التجميد'});
  const disabled = await edit(renamed,{disabled:true});
  await post('journal','J3',{lines,note:'تعطيل'},400);
  await edit(disabled,{disabled:false});
  await edit({code:'111'},{remove:true},400);
  await edit({code:'111'},{disabled:true},400);
  await edit({code:'111'},{cash:false},400);
  const builtin = await edit({code:'111'},{name:'صندوق المزرعة',number:'CASH-1',frozen:true});
  await post('capital','CAP2',{amount:'5'},400);
  const snapshot = await state();
  assert.equal(snapshot.accounts['111'][0],builtin.name);
  assert.equal(snapshot.chartOfAccounts.filter(a => a.code === '111').length,1);
  assert.equal(snapshot.balances['111'],500);
  assert.equal(snapshot.chartOfAccounts.find(a => a.code === '111').builtIn,true);
  assert.notEqual((await api('state?mode=demo')).accounts['111'][0],builtin.name);
  await edit(builtin,{frozen:false});
  await post('capital','CAP2',{amount:'5'});
  const bank = await create({name:'بنك',group:'asset',accountType:'Bank'});
  assert.equal(bank.cash,true);
  await edit(bank,{isGroup:true},400);
  await edit(bank,{taxRate:'101',accountType:'Tax'},400);
  await api('accounting/bank-statement',{cashAccount:bank.code,currency:'SAR',precision:2,
    rows:[{reference:'UNMATCHED',date,amount:1200}]},201);
  await edit(bank,{remove:true},400);
  const assets = await create({name:'أصول تشغيلية',group:'asset',isGroup:true});
  await edit({code:'111',version:2},{parent:assets.code});
  await edit(assets,{disabled:true},400);
  const tax = await create({name:'ضريبة',group:'liability',accountType:'Tax',taxRate:'15'});
  assert.equal(tax.taxRate,'15.00');
  await edit(tax,{accountType:'Cash'},400);
  await edit(tax,{accountType:'Forged'},400);
});
