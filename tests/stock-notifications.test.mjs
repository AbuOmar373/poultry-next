import test from 'node:test';
import assert from 'node:assert/strict';
import { isolate } from './fixtures/isolate.mjs';
import { localMailbox } from './fixtures/smtp.mjs';
import { stockFixture,date,feed } from './fixtures/stock-api.mjs';
import { chromiumPath } from '../lib/renewal-export.mjs';
import { runMigrations } from '../lib/database.mjs';
import { withShipping } from '../lib/store.mjs';
import { runShippingNotifications as flush, notificationSettings } from '../lib/stock-notifications.mjs';

const tenant='stock-mail';
const sender={type:'supplier',name:'Supplier',street1:'Farm',city:'Riyadh',phone:'+966500000000',country:'SA'};
const address=(code,email)=>({...sender,type:'customer',name:'Client '+code,email,contact:'Name '+code});
const values=(code,email)=>({action:'submit',date,standalone:true,shipmentType:'documents',carrier:'Local',
  pickupParty:sender,deliveryParty:address(code,email),parcels:[{count:1,weight:1,length:20,width:20,height:5}]});
const notice={kind:'stock-trip',version:2,code:'TRIP',action:'preview'};
const save={noticeSubject:'{shipment} {status}',noticeBody:'{contact} · {shipment} · {status} · {driver} · {phone} · {vehicle} · {arrival}'};

async function fixture(t,auth) {
  const tx=await isolate(t);
  await runMigrations();
  for (const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASS','SMTP_FROM']) {
    const old=process.env[key];
    delete process.env[key];
    t.after(()=>{if (old===undefined) delete process.env[key]; else process.env[key]=old;});
  }
  const mailbox=await localMailbox(t,auth);
  const farm=await stockFixture(tenant);
  const ship=(code,email)=>farm.command('stock-shipment',code,0,values(code,email));
  const trip=(version,action,extra)=>farm.command('stock-trip','TRIP',version,{action,date,...extra});
  const dispatch=async refs=>{
    await trip(0,'submit',{driver:'Driver',vehicle:'CAR-21',driverPhone:'+966555000000',refs});
    await trip(1,'dispatch');
  };
  const settings=(version,fields,status)=>farm.command('stock-delivery-settings','settings',version,fields,status);
  const preview=(body=notice,status=201,role)=>farm.api('inventory/notifications',body,status,role);
  const send=(recipients,status,extra)=>preview({...notice,action:'send',confirm:true,recipients,...extra},status);
  const history=async ref=>(await farm.state()).stockRecords.find(r=>r.code===ref).notices;
  return {...farm,mailbox,ship,trip,dispatch,settings,preview,send,history,tx};
}

test('قوالب الشحن تستخدم الحقول المعروفة وتحمي عنوان البريد',()=>{
  assert.deepEqual(notificationSettings({},save),save);
  assert.throws(()=>notificationSettings({attachDeliveryNote:'yes'}));
  for (const values of [{noticeSubject:'test\r\nBcc: hidden@example.test'},{noticeSubject:'{password}'},
    {noticeBody:'{customer'},{noticeBody:'x'.repeat(2401)},{noticeBody:'{constructor}'},{autoNotify:'yes'}])
    assert.throws(()=>notificationSettings(values));
  assert.deepEqual(notificationSettings({noticeBody:'',autoNotify:false},{...save,autoNotify:true}),
    {noticeSubject:save.noticeSubject});
});

test('مراجعة المستلمين قبل الإرسال وعزل كل شحنة ومنع إرسال نسخة مكررة',async t=>{
  const {ship,dispatch,settings,mailbox,history,preview,send,staff,state}=await fixture(t);
  await staff('warehouse');
  await settings(0,save);
  await ship('A','first@example.test');
  await ship('B','second@example.test');
  await ship('C');
  await dispatch(['A','B','C']);
  await flush();
  assert.equal(mailbox.length,0);
  await preview(notice,403,'warehouse');
  await preview({...notice,version:1},409);
  const {available,items}=await preview();
  assert(available);
  assert.equal(items.length,3);
  assert.equal(items[0].event,'dispatch');
  assert.equal(items[0].email,'first@example.test');
  assert.match(items[0].text,/Name A · A .* Driver · \+966555000000 · CAR-21/);
  assert.equal(items[2].status,'missing');
  assert.equal(items[2].token,undefined);
  const contact={action:'recipient',kind:'stock-shipment',code:'C',version:1,email:'third@example.test',confirm:true};
  await preview(contact,403,'warehouse');
  await preview({...contact,code:'A'},400);
  await preview({...contact,email:'bad'},400);
  await preview({...contact,confirm:false},400);
  assert.deepEqual(await preview(contact),{version:2});
  await preview(contact,409);
  const updated=(await preview()).items[2];
  assert.equal(updated.email,'third@example.test');
  assert.equal(updated.status,'new');
  assert.equal(mailbox.length,0);
  const [first,second]=items.map(i=>i.token);
  await send([first],400,{confirm:false});
  await send([first,first],400);
  await send(['forged'],409);
  assert.deepEqual(await send([first]),{queued:1});
  assert.equal((await history('A'))[0].status,'queued');
  await send([first],409);
  await send([second]);
  await Promise.all([flush(),flush()]);
  assert.deepEqual(mailbox.map(m=>m.recipient).sort(),['first@example.test','second@example.test']);
  const firstMail=mailbox.find(m=>m.recipient==='first@example.test');
  assert.match(firstMail.text,/Name A · A/);
  assert.doesNotMatch(firstMail.text,/Name B|second@example\.test/);
  assert.equal((await history('TRIP')).length,2);
  assert.equal((await history('A'))[0].status,'sent');
  assert.equal((await preview()).items[0].token,undefined);
  const single=await preview({...notice,kind:'stock-shipment',code:'A',version:1});
  assert.equal(single.items[0].status,'sent');
  assert(!JSON.stringify(await state('warehouse')).includes('first@example.test'));
  assert(!JSON.stringify(await state()).includes(first));
});

