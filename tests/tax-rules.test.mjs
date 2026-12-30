import test from 'node:test';
import assert from 'node:assert/strict';
import { FarmError } from '../lib/engine.mjs';
import { applyTax, normalizeTax } from '../lib/professional-tax.mjs';
import { invoiceTax, taxRevision, taxRuleMatches } from '../public/professional-tax.js';
import { partyTaxDetails } from '../public/tax-rule-details.js';
import { farmRoute } from '../public/farm-routes.js';
import { partySide } from '../public/party-side.js';
import { editorLine } from '../app/accounts/_components/invoices/sales-editor.js';

const date = '2026-01-01';
const sale = {type:'sale',date,party:'موزع',item:'F',product:'item'};
const purchase = {type:'purchase',date,party:'مورد',item:'F'};
const address = {
  billingCity:'Riyadh',billingCounty:'العليا',billingState:'الرياض',billingZipcode:'00123',billingCountry:'السعودية',
  shippingCity:'Jeddah',shippingCounty:'السلامة',shippingState:'مكة',shippingZipcode:'22222',shippingCountry:'السعودية',
};

function farm() {
  const voucher = (ref,appliesTo,percent) => ({type:'tax_template',ref,name:ref,appliesTo,date,percent});
  return {
    items:[{code:'F',salesTaxCategory:'Feed'},{code:'G'}],
    professional:[],
    events:[voucher('VAT','sale','15.00'),voucher('LOW','sale','5.00'),voucher('BUY','purchase','7.50')],
  };
}

const normalize = (data,code,values) => normalizeTax({kind:'tax-rule',code,values},data);
function rule(data,code,fields = {}) {
  const values = normalize(data,code,{name:code,template:'VAT',...fields});
  const row = {...values,kind:'tax-rule',code,version:1};
  data.professional.push(row);
  return row;
}

test('تتطلب القاعدة تطابق جميع حقول الفوترة والشحن المحددة وتحفظ أصفار الرمز البريدي', () => {
  const data = farm();
  rule(data,'BASE',{party:sale.party,priority:999});
  const local = rule(data,'LOCAL',{...address,party:sale.party,template:'LOW'});
  const invoice = {...sale,...address,billingCity:'  RIYADH  '};
  assert.equal(local.billingZipcode,'00123');
  assert.deepEqual(taxRuleMatches(data,invoice).map(row=>[row.code,row.specificity]),[['LOCAL',11],['BASE',1]]);
  const resolved = applyTax(invoice,data);
  assert.deepEqual([resolved.taxRule,resolved.taxTemplate,resolved.taxRate],['LOCAL','LOW','5.00']);
  for (const key of Object.keys(address)) {
    assert.equal(invoiceTax(data,{...invoice,[key]:''}).code,'BASE',key);
    assert.equal(invoiceTax(data,{...invoice,[key]:'آخر'}).code,'BASE',key);
  }
  assert.equal(invoiceTax(data,{...invoice,billingZipcode:'123'}).code,'BASE');
  assert.equal(invoiceTax(data,{...invoice,party:'آخر'}),undefined);
});

test('تطابق مجموعة العميل أو المورد أسلافها فقط وتُمسح المجموعة عند تحديد الطرف', () => {
  for (const [invoice,template,key,opposite] of [
    [sale,'VAT','customerGroup','supplierGroup'],[purchase,'BUY','supplierGroup','customerGroup'],
  ]) {
    const data = farm();
    const group = rule(data,'GROUP',{template,[key]:'Local/Wholesale',[opposite]:'تجاهل'});
    assert.equal(group[key],'Local / Wholesale');
    assert.equal(group[opposite],'');
    const specific = rule(data,'PARTY',{template,party:invoice.party,[key]:'Local',priority:2});
    assert.equal(specific[key],'');
    specific.partyKey='p1';
    const header = {...invoice,[key]:'local / WHOLESALE / farms',partyKey:'p2'};
    assert.equal(invoiceTax(data,header).code,'GROUP');
    assert.equal(invoiceTax(data,{...header,[key]:'local/wholesale'}).code,'GROUP');
    assert.equal(invoiceTax(data,{...header,party:'translated',partyKey:'p1'}).code,'PARTY');
    for (const value of ['','Local','Wholesale','Local / Wholesaler','Other / Local / Wholesale'])
      assert.equal(invoiceTax(data,{...header,[key]:value}),undefined,value);
  }
});

