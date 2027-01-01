import assert from 'node:assert/strict';
import test from 'node:test';
import { customsDeclaration,easyPostCustoms } from '../lib/stock-customs.mjs';
import { createCustoms } from '../app/stock/_components/customs.js';

const goods={code:'CARD',description:'Paper cards',qty:'3',weight:'0.300',value:'10.50',origin:'ca',tariff:'4909.00'};
const declaration={contentsType:'merchandise',signer:' Shipping Manager ',certify:true,currency:'cad',items:[goods]};
const check=(changes={},weight=0.3)=>customsDeclaration({...declaration,...changes},{weight});

test('يحوّل البيان الجمركي إجمالي وزن البند إلى أونصات ويحفظ القيمة الإجمالية دون مضاعفتها بالكمية',()=>{
  const normalized=check({arbitrary:'omitted',items:[{...goods,arbitrary:77}]});
  assert.deepEqual(normalized.items,[{
    code:'CARD',description:'Paper cards',qty:3,weight:0.3,value:10.5,origin:'CA',tariff:'490900',
  }]);
  assert.equal(normalized.arbitrary,undefined);
  assert.deepEqual(easyPostCustoms(normalized),{
    contents_type:'merchandise',customs_signer:'Shipping Manager',customs_certify:true,
    non_delivery_option:'return',restriction_type:'none',customs_items:[
      {description:goods.description,code:'CARD',quantity:3,weight:10.582,value:10.5,
        currency:'CAD',origin_country:'CA',hs_tariff_number:'490900'},
    ],
  });
  assert.equal(goods.weight,'0.300');
  assert.equal(goods.tariff,'4909.00');
});

test('يحمي التصديق والتوقيع ورمز العملة وبنود البيان ويرفض البيانات غير الصالحة',()=>{
  for (const raw of [null,undefined,{},[]]) assert.throws(()=>customsDeclaration(raw,{weight:2}),/البيان الجمركي/);
  for (const change of [
    {certify:'true'},{certify:false},{signer:' '},{signer:'x\nz'},{signer:4},{signer:'a'.repeat(121)},
    {currency:'ABC'},{currency:'US'},{items:[]},{items:Array(101).fill(goods)},{items:[null]},
    {restriction:'quarantine'},{restriction:'invalid'},{nonDelivery:'dispose'},{contentsType:'other'},
    {contentsType:'__proto__'},{eelPfc:45},
  ]) assert.throws(()=>check(change),/البيان الجمركي/);
  for (const change of [
    {qty:0},{qty:-1},{qty:Infinity},{value:true},{value:'1e3'},{value:0},{weight:0},{weight:'0.0001'},
    {origin:'123'},{origin:'ZZ'},{origin:'XX'},{description:''},{description:'a\u202eb'},
    {tariff:''},{tariff:'12345'},{tariff:'12.A234'},{tariff:'123456.'},{tariff:123456},
  ]) assert.throws(()=>check({items:[{...goods,...change}]}),/البيان الجمركي/);
});

test('تجميع الأوزان بدقة الغرام والتحقق من الوزن الإجمالي لكل طرد على حدة',()=>{
  const items=[{...goods,weight:0.1},{...goods,weight:0.2}];
  assert.equal(check({items}).items.length,2);
  assert.throws(()=>check({items},0.299),/وزن محتويات الطرد/);
  assert.throws(()=>check({items:[{...goods,weight:0.301}]}),/وزن محتويات الطرد/);
  const doc=check({contentsType:'documents',items:[{...goods,tariff:'',code:'',weight:0.001}]});
  const [line]=easyPostCustoms(doc).customs_items;
  assert.equal(line.weight,0.035);
  assert.equal(line.hs_tariff_number,undefined);
  assert.equal(line.code,undefined);
});

test('ينقل بيانات القيود والتصدير عند إدخالها فقط ولا يفترض إعفاءً جمركيًا',()=>{
  const c=check({nonDelivery:'abandon',restriction:'sanitary_phytosanitary_inspection',
    restrictionComments:'Inspection required',contentsType:'other',explanation:'Paper sample',eelPfc:'EXP-123'});
  const mapped=easyPostCustoms(c);
  assert.equal(mapped.contents_type,'other');
  assert.equal(mapped.contents_explanation,'Paper sample');
  assert.equal(mapped.restriction_type,'sanitary_phytosanitary_inspection');
  assert.equal(mapped.restriction_comments,'Inspection required');
  assert.equal(mapped.non_delivery_option,'abandon');
  assert.equal(mapped.eel_pfc,'EXP-123');
  assert.equal(easyPostCustoms(check()).eel_pfc,undefined);
});

test('اقتراح تفاصيل البنود من قوائم التعبئة المرتبطة فقط وتجديد التصديق عند طلب عرض آخر',()=>{
  const item={code:'CARD',name:'Paper cards',unit:'pc'};
  const state={baseCurrency:'SAR',items:[item,{...item,code:'ELSE',name:'Unrelated'}],stockRecords:[
    {kind:'stock-item',code:item.code,tariff:'490900'},
    {kind:'stock-packing',code:'A',item:item.code,qty:2000},
    {kind:'stock-packing',code:'B',item:item.code,qty:1000},
    {kind:'stock-packing',code:'C',item:item.code,qty:7000,cancelled:true},
    {kind:'stock-packing',code:'D',item:'ELSE',qty:4000},
  ]};
  const editor=createCustoms({model:{state},format:{E:String},i18n:{tr:String}});
  const html=editor.html(check(),{refs:['A','B','C']});
  assert.match(html,/data-qty="3"/);
  assert.match(html,/data-tariff="490900"/);
  assert.doesNotMatch(html,/Unrelated/);
  assert.match(html,/data-customs-field="signer" value="Shipping Manager"/);
  assert.doesNotMatch(html,/checked/);
  assert.doesNotMatch(html,/\sname=/);
});
