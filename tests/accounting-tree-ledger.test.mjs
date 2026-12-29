import assert from 'node:assert/strict';
import test from 'node:test';
import { farmRoute } from '../public/farm-routes.js';
import { accountTypes } from '../public/account-types.js';
import { accountTypeLabels } from '../app/accounts/_components/ledger/account-types.js';
import { extraAccountingFields } from '../app/accounts/_components/ledger/forms.js';
import { templateInput } from '../app/accounts/_components/ledger/templates.js';
import { accountingReport, exportAccountingReport } from '../app/accounts/_components/reports/financial.js';

const chartOfAccounts = [
  {code:'11', group:'asset', name:'النقد', isGroup:true},
  {code:'12', group:'asset', name:'البنوك <تجربة>', number:'1200', isGroup:true, parent:'11'},
  {code:'13', group:'asset', name:'فارغ', isGroup:true, parent:'11'},
  {code:'111', group:'asset', name:'الصندوق', parent:'11'},
  {code:'120', group:'asset', name:'البنك', number:'9001', parent:'12'},
  {code:'140', group:'asset', name:'مخزون'},
  {code:'301', group:'equity', name:'رأس المال'},
];
const entry = (date, ref, account, debit, book) => ({ date,ref,desc:ref,book,lines:[
  {account,debit,credit:0},{account:'301',debit:0,credit:debit},
] });
const state = {
  chartOfAccounts,
  trial:chartOfAccounts.filter(row=>!row.isGroup).map(({code:account, name, group})=>({account,name,group})),
  month:'2026-05',history:['2026-03','2026-04','2026-05'].map(month=>({month})),
  professional:[
    {kind:'fiscal-year', from:'2026-04', to:'2027-03'},
    {kind:'account-category', code:'banks', name:'مصارف', group:'asset', accounts:['120','140']},
  ],
  setup:[{type:'finance_book', ref:'MAIN', name:'رئيسي'}],
  journal:[
    entry('2026-03-15','OLD','120',1500,'MAIN'),
    entry('2026-04-02','CASH','111',2400),
    entry('2026-04-08','BANK','120',3100,'MAIN'),
    entry('2026-05-01','INVENTORY','140',7000,'MAIN'),
  ],
  events:[],
};
const context = (account, filters = '') => ({
  state,tr:String,csv:(_,heads,rows)=>rows,
  params:farmRoute('/accounts/general-ledger?account='+account+'&from=2026-04'+filters).params,
});
const ledger = (account, filters) => exportAccountingReport('general-ledger',context(account,filters));

test('يعرض السداد الحسابات النقدية القابلة للترحيل فقط ويراعي افتراضي طريقة الدفع', () => {
  const chart = [
    {code:'111',cash:true,name:'الصندوق'},
    {code:'120',cash:true,number:'BANK-1',name:'البنك'},
    {code:'121',cash:true,disabled:true},
    {code:'122',cash:true,frozen:true},
    {code:'13',isGroup:true,frozen:true},
    {code:'131',isGroup:true,parent:'13'},
    {code:'132',cash:true,parent:'131'},
    {code:'14',isGroup:true,disabled:true},
    {code:'141',cash:true,parent:'14'},
    {code:'112',name:'العملاء'},
  ];
  const field = (method, fallback='111') => extraAccountingFields('pay', {
    tr:String, nf:name=>({name}), sf:(name,label,options,value,required)=>({name,label,options,value,required}),
    state:{chartOfAccounts:chart,accountingSettings:{cashAccount:fallback},
      professional:[{kind:'policy',paymentMode:'WIRE'}],
      setup:[{type:'payment_mode',ref:'WIRE',name:'تحويل',defaultAccount:method}]},
  }).find(f=>f.name==='cashAccount');
  const bank = field('120');
  assert.equal(bank.required,true);
  assert.deepEqual(bank.options,[['111','111 · الصندوق'],['120','BANK-1 · البنك']]);
  assert.equal(bank.value,'120');
  assert.equal(field(undefined,'120').value,'120');
  assert.equal(field('132').value,'');
  assert.equal(field(undefined,'141').value,'');
});

