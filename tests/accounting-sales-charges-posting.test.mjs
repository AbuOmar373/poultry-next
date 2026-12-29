import test from 'node:test';
import assert from 'node:assert/strict';
import { compute, FarmError, normalizeEvent } from '../lib/engine.mjs';
import { professionalRecord, prepareProfessionalEvent, snapshotProfessional } from '../lib/professional-accounting.mjs';
import { invoiceTax, taxRevision } from '../public/professional-tax.js';
import { invoiceDocuments } from '../app/accounts/_components/parties/invoice-documents.js';

const date = '2025-01-01';
const month = '2025-01';
const goods = { item:'F', location:'MAIN', qty:'1', price:'115' };
const sale = { date, type:'sale', ref:'S', party:'عميل' };
const single = { ...sale, product:'item', ...goods };
const vat = { chargeType:'On Net Total', account:'213', rate:'15', includedInPrintRate:true };
const shipping = { chargeType:'Actual', account:'513', amount:'3', center:'SHIP', project:'SZ' };
const note = { date:'2025-01-02', type:'credit_note', ref:'CN', invoice:'S', note:'تصحيح' };

function farm() {
  return {
    start:date, barns:[], items:[{code:'F',group:'feed',name:'علف'}], locations:[{code:'MAIN'}], professional:[],
    events:[
      { date, type:'cost_center', ref:'SHIP', name:'الشحن' },
      { date, type:'purchase', ref:'PO', party:'مورد', ...goods, qty:'40', price:'4' },
    ],
  };
}
function define(data, code = 'T', values = {}, kind = 'sales-tax-template') {
  const i = data.professional.findIndex(row => row.code === code && row.kind === kind);
  const defaults = kind === 'sales-tax-template' ? {date,rows:[vat,shipping]} : {};
  const { record } = professionalRecord({kind,code,version:data.professional[i]?.version ?? 0,
    values:{name:code,...defaults,...values}},data);
  if (i === -1) data.professional.push(record);
  else data.professional[i] = record;
  return record;
}
function post(data, raw) {
  const {event,defaulted} = prepareProfessionalEvent(raw,data);
  const posted = normalizeEvent(event,data.baseCurrency);
  snapshotProfessional(posted,data,defaulted);
  data.events.push(posted);
  return posted;
}
function ledger(data) {
  const state = compute(data,month);
  for (const entry of state.journal) assert.equal(entry.lines.reduce((sum,l)=>sum+l.debit-l.credit,0),0,entry.ref);
  return state;
}
const invoice = (state, ref = 'S') => state.invoices.find(bill=>bill.ref === ref);
const entries = (state, ref) => state.journal.filter(j=>j.ref===ref).flatMap(j=>j.lines);

function verifyRetry(data, raw, stored) {
  const retry = prepareProfessionalEvent(raw, data, stored).event;
  assert.deepEqual(normalizeEvent(retry), normalizeEvent(stored));
}

test('قيد المبيعات يستخرج الضريبة المشمولة ويحمّل الشحن على حسابه ومركزه في الإشعارين', () => {
  const data = farm();
  data.professional.push({kind:'custom-dimension',code:'BR',name:'الفرع',options:[
    {code:'N',name:'الشمال'},{code:'S',name:'الجنوب'},
  ]});
  define(data,'T',{rows:[vat,{...shipping,dimensions:{BR:'S'}}]});
  const raw = {...single,qty:'3',taxTemplate:'T',dimensions:{BR:'N'}};
  const stored = post(data,{...raw,postedSalesTax:[{code:'T',rows:[]}]});
  assert.equal(stored.postedSalesTax[0].rows.length,2);
  const state = ledger(data);
  const bill = invoice(state);
  assert.deepEqual([bill.net,bill.tax,bill.total,bill.charges],[30000,4800,34800,[4500,300]]);
  assert.equal(state.report.result,29100);
  assert.equal(state.balances['213'],-4500);
  assert.equal(state.balances['513'],-300);

  // Repricing the template may never rewrite the invoice or a reversal.
  define(data,'T',{rows:[{...vat,rate:'5'}]});
  verifyRetry(data,raw,stored);
  post(data,{...note,amount:'30'});
  post(data,{...note,type:'debit_note',ref:'DN',amount:'30'});
  const adjusted = ledger(data);
  const taxes=invoiceDocuments({...adjusted,events:data.events},month,false).filter(doc=>doc.sale);
  assert.deepEqual(taxes.map(doc=>[doc.ref,doc.outputTax]),[['S',4500],['CN',-450],['DN',450]]);
  for (const [ref,debit,credit] of [['S',0,300],['CN',30,0],['DN',0,30]]) {
    const lines = entries(adjusted,ref);
    const fee = lines.find(l=>l.account==='513');
    assert.deepEqual([fee.debit,fee.credit,fee.center,fee.project,fee.dimensions.BR],[debit,credit,'SHIP','SZ','S']);
    assert.equal(lines.find(l=>l.account==='213').dimensions.BR,'N');
  }
  assert.equal(invoice(adjusted).balance,bill.total);
  assert.deepEqual(adjusted.balances,state.balances);
});