test('تفعيل الإرسال الآلي عند الانطلاق وتأكيد كل محطة وإلغاء إرسال الإشعار إذا تغيّر القالب',async t=>{
  const {ship,trip,dispatch,settings,mailbox,history,preview,send}=await fixture(t);
  await settings(0,{...save,autoNotify:true});
  await ship('A','a@example.test');
  await ship('B','b@example.test');
  await flush();
  assert.equal(mailbox.length,0);
  await dispatch(['A','B']);
  await flush();
  assert.equal(mailbox.length,2);
  await trip(2,'deliverstop',{shipment:'B',deliveryTime:'11:00',receivedBy:'B'});
  await flush();
  assert.equal(mailbox.length,3);
  assert.equal(mailbox[2].recipient,'b@example.test');
  assert.equal((await history('B'))[0].event,'delivered');
  await trip(3,'deliverstop',{shipment:'A',deliveryTime:'12:00',receivedBy:'A'});
  await settings(1,{autoNotify:false,noticeBody:'New {shipment}'});
  await flush();
  assert.equal(mailbox.length,3);
  assert.equal((await history('A'))[0].status,'skipped');
  const {items}=await preview({...notice,version:4});
  assert.equal(items[0].text,'New A');
  await settings(2,{noticeBody:'Revised {shipment}'});
  await send([items[0].token],409,{version:4});
  assert.equal((await history('B')).length,2);
});

test('توقف البريد أو رفض المصادقة لا يُلغي الرحلة ويمكن إعادة محاولة الرسالة المرفوضة فقط',async t=>{
  const {ship,dispatch,settings,mailbox,history,preview,send}=await fixture(t,{user:'relay',password:'correct'});
  const host=process.env.SMTP_HOST;
  delete process.env.SMTP_HOST;
  await settings(0,{autoNotify:true});
  await ship('A','a@example.test');
  await dispatch(['A']);
  const offline=await preview();
  assert(!offline.available);
  assert.equal((await history('A'))[0].failure,'disabled');
  await send([offline.items[0].token],400);
  process.env.SMTP_HOST=host;
  process.env.SMTP_PASS='wrong-secret';
  await send([offline.items[0].token]);
  await flush();
  assert.equal(mailbox.length,0);
  const [rejected]=await history('TRIP');
  assert.equal(rejected.status,'failed');
  assert.equal(rejected.failure,'auth');
  assert(!JSON.stringify(rejected).includes('wrong-secret'));
  process.env.SMTP_PASS='correct';
  await send([offline.items[0].token],409);
  await send([(await preview()).items[0].token]);
  await flush();
  assert.equal(mailbox.length,1);
  assert.equal((await history('A'))[0].attempts,3);
});

test('لا تُرسل رسالة بعد إلغاء الشحنة أو تعليق المزرعة ولا يتبادل المستأجرون رموز المعاينة',async t=>{
  const {ship,command,send,preview,tx,history,mailbox}=await fixture(t);
  const request={kind:'stock-shipment',code:'A',version:1,action:'preview'};
  await ship('A','a@example.test');
  await ship('B','b@example.test');
  const other=await stockFixture('mail-other');
  await other.command('stock-shipment','A',0,values('A','a@example.test'));
  const token=(await preview(request)).items[0].token;
  await other.api('inventory/notifications',{...request,action:'send',recipients:[token],confirm:true},409);
  await send([token],201,{...request,action:'send'});
  await command('stock-shipment','A',1,{date,action:'cancel',reason:'مراجعة'});
  const second=(await preview({...request,code:'B'})).items[0].token;
  await send([second],201,{...request,code:'B',action:'send'});
  const toggle=active=>tx(db=>db.manager.getRepository('tenant_subscriptions').update({tenant_id:tenant},{active}));
  await toggle(0);
  await flush();
  assert.equal(mailbox.length,0);
  await toggle(1);
  await flush();
  assert.equal(mailbox.length,1);
  assert.equal(mailbox[0].recipient,'b@example.test');
  assert.equal((await history('A'))[0].status,'skipped');
});