test('يبدأ التحصيل بالبنك 111 ويحمي الحسابات الموقوفة حتى لو بقي خيار واحد', () => {
  const bank = { code:'111', name:'البنك', cash:true };
  const cash = { code:'1001', name:'الصندوق', cash:true };
  const state = {
    accountingSettings:{cashAccount:'1001'},
    setup:[{type:'payment_mode',ref:'CASH',name:'نقدي',defaultAccount:'1001'}],
  };
  const receipt = chartOfAccounts => extraAccountingFields('receive', {
    tr:String, sf:(name,label,options,value,required)=>({name,label,options,value,required}),
    state:{...state,chartOfAccounts},
  }).find(f=>f.name==='cashAccount');
  const account = receipt([bank, cash]);
  assert.equal(account.label,'حساب التحصيل');
  assert.equal(account.value,'111');
  assert.equal(account.required,true);
  assert.equal(receipt([bank]).value,'111');
  const blocked = receipt([{...bank,parent:'11'}, {code:'11',isGroup:true,frozen:true}, cash]);
  assert.deepEqual(blocked.options,[['1001','1001 · الصندوق']]);
  assert.equal(blocked.value,'');
  const form = {dataset:{type:'receive'},elements:{cashAccount:account}};
  templateInput({form,name:'paymentMode',value:'CASH'},state);
  assert.equal(account.value,'1001');
  templateInput({form,name:'paymentMode',value:''},state);
  assert.equal(account.value,'111');
});

test('تحافظ أنواع الحسابات وخيارات السداد على القيم الداخلية عند الترجمة وتحديث الرقم', () => {
  const labels = accountTypeLabels(key=>'translated '+key);
  assert.deepEqual(Object.keys(labels),accountTypes);
  assert.equal(new Set(Object.values(labels)).size,accountTypes.length);
  assert.ok(Object.values(labels).every(label=>label.startsWith('translated ')));
  const [cash] = extraAccountingFields('capital',{
    tr:String,sf:(name,label,options,selected)=>({name,options,selected}),
    state:{accountingSettings:{cashAccount:'120'},chartOfAccounts:[
      {code:'111',name:'الصندوق',cash:true},
      {code:'120',name:'البنك',cash:true,number:'9001'},
    ]},
  });
  assert.deepEqual(cash,{name:'cashAccount',options:[['111','111 · الصندوق'],['120','9001 · البنك']],selected:'120'});
});

test('يتضمن أستاذ المجموعة أرصدة الفروع الافتتاحية وحركات الفترة دون الحسابات المجاورة', () => {
  const root = ledger('asset');
  assert.deepEqual(root.at(-1).slice(5,9),[125,0,140,0]);
  const parent = ledger('11');
  assert.deepEqual(parent.at(-1).slice(5,9),[55,0,70,0]);
  assert.deepEqual(parent.slice(0,-1).map(row=>row[1]),['','CASH','BANK']);
  assert.deepEqual(parent[0].slice(7,9),[15,0]);
  const bank = ledger('12');
  assert.deepEqual(bank,ledger('120'));
  assert.deepEqual(bank.at(-1).slice(5,9),[31,0,46,0]);
  assert.equal(bank[1][4],'9001 · البنك');
  assert.deepEqual(ledger('13').at(-1).slice(5,9),[0,0,0,0]);
  for (const filters of ['&book=MAIN','&category=banks']) {
    assert.deepEqual(ledger('11',filters).at(-1).slice(5,9),[31,0,46,0]);
  }
});

test('يبدأ الأستاذ من أول شهر مسجّل عند فتح الدليل لسنة بدأت قبل المزرعة', () => {
  const ctx = context('11');
  ctx.state = {...state, professional:[]};
  ctx.params.set('from','2026-01');
  const rows = exportAccountingReport('general-ledger',ctx);
  assert.deepEqual(rows.slice(0,-1).map(row=>row[1]),['OLD','CASH','BANK']);
  assert.deepEqual(rows.at(-1).slice(5,9),[70,0,70,0]);
});

test('يحتفظ التصفح بمعرّف الحساب والفترة ويعرض الرقم المحدّث، ويقتصر التصنيف الجذري على الأستاذ', () => {
  const E = value => String(value).replaceAll('<','&lt;').replaceAll('>','&gt;');
  const html = accountingReport('general-ledger',{
    ...context('12','&book=MAIN'),E,monthName:String,M:String,panel:(...args)=>args.join(' '),
    table:(_,rows)=>rows.flat().join(' '),link:(_,label,filters)=>E(label)+'?'+new URLSearchParams(filters),
  });
  assert.match(html,/value="12" selected>[^<]*1200 · البنوك &lt;تجربة&gt;/);
  assert.match(html,/9001 · البنك\?account=120&from=2026-04&book=MAIN/);
  for (const root of ['asset','liability','equity','income','expense']) {
    assert.equal(context(root).params.get('account'),root);
    assert.equal(farmRoute('/accounts/bank-transactions?account='+root).params.has('account'),false);
  }
});
