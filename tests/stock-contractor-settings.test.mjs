import assert from 'node:assert/strict';
import test from 'node:test';
import { stockCatalogue } from '../app/stock/_components/catalogue.js';
import { runMigrations } from '../lib/database.mjs';
import { currencyLocked } from '../public/base-currency.js';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture } from './fixtures/stock-api.mjs';

const defaults={supplier:'المقاول الشرقي',warehouse:'SILO',rate:'8.3125',leadDays:4};
const item='PART';
async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  await farm.api('items',{code:item,name:'منتج وسيط',group:'other',unit:'كجم'},201);
  const save=(version,values,status,as)=>farm.command('stock-item',item,version,values,status,as);
  const edit=async (changes,status=200)=>{
    const current=(await farm.state()).items.find(i=>i.code===item);
    return farm.api('items',{...current,originalCode:item,...changes},status);
  };
  return {...farm,save,edit};
}

test('يتحقق من أهلية مستودع المقاول وأجرة الوحدة ومهلة التوريد ويحفظ التصنيف السابق',async t=>{
  const {save,command,state,api}=await setup(t,'contract-validation');
  await command('stock-warehouse','GROUP',0,{name:'مجموعة العهد',isGroup:true});
  await command('stock-warehouse','REJECTED',0,{name:'المرفوضات',isRejected:true});
  await api('items',{code:'SERVICE',name:'خدمة',group:'other',unit:'كجم',isStockItem:false},201);
  await command('stock-item','SERVICE',0,{subcontract:defaults},400);
  for (const patch of [
    {supplier:' '},{supplier:'س\nص'},{supplier:13},{warehouse:'UNKNOWN'},{warehouse:'GROUP'},{warehouse:'REJECTED'},
    {currency:'USD'},{rate:-0.1},{rate:'2.11111'},{rate:null},{leadDays:3.5},{leadDays:-1},{leadDays:366},
  ]) await save(0,{subcontract:{...defaults,...patch}},400);
  for (const subcontract of ['yes',true,[],{}]) await save(0,{subcontract},400);
  await command('stock-brand','B',0,{name:'تغذية'});
  await save(0,{brand:'B'});
  const record=await save(1,{subcontract:{...defaults,supplier:'  '+defaults.supplier+'  ',leadDays:'4'}});
  assert.deepEqual(record.subcontract,{...defaults,currency:'SAR'});
  assert.equal(record.brand,'B');
  await save(1,{subcontract:null},409);
  const updated=await save(2,{brand:''});
  assert.deepEqual(updated.subcontract,record.subcontract);
  const free=await save(3,{subcontract:{supplier:'مقاول',warehouse:'SILO'}});
  assert.deepEqual(free.subcontract,{supplier:'مقاول',warehouse:'SILO',rate:'0',leadDays:0,currency:'SAR'});
  assert.equal((await state()).materialMoves.length,0);
});

test('يقتصر تعيين المقاول وعرض بياناته المالية على المالك والمحاسب حتى إلغاء الإسناد',async t=>{
  const {save,state,edit,staff}=await setup(t,'contract-access');
  await staff('warehouse');
  await staff('accountant');
  await save(0,{subcontract:defaults},403,'warehouse');
  const record=await save(0,{subcontract:defaults},200,'accountant');
  assert(currencyLocked({professional:[record]}));
  await edit({isStockItem:false},400);
  await edit({unit:'حبة'},400);
  const owner=await state(),warehouse=await state('warehouse');
  const lookup=s=>s.stockRecords.find(r=>r.kind==='stock-item' && r.code===item);
  assert.deepEqual(lookup(owner).subcontract,record.subcontract);
  assert.equal(lookup(warehouse).subcontract,undefined);
  assert(!JSON.stringify(warehouse).includes(defaults.supplier));
  const row=financial=>stockCatalogue(owner,financial).rows.find(r=>r.code===item);
  assert.deepEqual(row(true).subcontract,record.subcontract);
  assert.equal(row(false).subcontract,undefined);
  const cleared=await save(1,{subcontract:null});
  assert(!Object.hasOwn(cleared,'subcontract'));
  assert(!currencyLocked({professional:[cleared]}));
  assert.equal((await edit({isStockItem:false})).isStockItem,false);
});