test('تُفاضل الفاتورة العادية بين قواعد المتجر وغيرها ويقيّد الاختيار الصريح النتائج', () => {
  const data = farm();
  const common = {party:sale.party,billingCity:address.billingCity};
  const cart = rule(data,'CART',{...common,template:'LOW'});
  assert.equal(cart.useForShoppingCart,true);
  rule(data,'INVOICE',{...common,useForShoppingCart:false,priority:2});
  const invoice = {...sale,...common};
  assert.equal(invoiceTax(data,invoice).code,'INVOICE');
  assert.equal(invoiceTax(data,{...invoice,useForShoppingCart:''}).code,'INVOICE');
  assert.equal(invoiceTax(data,{...invoice,useForShoppingCart:'no'}).code,'INVOICE');
  assert.equal(invoiceTax(data,{...invoice,useForShoppingCart:'yes'}).code,'CART');
  cart.disabled=true;
  assert.equal(invoiceTax(data,{...invoice,useForShoppingCart:'yes'}),undefined);
});

test('تطابق القاعدة فئة رأس الفاتورة وحدها، وتسبق فئة الفاتورة فئة الصنف عند اختيار قالب تلقائي', () => {
  const data = farm();
  for (const [code,taxCategory,isDefault] of [['F','Feed',false],['L','Local',false],['D','',true]]) {
    data.professional.push({kind:'sales-tax-template',name:code,code,date,taxCategory,isDefault,version:1,
      rows:[{chargeType:'On Net Total',rate:'10',account:'213'}]});
  }
  rule(data,'FEED',{taxCategory:'Feed',template:'LOW'});
  assert.equal(taxRuleMatches(data,sale).length,0);
  assert.equal(invoiceTax(data,sale).code,'F');
  assert.equal(invoiceTax(data,{...sale,taxCategory:'FEED'}).code,'FEED');
  assert.equal(invoiceTax(data,{...sale,taxCategory:' local '}).code,'L');
  assert.equal(invoiceTax(data,{...sale,taxCategory:'Elsewhere'}).code,'D');
  rule(data,'BLANK',{priority:900});
  assert.equal(invoiceTax(data,sale).code,'BLANK');
  assert.equal(invoiceTax(data,{...sale,taxCategory:'Feed'}).code,'FEED');
  assert.equal(invoiceTax(data,{...sale,taxCategory:'Local'}).code,'L');
});

test('يقتصر التعارض على الشروط المتطابقة والأولوية ذاتها ضمن تاريخي البداية والنهاية', () => {
  const data = farm();
  const fields = {billingCity:'Riyadh',customerGroup:'Local / Farms',toDate:'2026-01-31'};
  rule(data,'R',fields);
  const overlap = {...fields,billingCity:' RIYADH ',customerGroup:'Local/Farms',fromDate:fields.toDate};
  assert.throws(()=>rule(data,'SAME',{...overlap,template:'LOW'}),FarmError);
  assert.throws(()=>rule(data,'CART',{...overlap,useForShoppingCart:false}),FarmError);
  rule(data,'NEXT',{...fields,fromDate:'2026-02-01',toDate:''});
  rule(data,'PRIORITY',{...overlap,priority:3});
  rule(data,'OTHER',{...fields,shippingCity:'Jeddah',billingCity:''});
  rule(data,'ITEM',{...fields,item:'G'});
  rule(data,'DISABLED',{...fields,disabled:true});
  const header = {...sale,billingCity:'Riyadh',customerGroup:'Local / Farms / A'};
  assert.equal(invoiceTax(data,header).code,'R');
  assert.equal(invoiceTax(data,{...header,date:'2026-01-31'}).code,'PRIORITY');
  assert.equal(invoiceTax(data,{...header,date:'2026-02-01'}).code,'NEXT');
  assert.equal(invoiceTax(data,{...header,date:'2025-12-31'}),undefined);
});