test('يرتبط سند التسليم ببنود المستلم وحده وتبطل المعاينة عند تغيير إعداد المرفق',async t=>{
  const {settings,post,command,dispatch,preview,send,mailbox,history}=await fixture(t);
  await post({type:'purchase',ref:'PO',party:'المورد',...feed,qty:6,price:10});
  for (const ref of ['A','B']) {
    await post({type:'sale',ref,product:'item',...feed,qty:2,price:500,party:'Client '+ref});
    await command('stock-packing','PACK-'+ref,0,{ref,qty:ref==='A'?1.5:2,packages:1,note:'PRIVATE'});
    await command('stock-shipment',ref,0,{action:'submit',date,carrier:'Local',refs:['PACK-'+ref],
      pickupParty:sender,deliveryParty:address(ref,ref.toLowerCase()+'@example.test')});
  }
  await dispatch(['A','B']);
  const before=(await preview()).items[0];
  assert(!before.note);
  await settings(0,{attachDeliveryNote:true});
  await send([before.token],409);
  const [first,second]=(await preview()).items;
  assert.equal(first.note.items[0].qty,'1.5');
  assert.equal(second.note.items[0].qty,'2');
  assert.deepEqual(first.note.items.map(i=>i.code),['PACK-A']);
  assert.doesNotMatch(JSON.stringify(first.note),/PACK-B|Client B|PRIVATE|500/);
  await settings(1,{noticeBody:'{customer} · {items}'});
  const card=(await preview()).items[0];
  assert.match(card.text,/F01.* × 1.5/);
  assert(card.note);
  if (!await chromiumPath()) return t.skip('Chromium غير مثبّت');
  await send([card.token]);
  await flush();
  assert.equal(mailbox.length,1);
  assert.equal(mailbox[0].recipient,'a@example.test');
  assert.match(mailbox[0].text,/Client A/);
  assert.equal(mailbox[0].pdf?.subarray(0,5).toString(),'%PDF-');
  assert((await history('A'))[0].attached);
  assert.equal((await history('A'))[0].status,'sent');
});

test('إشعارات الناقل تتبع التغير الفعلي وتستبعد الاختبار والطلبات غير المحسومة',async t=>{
  const {ship,settings,history,mailbox,preview}=await fixture(t);
  await ship('A','a@example.test');
  await settings(0,{autoNotify:true});
  const update=(environment,trackingStatus,action='sync')=>withShipping(tenant,async (store,db)=>{
    // Simulate the verified provider snapshot; this test never contacts a carrier.
    const masters=db.manager.getRepository('masters');
    const key={tenant_id:tenant,mode:'live',kind:'professional',code:'stock-shipment:A'};
    const previous=JSON.parse((await masters.findOneByOrFail(key)).payload);
    const external={provider:'easypost',environment,status:'booked',shipmentId:'shp_'+environment,
      trackingStatus,tracking:'TRACK-101',trackingUrl:'https://track.easypost.com/a',
      estimatedDelivery:'2025-01-12T22:42:00.000Z'};
    const row={...previous,version:previous.version+1,external};
    await masters.update(key,{payload:JSON.stringify(row)});
    await store.notifications.record('live',row,action,'@shipping',previous);
  });
  await update('test','in_transit');
  const testNotice=await preview({kind:'stock-shipment',code:'A',version:2,action:'preview'});
  assert.equal(testNotice.items[0].status,'test');
  assert.equal(testNotice.items[0].token,undefined);
  await update('production','pre_transit','buy');
  await flush();
  assert.equal(mailbox.length,1);
  assert.match(mailbox[0].text,/TRACK-101/);
  assert.match(mailbox[0].text,/2025-01-12 22:42 UTC/);
  assert.match(mailbox[0].text,/جاهزة للشحن/);
  await update('production','pre_transit');
  await update('production','in_transit');
  await flush();
  assert.equal(mailbox.length,2);
  await update('production','in_transit');
  await update('production','error');
  await flush();
  assert.match(mailbox[2].text,/خطأ في التتبّع/);
  await update('production','cancelled');
  await flush();
  assert.match(mailbox[3].text,/ألغى الناقل التتبّع/);
  await update('production','delivered');
  await flush();
  assert.equal(mailbox.length,5);
  assert.doesNotMatch(mailbox[4].text,/2025-01-12/);
  assert.equal((await history('A')).length,5);
  assert.equal((await history('A'))[0].event,'delivered');
});
