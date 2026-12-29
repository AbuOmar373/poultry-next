import assert from 'node:assert/strict';
import test from 'node:test';
import {chequeScanKey,validChequeImage} from '../app/accounts/_components/banking/cheque-scan.js';

function context(tenant='farm',username='user',mode='live') {
  return {tenant,sessionKey:{username,tenant},isCurrent:()=>true,
    state:{mode,banking:{templates:[{ref:'A'},{ref:'B'}]}}};
}

test('Cheque alignment storage is isolated by farm, user, mode and saved template',()=>{
  const key = chequeScanKey(context(),'A');
  assert.deepEqual(key,['farm','user','live','A']);
  assert.notDeepEqual(chequeScanKey(context('farm2'),'A'),key);
  assert.notDeepEqual(chequeScanKey(context('farm','user2'),'A'),key);
  assert.notDeepEqual(chequeScanKey(context('farm','user','demo'),'A'),key);
  assert.notDeepEqual(chequeScanKey(context(),'B'),key);
  assert.notDeepEqual(chequeScanKey(context('a','b.c'),'A'),chequeScanKey(context('a.b','c'),'A'));
});

test('A transient template, stale view or incomplete identity cannot open local cheque storage',()=>{
  for (const ref of ['',undefined,'unknown']) assert.equal(chequeScanKey(context(),ref),null);
  for (const ctx of [context(''),context('farm',''),context('farm','user','other'),
    {...context(),tenant:'other'}, {...context(),sessionKey:null}, {...context(),isCurrent:()=>false}])
    assert.equal(chequeScanKey(ctx,'A'),null);
});

test('Cheque image preflight requires matching JPEG, PNG or WebP headers and a maximum size of 5 MiB',async()=>{
  const png = Uint8Array.of(137,80,78,71,13,10,26,10);
  for (const [type,header] of [['image/png',png],['image/jpeg',Uint8Array.of(255,216,255)],
    ['image/webp','RIFF1234WEBP']]) {
    assert(await validChequeImage(new Blob([header],{type})));
    assert(!await validChequeImage(new Blob(['<svg/>'],{type})));
  }
  assert(!await validChequeImage(new Blob([png],{type:'image/jpeg'})));
  assert(!await validChequeImage(new Blob([png],{type:'image/svg+xml'})));
  const max = new Blob([png,new Uint8Array(5*1024*1024-png.length)],{type:'image/png'});
  assert(await validChequeImage(max));
  assert(!await validChequeImage(new Blob([max,'0'],{type:'image/png'})));
});