test('يُوزّع الرسم الثابت مرة واحدة بعد الخصم ويوزّع القالب العام على البنود ويحترم استثناءاتها', () => {
  const data = farm();
  data.events.push({type:'tax_template',ref:'LEGACY',appliesTo:'sale',percent:'7.5',date,name:'قديم'});
  define(data);
  const raw = {...sale,taxTemplate:'T',lines:[
    {...goods,listRate:'125',discountRate:'8'}, {...goods,qty:'2'}, {...goods,taxTemplate:'LEGACY'},
  ]};
  const stored = post(data,raw);
  assert.equal(stored.postedSalesTax.length,1);
  assert.deepEqual(stored.lines.map(line=>line.taxTemplate),['T','T','LEGACY']);
  verifyRetry(data,raw,stored);
  const state = ledger(data);
  const bill = invoice(state);
  assert.deepEqual(bill.lines.map(line=>[line.net,line.tax,line.charges]),[
    [10000,1600,[1500,100]], [20000,3200,[3000,200]], [11500,863,undefined],
  ]);
  assert.equal(bill.total,47163);
  assert.equal(state.report.receivables,bill.total);
  assert.equal(state.balances['513'],-300);
});

test('المرتجع والإشعار الجزئي يقفلان نصيب البند من الضرائب والرسوم بالعملتين رغم فرق التقريب', () => {
  const data = farm();
  define(data,'T',{rows:[vat,{...shipping,amount:'0.555'}]});
  data.events.push(
    {type:'fx_account',date,ref:'KWD-BANK',currency:'KWD',precision:3,fxName:'دينار'},
    {type:'fx_rate',date,ref:'KWD-RATE',currency:'KWD',purpose:'market',fxRate:'12.5'},
  );
  const item = {...goods,price:'11.5',taxTemplate:'T'};
  post(data,{...sale,invoiceRateRef:'KWD-RATE',lines:[item,{...item,qty:'2'}]});
  post(data,{...note,type:'return_item',ref:'RT',lineNo:2,qty:1});
  post(data,{...note,amount:'10',lineNo:2});
  const state = ledger(data);
  const bill = invoice(state);
  assert.deepEqual(bill.lines.map(l=>l.foreign.charges),[[1500,185],[3000,370]]);
  assert.deepEqual(bill.lines.map(l=>l.charges),[[1875,231],[3750,463]]);
  assert.deepEqual([bill.total,bill.balance,bill.foreign.total,bill.foreign.balance],[43819,14606,35055,11685]);
  const credits = ['RT','CN'].flatMap(ref=>entries(state,ref));
  const debits = account => credits.filter(l=>l.account===account).reduce((a,l)=>a+l.debit,0);
  assert.equal(debits('213'),3750);
  assert.equal(debits('513'),463);
  assert.equal(state.balances['513'],-231);
});

