import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { start, feed, stockFixture } from './fixtures/stock-api.mjs';
import { stockTrace } from '../public/stock-trace.js';

const batch = {item:'F01',manufactured:start,expiry:'2025-02-28'};
const purchase = {type:'purchase',ref:'PO',party:'المورد',...feed,qty:3,price:10};
const sale = {type:'sale',ref:'SO',party:'العميل',product:'item',...feed,qty:1,price:20};
const both = {hasBatchNo:true,hasSerialNo:true};
const one = [{batch:'LOT',serials:['A']}];
const trace = s=>stockTrace(s.stockRecords,s.materialMoves);
async function configure(farm,settings,status=200) {
  const item=(await farm.state()).items.find(i=>i.code===feed.item);
  return farm.api('items',{...item,originalCode:item.code,...settings},status);
}

test('اشتراط التتبع عند الترحيل',async t=>{
  await isolate(t);
  await t.test('مطابقة كل وحدة ومراقبة المخزن والتاريخ والإرجاع وإلغاء الحزم تلقائيًا',async()=>{
    const farm=await stockFixture('stock-mandatory');
    const {state,command,post,api}=farm;
    await configure(farm,both);
    await command('stock-batch','LOT',0,batch);
    await command('stock-batch','NEXT',0,batch);
    for (const tracking of [undefined,[],[{}],[{batch:'LOT'}],[{serials:'A B C'}],one,
      [{batch:'LOT',serials:'A B B'}],[{batch:'LOT',serials:'A B C',qty:2}],[{batch:'OTHER',serials:'A B C'}]])
      await post({...purchase,tracking},400);
    assert.equal((await state()).materialMoves.length,0);
    const tracking=[{batch:'LOT',serials:'A، B',qty:2},{batch:'NEXT',serials:'C',qty:1}];
    await post({...purchase,tracking});
    const before=await state();
    assert.equal((await post({...purchase,tracking})).alreadySaved,true);
    await post({...purchase,tracking:[{batch:'LOT',serials:'A B C'}]},400);
    assert.equal(trace(before).serials.get('C').batch,'NEXT');
    const bundle=before.stockRecords.find(r=>r.kind==='stock-bundle');
    assert.ok(bundle.posted);
    await command('stock-bundle',bundle.code,1,{action:'cancel',reason:'تعديل'},400);
    await configure(farm,{hasSerialNo:false},400);
    await post({...purchase,ref:'PO2',tracking},400);
    await post({...sale,date:'2025-03-01',tracking:one},400);
    await post({...sale,tracking:[{batch:'NEXT',serials:'A'}]},400);
    await post({type:'transfer',ref:'MOVE',...feed,to:'SILO',qty:1,tracking:one});
    await post({...sale,tracking:one},400);
    await post({...sale,location:'SILO',tracking:one});
    const back={type:'return_item',ref:'BACK',invoice:'SO',qty:1,note:'إرجاع'};
    await post(back,400);
    await post({...back,tracking:[{batch:'LOT',serials:'B'}]},400);
    await post({...back,tracking:one});
    assert.equal((await post({...back,tracking:one})).alreadySaved,true);
    assert.equal(trace(await state()).serials.get('A').location,'SILO');
    for (const ref of ['BACK','SO','MOVE','PO']) await api('void',{ref,reason:'تصحيح'});
    const after=await state();
    assert.equal(trace(after).serials.size,0);
    assert.ok(after.stockRecords.filter(r=>r.kind==='stock-bundle').every(r=>r.cancelled));
  });
  await t.test('تفعيل تتبع الدفعة وحدها يتطلب تغطية الاستلام القديم ويرفض ترحيل فاتورة جزئية',async()=>{
    const farm=await stockFixture('stock-batches');
    const {state,command,post}=farm;
    await post(purchase);
    await configure(farm,{hasBatchNo:true},400);
    await command('stock-batch','LOT',0,batch);
    await command('stock-bundle','OLD',0,{ref:'PO',qty:3,batch:'LOT'});
    await configure(farm,{hasBatchNo:true});
    const line={...feed,qty:0.5,price:2};
    const invoice={type:'purchase',ref:'NEW',party:'المورد',lines:[{...line,tracking:[{batch:'LOT'}]},line]};
    await post(invoice,400);
    assert.equal((await state()).stockRecords.filter(r=>r.ref==='NEW').length,0);
    invoice.lines[1]={...line,tracking:[{batch:'LOT'}]};
    await post(invoice);
    assert.equal(trace(await state()).batches.get('LOT').qty,4000);
    await command('stock-batch','OTHER',0,batch);
    await post({...purchase,ref:'PO2',tracking:[{batch:'OTHER'}]});
    await post({...sale,tracking:[{batch:'LOT'}]});
    const back={type:'return_item',ref:'RET',invoice:'SO',qty:0.5,note:'إرجاع'};
    await post({...back,tracking:[{batch:'OTHER'}]},400);
    await post({...back,tracking:[{batch:'LOT'}]});
    await farm.staff('worker');
    const worker=await state('worker');
    assert.equal(worker.stockRecords,undefined);
    assert.deepEqual(worker.consumptionBatches.find(b=>b.code==='LOT'),{code:'LOT',item:feed.item,expiry:batch.expiry});
  });
  await t.test('يتطلب الصنف المسلسل رقمًا لكل وحدة مخزون بعد التحويل',async()=>{
    const farm=await stockFixture('stock-serials');
    await configure(farm,{hasSerialNo:true,uoms:[{unit:'كيس',factor:'3'}]});
    await farm.post({...purchase,qty:1.5,tracking:[{serials:'A'}]},400);
    await farm.post({...purchase,qty:1,uom:'كيس',tracking:[{serials:'S1'}]},400);
    await farm.post({...purchase,qty:1,uom:'كيس',tracking:[{serials:'S1 S2 S3'}]});
    assert.equal(trace(await farm.state()).serials.size,3);
    const event={type:'sale',ref:'INV',date:'2025-01-15',party:sale.party,
      lines:[{...feed,product:'item',qty:1,price:8,tracking:[{serials:'S2'}]}]};
    const path='accounting/sales-draft';
    await farm.api(path,{action:'save',version:0,event},201);
    const draft=(await farm.state()).salesDrafts.find(d=>d.ref===event.ref);
    assert.equal(draft.lines[0].tracking[0].serials,'S2');
    await farm.api(path,{action:'submit',drafts:[{originalRef:draft.ref,version:draft.version}]});
    assert.equal(trace(await farm.state()).serials.get('S2').ref,event.ref);
  });
});
