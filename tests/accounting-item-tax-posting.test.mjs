import assert from 'node:assert/strict';
import test from 'node:test';
import { chart, compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { prepareProfessionalEvent, professionalRecord, snapshotProfessional } from '../lib/professional-accounting.mjs';
import { itemTaxMatch, itemTaxRevision, itemTaxSources } from '../public/item-tax.js';
import { invoiceDocuments } from '../app/accounts/_components/parties/invoice-documents.js';
import { draftTotals } from '../app/accounts/_components/invoices/sales-editor.js';

const start = '2025-01-01', date = '2025-01-10', month = '2025-01';
const sale = {date,type:'sale',ref:'S',party:'العميل'};
const purchase = {date,type:'purchase',ref:'P',party:'المورد'};
const goods = {item:'F',location:'MAIN',price:'100',qty:'1'};
const vat = {account:'213',chargeType:'On Net Total',rate:'15',includedInPrintRate:true};
const shipping = {account:'513',chargeType:'Actual',amount:'6'};
const rate = (account, percent) => ({account,rate:String(percent)});
const exempt = account => ({account,notApplicable:true});
const change = (invoice, lineNo, ref, props) => ({
  date:'2025-01-11',invoice,lineNo,ref,type:'return_item',note:'تصحيح',...props,
});

function farm(stock = false) {
  const items = ['F','G','H'].map(code=>({code,name:code,group:'feed',itemGroup:'YOUNG'}));
  return {
    start,barns:[],items,locations:[{code:'MAIN'}],professional:[],
    itemGroups:[{code:'YOUNG',parent:'FEED'},{code:'FEED',parent:'all'}],
    events:stock ? items.map(({code})=>({
      type:'open_stock',date:start,ref:'OPEN-'+code,item:code,location:'MAIN',qty:'20',amount:'200',
    })) : [],
  };
}

function save(data, kind, code, values) {
  const i = data.professional.findIndex(row=>row.kind===kind && row.code===code);
  const {record} = professionalRecord({
    kind,code,version:data.professional[i]?.version ?? 0,values:{name:code,...values},
  },data);
  if (i<0) data.professional.push(record);
  else data.professional[i]=record;
  return record;
}

const itemTax = (data, code, rows, assignments = [], disabled = false) =>
  save(data,'item-tax-template',code,{rows,assignments,disabled});

function post(data, raw) {
  const {event,defaulted} = prepareProfessionalEvent(raw,data);
  const stored = normalizeEvent(event);
  snapshotProfessional(stored,data,defaulted);
  data.events.push(stored);
  return stored;
}

function verifyRetry(data, raw, stored) {
  assert.deepEqual(normalizeEvent(prepareProfessionalEvent(raw,data,stored).event),normalizeEvent(stored));
}

function ledger(data, ref) {
  const state = compute(data,month);
  for (const entry of state.journal)
    assert.equal(entry.lines.reduce((n,l)=>n+l.debit-l.credit,0),0,entry.ref);
  return {...state,events:data.events,bill:state.invoices.find(row=>row.ref===ref)};
}

function verifyRegister(state) {
  const docs = invoiceDocuments(state,month,false);
  for (const ref of new Set(docs.map(row=>row.ref))) {
    const totals = docs.filter(row=>row.ref===ref);
    const sale = totals[0].sale;
    const expected = state.journal.filter(j=>j.ref===ref).flatMap(j=>j.lines)
      .filter(l=>l.account===(sale?'213':'113'))
      .reduce((n,l)=>n+(sale?l.credit-l.debit:l.debit-l.credit),0);
    assert.equal(totals.reduce((n,row)=>n+(sale?row.outputTax:row.inputTax),0),expected,ref);
  }
}

test('يطبّق البيع قالب كل صنف فوق القالب العام ويعكس الشحن والضريبة من نسخة الفاتورة المحفوظة', () => {
  const data = farm(true);
  save(data,'sales-tax-template','BASE',{date:start,rows:[vat,shipping]});
  itemTax(data,'LOW',[rate('213',5),exempt('513'),rate('519',2)],[{item:'F'}]);
  itemTax(data,'ZERO',[rate('213',0),rate('513',0)]);
  const raw = {...sale,taxTemplate:'BASE',lines:[
    {...goods,price:'105',qty:'2'},
    {...goods,item:'G',price:'115'},
    {...goods,item:'H',qty:'2',itemTaxTemplate:'ZERO'},
  ]};
  const stored = post(data,{...raw,postedItemTax:[{code:'LOW',rows:[]}]});
  assert.deepEqual(stored.lines.map(line=>line.itemTaxTemplate),['LOW',undefined,'ZERO']);
  assert.deepEqual(stored.postedItemTax.map(t=>[t.code,t.version,t.rows.length]),[['LOW',1,3],['ZERO',1,2]]);
  const original = ledger(data,'S');
  assert.deepEqual(original.bill.lines.map(l=>[l.net,l.charges]),[
    [20000,[1000,0,400]],[10000,[1500,200,0]],[20000,[0,400,0]],
  ]);
  assert.equal(original.bill.total,53500);
  assert.deepEqual(['213','513','519'].map(a=>original.balances[a]),[-2500,-600,-400]);
  itemTax(data,'LOW',[rate('213',12)],[],true);
  itemTax(data,'ZERO',[rate('213',15)]);
  verifyRetry(data,raw,stored);
  assert.deepEqual(ledger(data,'S').bill,original.bill);
  post(data,change('S',1,'C',{type:'credit_note',amount:'50'}));
  const partial = ledger(data,'S');
  assert.deepEqual(['213','513','519'].map(a=>partial.balances[a]),[-2250,-600,-300]);
  post(data,change('S',1,'D',{type:'debit_note',amount:'50'}));
  assert.deepEqual(ledger(data,'S').balances,original.balances);
  for (const [i,line] of raw.lines.entries()) post(data,change('S',i+1,'R'+i,{qty:line.qty}));
  const closed = ledger(data,'S');
  assert.equal(closed.bill.balance,0);
  for (const account of ['112','213','513','519']) assert.equal(closed.balances[account],0);
  verifyRegister(closed);
});

test('تستعيد مرتجعات وإشعارات الشراء الأجنبي ضرائب كل صنف وتكلفة المخزون بعملتي الفاتورة والدفتر', () => {
  const data = farm();
  data.events.push(
    {type:'fx_account',date:start,ref:'USD-BANK',currency:'USD',precision:2,fxName:'دولار'},
    {type:'fx_rate',date:start,ref:'USD-RATE',currency:'USD',purpose:'market',fxRate:'3.75'},
  );
  save(data,'purchase-tax-template','BUY',{date:start,rows:[
    {chargeType:'On Net Total',account:'113',rate:'15'},
    {chargeType:'On Net Total',account:'406',rate:'2',addDeductTax:'Deduct'},
    {...shipping,category:'Valuation and Total'},
  ]});
  itemTax(data,'REDUCED',[rate('113',5),exempt('513')]);
  itemTax(data,'STANDARD',[exempt('406')],[{item:'G'}]);
  const raw = {...purchase,taxTemplate:'BUY',invoiceRateRef:'USD-RATE',lines:[
    {...goods,qty:'2',price:'50',itemTaxTemplate:'REDUCED'},{...goods,item:'G'},
  ]};
  const stored = post(data,raw);
  assert.deepEqual(stored.lines.map(l=>l.itemTaxTemplate),['REDUCED','STANDARD']);
  const initial = ledger(data,'P');
  assert.deepEqual(initial.bill.lines.map(l=>[l.foreign.charges,l.charges,l.valuation]),[
    [[500,200,0],[1875,750,0],0],[[1500,0,600],[5625,0,2250],2250],
  ]);
  assert.deepEqual([initial.bill.total,initial.bill.foreign.total,initial.report.stockValue],[84000,22400,77250]);
  itemTax(data,'STANDARD',[rate('406',20)],[],true);
  verifyRetry(data,raw,stored);
  post(data,change('P',2,'C',{type:'credit_note',amount:'50'}));
  const partial = ledger(data,'P');
  assert.deepEqual([partial.bill.foreign.balance,partial.balances['513'],partial.report.stockValue],[16350,-1125,77250]);
  post(data,change('P',2,'D',{type:'debit_note',amount:'50'}));
  assert.deepEqual(ledger(data,'P').balances,initial.balances);
  post(data,change('P',1,'F1',{qty:'1'}));
  post(data,change('P',1,'F2',{qty:'1'}));
  post(data,change('P',2,'G',{qty:'1'}));
  const closed = ledger(data,'P');
  assert.deepEqual([closed.bill.foreign.balance,closed.bill.balance,closed.report.stockValue],[0,0,0]);
  for (const account of ['121','211','113','406','513']) assert.equal(closed.balances[account],0);
  verifyRegister(closed);
});

test('يفصل قالب صنف واحد ضريبة المدخلات والمخرجات بلا قالب فاتورة أو اعتماد على إعدادات لاحقة', () => {
  const data = farm();
  itemTax(data,'DUAL',[rate('113',5),rate('213',10)],[{item:'F'}]);
  const buy = {...purchase,...goods};
  const sell = {...sale,...goods,product:'item',price:'200'};
  const bought = post(data,buy), sold = post(data,sell);
  assert.deepEqual(bought.postedItemTax[0].rows.map(row=>row.account),['113']);
  assert.deepEqual(sold.postedItemTax[0].rows.map(row=>row.account),['213']);
  itemTax(data,'DUAL',[rate('113',15),rate('213',15)],[],true);
  verifyRetry(data,buy,bought);
  verifyRetry(data,sell,sold);
  const state = ledger(data,'S');
  assert.deepEqual(state.invoices.map(l=>[l.ref,l.total]),[['P',10500],['S',22000]]);
  assert.deepEqual([state.balances['113'],state.balances['213']],[500,-2000]);
  verifyRegister(state);
});

test('يحدد تاريخ فاتورة المورد أولوية الصنف ثم أقرب مجموعة وفئتها الضريبية وتاريخ السريان', () => {
  const data = farm();
  data.itemGroups[1].purchaseTaxCategory='Food';
  const choices = [
    ['ALL',1,{itemGroup:'all'}],['FEED',2,{itemGroup:'FEED'}],['YOUNG',3,{itemGroup:'YOUNG'}],
    ['DIRECT',4,{item:'F'}],['NEW',5,{item:'F'}],
  ];
  for (const [code,day,assignment] of choices) itemTax(data,code,[rate('113',day)],[
    {...assignment,taxCategory:' FOOD ',validFrom:'2025-01-0'+day},
  ]);
  itemTax(data,'EXPORT',[rate('113',0)],[{item:'F',taxCategory:'Export',validFrom:date}]);
  for (const [code,day] of choices) {
    const raw = {...purchase,...goods,ref:code,billDate:'2025-01-0'+day};
    const stored = post(data,raw);
    assert.equal(stored.itemTaxTemplate,code);
    verifyRetry(data,raw,stored);
  }
  assert.equal(post(data,{...purchase,...goods}).itemTaxTemplate,'NEW');
  data.items[0].purchaseTaxCategory='export';
  assert.equal(post(data,{...purchase,...goods,ref:'ZERO'}).itemTaxTemplate,'EXPORT');
  const amounts = Object.fromEntries(ledger(data,'P').invoices.map(row=>[row.ref,row.tax]));
  assert.deepEqual(amounts,{ALL:100,FEED:200,YOUNG:300,DIRECT:400,NEW:500,P:500,ZERO:0});
});

test('تطبّق شرائح السعر الصافي بعد الخصم واستخراج الضريبة المشمولة مع أولوية فئة الفاتورة', () => {
  const data = farm(true);
  data.items[0].salesTaxCategory='LOCAL';
  const base = save(data,'sales-tax-template','GROSS',{date:start,taxCategory:'Food',rows:[vat]});
  itemTax(data,'OTHER',[rate('213',20)],[{item:'F',taxCategory:'Local'}]);
  const band = (minimumNetRate,maximumNetRate) => [{item:'F',taxCategory:'food',minimumNetRate,maximumNetRate}];
  itemTax(data,'LOW',[rate('213',5)],band('0','100'));
  itemTax(data,'HIGH',[rate('213',12)],band('100.000001','1000'));
  const raw = {...sale,taxTemplate:'GROSS',lines:[
    {...goods,price:'105',listRate:'125',discountRate:'16',qty:'2'},
    {...goods,price:'224'},
  ]};
  const sources = itemTaxSources({...data,chartOfAccounts:chart([])},'sale');
  const matches = raw.lines.map(line=>itemTaxMatch(data,raw,line,base,sources));
  assert.deepEqual(matches.map(t=>t.code),['LOW','HIGH']);
  const preview = {...raw,lines:raw.lines.map((line,i)=>({
    ...line,itemTaxTemplate:matches[i].code,itemTaxRevision:itemTaxRevision(matches[i],true),
  }))};
  const stored = post(data,preview);
  assert.deepEqual(stored.lines.map(l=>l.itemTaxTemplate),['LOW','HIGH']);
  assert.deepEqual(ledger(data,'S').bill.lines.map(l=>[l.net,l.tax]),[[20000,1000],[20000,2400]]);
  itemTax(data,'LOW',[rate('213',6)],band('0','100'));
  assert.throws(()=>prepareProfessionalEvent(preview,data),FarmError);
  verifyRetry(data,preview,stored);
});

test('يرفض القالب المعطّل والمفقود والجهة غير المتاحة والنسب السالبة والمراجعة القديمة', () => {
  const data = farm();
  const candidate = [rate('113',5)];
  itemTax(data,'DISABLED',candidate,[],true);
  itemTax(data,'WRONG',[rate('213',10)]);
  itemTax(data,'VALID',candidate);
  assert.throws(()=>itemTax(data,'NEGATIVE',[rate('113',-1)]),FarmError);
  for (const fields of [
    {itemTaxTemplate:'DISABLED'},{itemTaxTemplate:'UNKNOWN'},{itemTaxTemplate:'WRONG'},
    {itemTaxTemplate:'VALID',itemTaxRevision:'manual/VALID/2'},
    {itemTaxTemplate:'VALID',itemTaxRevision:'auto/VALID/1'},
  ]) {
    assert.throws(()=>prepareProfessionalEvent({...purchase,...goods,...fields},data),FarmError);
    assert.throws(()=>prepareProfessionalEvent({...purchase,lines:[{...goods,...fields}]},data),FarmError);
  }
});

test('يعيد إرسال الاختيار الذي استبدله تاريخ السريان دون قبول رمز مختلف لنفس الطلب', () => {
  const data = farm(true);
  itemTax(data,'OLD',[rate('213',12)],[{item:'F',validFrom:start}]);
  itemTax(data,'NEW',[rate('213',5)],[{item:'F',validFrom:'2025-01-04'}]);
  itemTax(data,'OTHER',[rate('213',0)]);
  const line = {...goods,itemTaxTemplate:'OLD'};
  const requests = [{...sale,...line,product:'item'},{...sale,ref:'LINES',lines:[line]}];
  const saved = requests.map(raw=>post(data,raw));
  for (const event of saved) assert.equal((event.lines?.[0] ?? event).itemTaxTemplate,'NEW');
  itemTax(data,'NEW',[rate('213',20)],[],true);
  for (const [i,raw] of requests.entries()) {
    verifyRetry(data,raw,saved[i]);
    const different = {...line,itemTaxTemplate:'OTHER'};
    const changed = {...raw,...(raw.lines ? {lines:[different]} : different)};
    assert.notDeepEqual(normalizeEvent(prepareProfessionalEvent(changed,data,saved[i]).event),normalizeEvent(saved[i]));
  }
  assert.deepEqual(ledger(data,'S').invoices.map(row=>row.tax),[500,500]);
});

test('يبقى الصفر اليدوي مع إيقاف قالب الصنف عند وجود قالب افتراضي', () => {
  const data = farm(true);
  save(data,'sales-tax-template','BASE',{date:start,isDefault:true,rows:[vat]});
  itemTax(data,'LOW',[rate('213',5)],[{item:'F'}]);
  const raw = {...sale,lines:[{...goods,taxRate:'0',itemTaxRevision:'off'}]};
  const stored = post(data,raw);
  assert.equal(stored.lines[0].taxTemplate,undefined);
  assert.equal(stored.lines[0].itemTaxTemplate,undefined);
  assert.equal(ledger(data,'S').bill.tax,0);
});

test('يحتفظ القالب غير المنطبق بمصدره في الفاتورة السريعة ويرفض إعادة الحساب دون النسخة المحفوظة', () => {
  const data = farm(true);
  itemTax(data,'EXEMPT',[exempt('213')],[{item:'F'}]);
  const stored = post(data,{...sale,...goods,product:'item'});
  assert.equal(stored.itemTaxTemplate,'EXEMPT');
  assert.equal(ledger(data,'S').bill.total,10000);
  delete stored.postedItemTax;
  assert.throws(()=>compute(data,month),FarmError);
});

test('يبقى قالب النسبة القديم على بقية البنود عند استبدال ضريبة صنف واحد أو إيقاف الربط التلقائي', () => {
  const data = farm(true);
  data.events.push({type:'tax_template',ref:'LEGACY',appliesTo:'sale',percent:'15',date:start,name:'قديم'});
  itemTax(data,'FOOD',[rate('213',5)],[{item:'F'}]);
  const raw = {...sale,taxTemplate:'LEGACY',lines:[goods,{...goods,item:'G'},{...goods,itemTaxRevision:'off'}]};
  const stored = post(data,raw);
  assert.equal(stored.postedSalesTax[0].version,0);
  assert.deepEqual(stored.lines.map(l=>l.itemTaxTemplate),['FOOD',undefined,undefined]);
  verifyRetry(data,raw,stored);
  const state = ledger(data,'S');
  assert.deepEqual(state.bill.lines.map(l=>l.tax),[500,1500,1500]);
  verifyRegister(state);
});

test('تطابق المعاينة الترحيل عند الجمع بين الربط التلقائي وتعطيله في بند آخر من القالب نفسه', () => {
  const data = farm(true);
  save(data,'sales-tax-template','BASE',{date:start,rows:[vat,shipping]});
  itemTax(data,'LOW',[rate('213',5)],[{item:'F'}]);
  const line = {...goods,price:'115',taxTemplate:'BASE'};
  const draft = {...sale,lines:[{...line,price:'105'},{...line,item:'G'},{...line,itemTaxRevision:'off'}]};
  const preview = event => draftTotals({...data,chartOfAccounts:chart([])},event);
  const expected = preview(draft);
  assert.deepEqual(expected.lines.map(l=>l.charges),[[500,200],[1500,200],[1500,200]]);
  const stored = post(data,draft);
  const {bill} = ledger(data,'S');
  assert.equal(expected.total,bill.total);
  assert.deepEqual(bill.lines.map(l=>l.charges),expected.lines.map(l=>l.charges));
  itemTax(data,'LOW',[rate('213',10)],[],true);
  assert.deepEqual(preview(stored),expected);
});