test('تُحفظ القاعدة على البنود التلقائية وحدها وتُرفض المعاينة بعد تغيّر العنوان أو إصدار القاعدة أو القالب', () => {
  const data = farm();
  const source = {kind:'purchase-tax-template',code:'PRO',name:'PRO',date,version:3,rows:[
    {chargeType:'On Net Total',rate:'5',category:'Total',addDeductTax:'Add',account:'113'},
  ]};
  data.professional.push(source);
  const chosen = rule(data,'RULE',{template:'PRO',shippingState:'مكة',item:'F'});
  const header = {type:'purchase',party:purchase.party,date,shippingState:'مكة'};
  const choice = invoiceTax(data,header,{item:'F'});
  assert.equal(taxRevision(choice),'tax-rule/RULE/1/3');
  const preview = {...header,lines:[
    {item:'F',taxRevision:taxRevision(choice),taxRate:'5.00',taxTemplate:'PRO'},
    {item:'F',taxRate:'0'},{item:'F',taxTemplate:'BUY'},{item:'G'},
  ]};
  assert.deepEqual(applyTax(preview,data).lines.map(l=>[l.taxRule,l.taxTemplate,l.taxRate]),[
    ['RULE','PRO','5.00'],[undefined,undefined,'0'],[undefined,'BUY','7.50'],[undefined,undefined,undefined],
  ]);
  assert.equal(preview.lines[0].taxRule,undefined);
  assert.throws(()=>applyTax({...preview,shippingState:'المدينة'},data),FarmError);
  source.version++;
  assert.throws(()=>applyTax(preview,data),FarmError);
  source.version--;
  chosen.version++;
  assert.throws(()=>applyTax(preview,data),FarmError);
  source.disabled=true;
  assert.equal(invoiceTax(data,header,{item:'F'}),undefined);
});

test('يمنع حذف القاعدة المرتبطة بفاتورة أو مسودة ويحرّر شروط غير المستخدمة دون إعادة استعمال رمزها', () => {
  const data = farm();
  const original = rule(data,'RULE');
  const remove = d=>normalize(d,'RULE',{deleted:true});
  const revision = taxRevision(original);
  for (const docs of [
    {events:[{voided:true,postedTaxRules:[{code:'RULE',version:1}]}]},
    {events:[{taxRule:'RULE'}]},{events:[{lines:[{taxRule:'RULE'}]}]},
    {salesDrafts:[{lines:[{taxRevision:revision}]}]},{purchaseDrafts:[{taxRevision:revision+'/4'}]},
  ]) assert.throws(()=>remove({...data,...docs}),FarmError);
  data.salesDrafts = [{lines:[{taxRevision:'tax-rule/RULE2/1'}]}];
  assert.throws(()=>normalize(data,'RULE',{deleted:true,name:'آخر'}),FarmError);
  assert.throws(()=>normalize(data,'UNKNOWN',{deleted:true}),FarmError);
  Object.assign(original,remove(data));
  assert.equal(original.deleted,true);
  assert.equal(invoiceTax(data,sale),undefined);
  assert.throws(()=>rule(data,'RULE'),FarmError);
  assert.equal(rule(data,'NEW').template,'VAT');
});

