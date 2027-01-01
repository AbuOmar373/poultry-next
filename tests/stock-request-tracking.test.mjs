import assert from 'node:assert/strict';
import test from 'node:test';
import { runMigrations } from '../lib/database.mjs';
import { isolate } from './fixtures/isolate.mjs';
import { stockFixture,feed,start,date } from './fixtures/stock-api.mjs';

async function setup(t,tenant) {
  await isolate(t);
  await runMigrations();
  const farm=await stockFixture(tenant);
  const {request,command,state,api}=farm;
  const link=async (id,ref,qty,extra={})=>{
    await request(id,0,{action:'submit',date,purpose:extra.to?'transfer':'purchase',lines:[{...feed,qty,...extra}]});
    const saved=await request(id,1,{action:'fulfill',ref});
    assert.equal(saved.status,'completed');
    return saved.lines[0].links[0];
  };
  const unlink=(id,ref)=>request(id,2,{action:'unlink',ref});
  const stored=async id=>(await state()).stockRecords.find(r=>r.kind==='stock-request' && r.code===id).lines[0].links[0];
  const batch=code=>command('stock-batch',code,0,{item:feed.item,manufactured:start});
  async function enable(serialized) {
    const item=(await state()).items.find(i=>i.code===feed.item);
    await api('items',{...item,originalCode:item.code,hasBatchNo:true,hasSerialNo:serialized});
  }
  return {...farm,link,unlink,stored,batch,enable};
}
const serials=link=>link.tracking.flatMap(row=>row.serials);
const purchase={type:'purchase',party:'المورد',ref:'PO'};

test('يعيد تخصيص الأرقام الشاغرة فقط بعد فك ربط طلب الشراء أو النقل دون تغيير حصة طلب آخر', async t=>{
  const {post,link,unlink,stored,batch,enable}=await setup(t,'request-serial-gaps');
  await enable(true);
  await batch('LOT');
  const material={...feed,qty:4,tracking:[{batch:'LOT',serials:'S1 S2 S3 S4'}]};
  await post({...purchase,...material,price:1});
  await post({type:'transfer',ref:'TX',to:'SILO',...material});
  for (const ref of ['PO','TX']) {
    const extra=ref==='TX'?{to:'SILO'}:{};
    assert.deepEqual(serials(await link(ref+'A',ref,1,extra)),['S1']);
    const middle=await link(ref+'B',ref,2,extra);
    assert.deepEqual(serials(middle),['S2','S3']);
    await unlink(ref+'A',ref);
    assert.deepEqual(serials(await link(ref+'C',ref,2,extra)),['S1','S4']);
    assert.deepEqual(await stored(ref+'B'),middle);
  }
});

test('يحترم المتبقي من الدفعات الكسرية ويفصل مستودعات بنود الفاتورة الواحدة',async t=>{
  const {post,link,unlink,stored,batch,enable}=await setup(t,'request-lot-gaps');
  await enable(false);
  for (const id of ['A','B','C']) await batch(id);
  const line=(batch,qty,location='MAIN')=>({...feed,location,qty,price:1,tracking:[{batch}]});
  await post({...purchase,lines:[line('A',1.75),line('B',1.25),line('C',2,'SILO')]});
  await link('FIRST','PO',1.25);
  const middle=await link('SECOND','PO',1);
  assert.deepEqual(middle.tracking,[{batch:'A',qty:'0.5',serials:[]},{batch:'B',qty:'0.5',serials:[]}]);
  await unlink('FIRST','PO');
  const next=await link('THIRD','PO',2);
  assert.deepEqual(next.tracking,[{batch:'A',qty:'1.25',serials:[]},{batch:'B',qty:'0.75',serials:[]}]);
  assert.deepEqual(await stored('SECOND'),middle);
  assert.deepEqual((await link('OTHER','PO',2,{location:'SILO'})).tracking,[{batch:'C',qty:'2',serials:[]}]);
});

test('يحافظ الربط على الأرقام المسجّلة عند إضافة حزمة يدوية متأخرة ويمنع إلغائها قبل فك التخصيص',async t=>{
  const {post,link,unlink,stored,command}=await setup(t,'request-manual-bundles');
  await post({...purchase,...feed,qty:4,price:1,tracking:[{qty:2,serials:'X Y'}]});
  const first=await link('FIRST','PO',1);
  assert.deepEqual(serials(first),['X']);
  const assign=(id,serials)=>command('stock-bundle',id,0,{ref:'PO',qty:1,serials});
  const cancel=(id,status)=>command('stock-bundle',id,1,{action:'cancel',reason:'تصحيح'},status);
  // Sort before the automatic SBB bundle, then free a hole in the middle.
  await assign('A','Z');
  await assign('B','W');
  const second=await link('SECOND','PO',1);
  assert.deepEqual(serials(second),['Z']);
  await cancel('B');
  await cancel('A',400);
  assert.deepEqual(await stored('FIRST'),first);
  assert.deepEqual(await stored('SECOND'),second);
  await unlink('SECOND','PO');
  await cancel('A');
  assert.deepEqual(serials(await link('THIRD','PO',1)),['Y']);
});

test('يراعي الروابط الأقدم من تسجيل التتبع اليدوي عند توزيع أرقام الحركة لاحقًا',async t=>{
  const {post,link,unlink,stored,command}=await setup(t,'request-older-links');
  await post({...purchase,...feed,qty:3,price:1});
  assert.equal((await link('EARLY','PO',1)).tracking,undefined);
  await command('stock-bundle','A',0,{ref:'PO',qty:3,serials:'L1 L2 L3'});
  const second=await link('SECOND','PO',1);
  assert.deepEqual(serials(second),['L2']);
  await unlink('EARLY','PO');
  assert.deepEqual(serials(await link('THIRD','PO',2)),['L1','L3']);
  assert.deepEqual(await stored('SECOND'),second);
});