test('تسري الأولوية اليدوية فالقاعدة ففئة الصنف فالافتراضي مع كشف المعاينة القديمة وحماية إعادة الإرسال', () => {
  const data = farm();
  define(data,'T',{isDefault:true});
  const original = {...sale,lines:[goods,{...goods,taxRate:'0'}]};
  const saved = post(data,original);
  assert.deepEqual(saved.lines.map(l=>l.taxTemplate),['T',undefined]);
  assert.equal(invoice(ledger(data)).total,23300);
  data.items[0].salesTaxCategory='FEED';
  define(data,'CAT',{taxCategory:'FEED',rows:[{...vat,rate:'5',includedInPrintRate:false}]});
  const category = post(data,{...single,ref:'CATEGORY'});
  assert.equal(category.taxTemplate,'CAT');
  define(data,'RULE',{template:'T',party:single.party},'tax-rule');
  const suggested = invoiceTax(data,single);
  assert.equal(suggested.template,'T');
  const preview = {...single,ref:'AUTO',taxRate:suggested.percent,taxRevision:taxRevision(suggested)};
  const byRule = post(data,preview);
  assert.equal(byRule.taxTemplate,'T');
  // Saving a draft keeps the visible template code as well as the rule
  // revision. Submitting it unchanged must resolve the same rule.
  const draft = {...sale,party:single.party,ref:'DRAFT',lines:[{
    ...goods,taxTemplate:suggested.template,taxRevision:taxRevision(suggested),taxRate:suggested.percent,
  }]};
  const submitted = post(data,draft);
  assert.equal(submitted.lines[0].taxTemplate,'T');
  assert.throws(()=>prepareProfessionalEvent({...draft,party:'آخر'},data),FarmError);
  post(data,{...single,ref:'ZERO',taxRate:'0'});
  define(data,'T',{isDefault:true,rows:[{...shipping,amount:'5'}]});
  assert.throws(()=>prepareProfessionalEvent(preview,data),FarmError);
  assert.throws(()=>prepareProfessionalEvent(draft,data),FarmError);
  verifyRetry(data,original,saved);
  verifyRetry(data,preview,byRule);
  verifyRetry(data,draft,submitted);
  post(data,{...single,ref:'NEXT'});
  const state = ledger(data);
  assert.deepEqual(['S','CATEGORY','AUTO','ZERO','NEXT'].map(ref=>invoice(state,ref).total),
    [23300,12075,11800,11500,12000]);
  assert.equal(invoice(state,'DRAFT').total,11800);
});

test('لا يغيّر تنسيق النسبة المدخلة هوية الفاتورة عند إعادة إرسالها بعد تعديل القالب', () => {
  const data = farm();
  define(data,'T',{rows:[vat]});
  const choice = {taxTemplate:'T',taxRate:'15'};
  const raw = [{...single,...choice},{...sale,ref:'L',lines:[{...goods,...choice}]}];
  const stored = raw.map(event=>post(data,event));
  define(data,'T',{disabled:true});
  for (const [i,event] of raw.entries()) verifyRetry(data,event,stored[i]);
  assert.throws(()=>prepareProfessionalEvent(raw[0],data),FarmError);
  assert.deepEqual(ledger(data).invoices.slice(1).map(b=>b.total),[11500,11500]);
});

test('لا يعيد إشعار دائن جزئي إضافة رسم سبق عكسه عند توزيع فروق التقريب على ثلاثة حسابات', () => {
  const data = farm();
  const accounts = ['213','513','519'];
  define(data,'T',{rows:accounts.map(account=>({chargeType:'Actual',account,amount:'0.01'}))});
  post(data,{...single,price:'1',qty:'3',taxTemplate:'T'});
  const refs = ['CN1','CN2','CN3'];
  for (const ref of refs) post(data,{...note,ref,amount:'1'});
  const state = ledger(data);
  for (const ref of refs) {
    const charges = entries(state,ref).filter(l=>accounts.includes(l.account));
    assert.deepEqual(charges.map(line=>[line.debit,line.credit]),[[1,0]]);
  }
  assert.equal(invoice(state).balance,0);
  for (const account of accounts) assert.equal(state.balances[account],0);
});

test('تغلق الإشعارات الجزئية الفاتورة حتى عندما يساوي نصيب كل إشعار من الرسم نصف هللة', () => {
  const data = farm();
  define(data,'T',{rows:[{...shipping,amount:'0.02'}]});
  post(data,{...single,price:'0.16',taxTemplate:'T'});
  const refs = ['C1','C2','C3','C4'];
  for (const ref of refs) post(data,{...note,ref,amount:'0.04'});
  const state = ledger(data);
  assert.equal(invoice(state).balance,0);
  assert.equal(state.balances['513'],0);
  const amounts = refs.map(ref=>entries(state,ref).find(line=>line.account==='112').credit);
  assert.deepEqual(amounts.toSorted(),[4,4,5,5]);
});