test('تأتي اقتراحات العنوان من فاتورة الطرف نفسه حتى تاريخ الحركة ولا تتجاوز جهة العملية',()=>{
  const old={type:'purchase',ref:'P1',date:'2025-01-01',party:'السوق',supplierGroup:'محلي',
    shippingZipcode:'00123',taxCategory:'علف',useForShoppingCart:'yes'};
  const state={
    events:[old,{...old,type:'sale',ref:'S1',shippingZipcode:'20000'},
      {...old,ref:'P2',date:'2025-03-01',billingCity:'الرياض'},
      {...old,ref:'P3',date:'2025-02-01',shippingZipcode:'09000'},
      {...old,ref:'P4',date:'2025-02-10',voided:true,shippingZipcode:'55000'}],
    invoices:['P1','P2','P3','P4','S1'].map(ref=>({ref,partyKey:ref==='P3'?'other':'id'})),
    purchaseOrganization:[{ref:'P1',supplierGroup:'محلي / وسط'}],
  };
  const header={type:'purchase',party:'Market',partyKey:'id',date:'2025-02-28'};
  assert.deepEqual(partyTaxDetails(state,header),{supplierGroup:'محلي / وسط',shippingZipcode:'00123',taxCategory:'علف'});
  assert.equal(partyTaxDetails(state,{...header,date:'2025-03-01'}).billingCity,'الرياض');
  assert.deepEqual(partyTaxDetails(state,{...header,partyKey:'unknown'}),{});
  assert.deepEqual(partyTaxDetails(state,{...header,partyKey:undefined,party:'السوق'}),{});
  assert.deepEqual(partyTaxDetails(state,{...header,date:'2024-12-31'}),{});
});

test('تفتح روابط القاعدة المكتب الاحترافي وتحدّد جهة الطرف من القالب المعتمد',()=>{
  const base='/accounts/tax-templates?section=tax-rule';
  const route=farmRoute(base+'&trSide=purchase&stStatus=upcoming&stOrder=priority&trRef=R1&stRef=PRO&stTerm=abc&mode=live');
  assert.equal(route.params.get('desk'),'professional');
  for (const [name,value] of Object.entries({trSide:'purchase',stStatus:'upcoming',stOrder:'priority',trRef:'R1',stRef:'PRO',stTerm:'abc'}))
    assert.equal(route.params.get(name),value);
  assert.equal(farmRoute(base+'&trSide=expense&stStatus=default').params.has('trSide'),false);
  assert.equal(farmRoute('/accounts/purchase-invoices?trRef=R1').params.get('trRef'),'R1');
  assert.equal(farmRoute('/accounts/payments?trRef=R1').params.has('trRef'),false);
  const state={professional:[{kind:'purchase-tax-template',code:'PRO',rows:[],version:1}]};
  assert.equal(partySide('tax-rule',{template:'PRO'},state),'ap');
});

test('نسخ الفاتورة يعيد تقييم القاعدة بسعر الضريبة الحالي ويحافظ على القالب اليدوي', () => {
  const state = {items:[],accountingSettings:{purchaseTax:'3',saleTax:'7'}};
  const line = {item:'F',taxRate:'15',taxTemplate:'PRO'};
  for (const type of ['sale','purchase']) {
    const automatic = editorLine({...line,taxRule:'CENTRAL'},1,state,type);
    assert.equal(automatic.values.taxTemplate,'');
    assert.equal(automatic.values.taxRate,state.accountingSettings[type+'Tax']);
    assert.equal(automatic.manualTax,undefined);
    assert.equal(editorLine(line,1,state,type).values.taxTemplate,'PRO');
  }
});

test('تتحقق القاعدة من نوع الحقول وأطوالها ولا تقبل بيانات طرف أو شركة مزوّرة', () => {
  const data = farm();
  const valid = {name:'قاعدة',template:'VAT',taxCategory:'ق'.repeat(160),billingCity:'م'.repeat(120)};
  assert.equal(normalize(data,'OK',valid).taxCategory.length,160);
  for (const invalid of [
    {partyKey:'a'},{company:'شركة'},{taxCategory:'ق'.repeat(161)},{useForShoppingCart:'yes'},
    {useForShoppingCart:null},{customerGroup:'Root//Child'},{customerGroup:'x'.repeat(121)},
    {shippingState:['abc']},{billingZipcode:123},{supplierGroup:{}},{fromDate:'2026-02-30'},
    ...Object.keys(address).map(key=>({[key]:'x'.repeat(121)})),
  ]) assert.throws(()=>normalize(data,'BAD',{...valid,...invalid}),FarmError);
});
