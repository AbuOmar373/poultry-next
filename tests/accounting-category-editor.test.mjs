import assert from 'node:assert/strict';
import test from 'node:test';
import { categoryAccounts, categoryPayload } from '../app/accounts/_components/ledger/category-editor.js';

const existing={kind:'account-category',code:'CASH',name:'النقدية',group:'asset',accounts:['111']};
const old={...existing,code:'OLD',name:'التصنيف السابق',disabled:true,accounts:['111','112']};
const state={professional:[existing,old],chartOfAccounts:[
  {code:'1',name:'الأصول',group:'asset',isGroup:true},
  {code:'111',name:'صندوق',group:'asset'},
  {code:'112',number:'٢٢٠',name:'نقدية',group:'asset'},
  {code:'406',name:'المبيعات',group:'income'},
]};

test('يعرض محرر التصنيف الحسابات الفرعية الحرة ويميز تعارض الروابط السابقة عند إعادة التفعيل',()=>{
  const options=categoryAccounts(state,undefined,String);
  assert.deepEqual(options.map(a=>a.code),['112','406']);
  assert.ok(options.every(a=>!a.checked && !a.conflict));
  assert.match(options[0].search,/112 220 .*نقديه/);
  const edit=categoryAccounts(state,existing,String);
  assert.deepEqual(edit.filter(a=>a.checked).map(a=>a.code),['111']);
  assert.ok(!edit[0].conflict);
  const blocked=categoryAccounts(state,old,String);
  assert.deepEqual(blocked.filter(a=>a.checked).map(a=>a.code),old.accounts);
  assert.equal(blocked[0].detail,existing.name);
  assert.ok(blocked[0].conflict);
});

test('يمكن الحفظ بالاسم فقط وتستبعد حقول البحث والروابط غير المحددة من الطلب',()=>{
  const form={dataset:{version:'0'},querySelectorAll:selector=>{
    assert.equal(selector,'[name="accounts"]:checked');
    return [];
  }};
  const [route,body]=categoryPayload(form,{name:'تكاليف البيع',accountSearch:'تكلفة',code:' ',group:'',accounts:'111'});
  assert.equal(route,'accounting/professional');
  assert.deepEqual(body,{kind:'account-category',code:'',version:0,
    values:{name:'تكاليف البيع',group:'',description:'',disabled:false,accounts:[]}});
});

test('يحفظ التعديل رمز التصنيف وإصداره وتبقى جميع الروابط المحددة عند إزالة قيد النوع',()=>{
  const form={dataset:{group:'asset',code:'CASH',version:'7'},querySelectorAll:()=>[{value:'111'},{value:'112'}]};
  const [,body]=categoryPayload(form,{code:'NEW',group:'',name:'حسابات النقد',description:'أ\nب',disabled:'yes'});
  assert.equal(body.version,7);
  assert.equal(body.code,'CASH');
  assert.deepEqual(body.values,{name:'حسابات النقد',group:'',description:'أ\nب',disabled:true,accounts:['111','112']});
  const [,legacy]=categoryPayload({dataset:{version:'0',group:'asset'},querySelectorAll:()=>[]},{code:' OTHER '});
  assert.equal(legacy.code,'OTHER');
  assert.equal(legacy.values.group,'asset');
});
