import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeEvent,FarmError} from '../lib/engine.mjs';
import {chequeDistance,chequeFieldSize,chequeLayout,chequeWordInset,standardCheque} from '../public/cheque-layout.js';
import {createFields} from '../app/_components/fields.js';
import {openTemplate,preview} from '../app/accounts/_components/banking/cheque-print.js';

test('التبديل بين السنتيمتر والملليمتر يحافظ على دقة عُشر الملليمتر',()=>{
  for (let i=0;i<=2970;i++) {
    const cm = chequeDistance(i/10,'mm','cm');
    assert.equal(cm,String(i/100));
    assert.equal(chequeDistance(cm,'cm','mm'),String(i/10));
  }
  for (const value of ['', 'NaN', 1.111, Infinity]) assert.equal(chequeDistance(value,'cm','mm'),'');
  assert.equal(chequeDistance('2.01','mm','cm'),'');
  assert.equal(chequeDistance('20.70','cm','mm'),'207');
});

test('مواضع قالب 20 × 9 سم مع حجز طرف السطر الثاني للأرقام دون إسقاط أي حقل',()=>{
  const event = {type:'cheque_template',date:'2025-01-01',ref:'REG',name:'Regular',note:'',...standardCheque};
  assert.deepEqual(normalizeEvent(event),event);
  assert.deepEqual(chequeLayout(event),standardCheque);
  assert.deepEqual(chequeFieldSize(event,'words'),[150,10]);
  assert.deepEqual(chequeFieldSize(event,'amount'),[40,8]);
  assert.deepEqual(chequeFieldSize(event,'signature'),[50,11]);
  assert.equal(chequeWordInset(event),30);
  assert.equal(chequeWordInset({...event,amountTop:40}),0);
  assert.equal(chequeWordInset({...event,wordsWidth:120}),0);
  const a4 = {...event,paper:'A4',offsetTop:207};
  assert.deepEqual(normalizeEvent(a4),a4);
  for (const changes of [{compact:'no'},{compact:undefined},{offsetTop:207.1},{amountTop:34.9},
    {amountLeft:70},{amountLeft:160.1},{wordsTop:29.9},{wordsWidth:160.1},{signatureLeft:150.1},
    {crossingTop:10.1},{accountTop:35},{payeeTop:21}]) {
    assert.throws(()=>normalizeEvent({...a4,...changes}),FarmError);
  }
});

test('التعديل والنسخ يستخدمان مسودة القالب ويحافظ التعديل على المرجع والتاريخ والإصدار',()=>{
  const source = {ref:'REG',date:'2025-01-01',name:'Source',note:'',...standardCheque};
  const template = {...source,name:'Edited',note:'Check alignment',paper:'A4',offsetTop:10.1};
  const state = {start:source.date,banking:{templates:[source]},chequeTemplates:[{ref:source.ref,version:2,template}]};
  const fields = createFields({model:{state},format:{E:String,I:String},i18n:{tr:String},widgets:{}});
  let html;
  const ctx = {...fields,state,E:String,tr:String,F:(amount,digits)=>amount.toFixed(digits),
    btn:String,newRef:()=>'COPY',defaultDate:()=>'2025-01-15',
    dialog:(_title,_subtitle,body)=>{html=body;}};
  openTemplate(ctx,'REG',true);
  assert.match(html,/data-cp-edit="1" data-version="2"/);
  assert.match(html,/name="date"[^>]+readonly[^>]+value="2025-01-01"/);
  assert.match(html,/name="ref"[^>]+readonly[^>]+value="REG"/);
  assert.match(html,/name="name"[^>]+value="Edited"/);
  assert.match(html,/name="note"[^>]+>Check alignment<\/textarea>/);
  assert.match(html,/value="cm" selected/);
  assert.match(html,/name="offsetTop"[^>]+value="1\.01" step="0\.01"/);
  assert.match(html,/name="compact" value="yes" checked/);
  openTemplate(ctx,'REG');
  assert.doesNotMatch(html,/readonly|data-cp-edit|Check alignment/);
  assert.match(html,/name="ref"[^>]+value="COPY"/);
  assert.match(html,/name="name"[^>]+value="Edited"/);
  openTemplate(ctx);
  assert.match(html,/name="width"[^>]+value="175" step="0\.1"/);
  assert.doesNotMatch(html,/value="cm" selected/);
  preview(ctx,template);
  assert.match(html,/padding-top:10\.1mm/);
  assert.match(html,/data-cheque-words[^>]+width:150mm[^>]+><i class="cp-word-inset"[^>]+width:30mm/);
  assert.match(html,/data-cheque-amount[^>]+left:160mm;top:35mm;width:40mm/);
  assert.match(html,/data-cheque-amount[^>]+>1000\.00</);
});
