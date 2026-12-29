import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEvent, FarmError} from '../lib/engine.mjs';
import {chequeLayout} from '../public/cheque-layout.js';
import {chequeWords} from '../public/cheque-words.js';
import {preview,renderTemplates} from '../app/accounts/_components/banking/cheque-print.js';

const old = {type:'cheque_template',date:'2025-01-01',ref:'OLD',name:'Test',note:'',
  width:175,height:80,dateLeft:10,dateTop:10,payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27};
const full = {...old,ref:'NEW',paper:'A4',offsetTop:'217',
  wordsLeft:10,wordsTop:48,wordsWidth:150,wordsSpacing:5.1,signatureLeft:10,signatureTop:63,
  accountLeft:85,accountTop:65,crossingLeft:'119.1',crossingTop:8,crossingText:'Only <A>'};

test('نموذج الشيك يحفظ أبعادًا آمنة بعشر الملليمتر دون بيانات المعاينة',()=>{
  assert.deepEqual(normalizeEvent(old),old);
  const normalized = normalizeEvent({...full,accountNumber:'998877',file:'image',html:'<p>'});
  assert.deepEqual(normalized,{...full,offsetTop:217,crossingLeft:119.1});
  assert.deepEqual(normalizeEvent(normalized),normalized);
  assert.equal(chequeLayout({...old,paper:'regular',offsetTop:0}).offsetTop,undefined);
  for (const error of [{width:-1},{width:210},{paper:'A3'},{paper:'regular'},{offsetTop:217.1},{wordsTop:43},
    {wordsLeft:undefined},{wordsWidth:200},{wordsSpacing:3.9},{wordsSpacing:'5.01'},{signatureTop:75},
    {accountLeft:60},{crossingText:' '},{crossingText:'a\u202eB'},{crossingTop:'bad'},{height:'90mm'},
    {dateLeft:Infinity},{crossingLeft:'10;display:none'},{paper:['A4']}]) {
    assert.throws(()=>normalizeEvent({...full,...error}),FarmError);
  }
});

test('تتطابق عملة التفقيط مع صافي السند وتبقى بيانات الحساب محجوبة في النموذج والتصدير',()=>{
  const state={mode:'live',name:'Farm <A>',banking:{profiles:[
    {fxAccount:'111',accountTail:'5566'},{cashAccount:'111',accountTail:'7788'}],templates:[old,full]}};
  let html;
  const ctx={state,tr:String,E:s=>String(s).replaceAll('<','&lt;'),F:(v,d)=>v.toFixed(d),
    dialog:(_title,_hint,body)=>{html=body;},btn:String,view:'cheque-templates',
    csv:(_name,headers,rows)=>rows.map(r=>Object.fromEntries(headers.map((h,i)=>[h,r[i]])))};
  const cheque={chequeDate:'2025-01-01',chequeNo:'0021',payee:'Party <B>',fxAccount:'111',value:6000,
    paymentPrecision:3,paymentCurrency:'KWD',paymentNet:5005};
  preview(ctx,full,cheque);
  assert.match(html,/data-cheque-amount[^>]*>5\.005 KWD</);
  assert.ok(html.includes(chequeWords(5005,'KWD',3)));
  assert.match(html,/size:A4;margin:0/);
  assert.match(html,/padding-top:217mm/);
  assert.match(html,/•••• 5566/);
  assert.match(html,/left:119\.1mm;top:8mm/);
  assert.doesNotMatch(html,/7788|60\.00|<A>|<B>|نموذج للتجربة/);
  assert.match(html,/data-cp-template/);
  const [a,b] = renderTemplates(ctx,true);
  assert.equal(a['عرض المبلغ بالحروف'],'');
  assert.equal(b['عرض المبلغ بالحروف'],150);
  assert.equal(b['عبارة التسطير'],'Only <A>');
  assert.doesNotMatch(JSON.stringify([a,b]),/5566|7788/);
  preview(ctx,old,cheque);
  assert.match(html,/size:175mm 80mm/);
  assert.doesNotMatch(html,/data-cheque-words|data-cheque-crossing|data-cheque-account/);
  preview(ctx,full);
  assert.match(html,/نموذج للتجربة/);
  assert.doesNotMatch(html,/5566|7788|KWD/);
});
