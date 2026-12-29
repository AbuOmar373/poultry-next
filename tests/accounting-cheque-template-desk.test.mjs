import assert from 'node:assert/strict';
import test from 'node:test';
import {farmRoute} from '../public/farm-routes.js';
import {filteredTemplates,printTemplates} from '../app/accounts/_components/banking/cheque-templates.js';
import {paymentCheque} from '../app/accounts/_components/payments/details.js';
import {open} from '../app/accounts/_components/banking/instruments.js';
import {standardCheque} from '../public/cheque-layout.js';

test('فلاتر القوالب مستقلة عن السجل وتراعي المسودات والنسخ المنشورة',()=>{
  const template={date:'2025-01-01',name:'بنك 2',ref:'A',...standardCheque};
  const second={...template,name:'الفرع',ref:'B',paper:'A4',date:'2025-02-01'};
  const published={...template,name:'المصرف القديم'};
  const state={chequeTemplates:[
    {ref:'A',template,dirty:true,format:{template:published}},
    {ref:'B',template:second,dirty:true},
  ]};
  const page='/accounts/cheque-templates';
  const filter=query=>filteredTemplates(state,farmRoute(page+'?'+query).params).map(t=>t.ref);
  assert.deepEqual(filter('cpTerm=بنك+٢&cpStatus=changed'),['A']);
  assert.deepEqual(filter('cpTerm=القديم'),['A']);
  assert.deepEqual(filter('cpRef=B'),['B']);
  assert.deepEqual(filter('cpRef=missing'),[]);
  assert.deepEqual(filter('cpPaper=A4&cpStatus=draft'),['B']);
  assert.deepEqual(filter('cpStatus=published'),[]);
  assert.deepEqual(filter('cpOrder=recent'),['B','A']);
  assert.deepEqual(filter('cpOrder=old'),['A','B']);
  assert.equal(farmRoute(page+'?cpStatus=no&cpPaper=big&cpOrder=x&cpTerm=%00').url,page);
  assert.equal(farmRoute('/accounts/cheque-register?cpTerm=test&cpRef=B').url,'/accounts/cheque-register');
  assert.deepEqual(printTemplates(state,true),[published]);
  assert.deepEqual(printTemplates(state),[published,second]);
});

test('يبقى تخطيط إعادة الطباعة الأصلي حتى إذا نُشر تنسيق جديد بالمرجع نفسه',()=>{
  const first={...standardCheque,name:'First',ref:'A',date:'2025-01-01'};
  const second={...first,name:'Revised',dateLeft:142};
  const recent={...second,name:'Published',dateLeft:145};
  const cheque={ref:'C',templateRef:'A',payee:'Person',chequeDate:'2025-01-12',value:5000};
  const state={mode:'live',banking:{templates:[first],cheques:[cheque]},
    chequeTemplates:[{ref:'A',template:recent,format:{template:recent},dirty:false}]};
  let html;
  const ctx={state,E:String,tr:String,F:String,btn:String,dialog:(title,hint,body)=>{html=body;}};
  open(ctx,'acc-banking-print','C');
  assert.match(html,/data-cheque-date[^>]*left:150mm/);
  cheque.printTemplate=second;
  open(ctx,'acc-banking-print','C');
  assert.match(html,/data-cheque-date[^>]*left:142mm/);
  open(ctx,'acc-banking-format','A');
  assert.match(html,/data-cheque-date[^>]*left:145mm/);
});

test('تستخدم شيكات السندات صافي حركات بنك واحد بعملة الحساب بعد الاستقطاع',()=>{
  const fx=units=>({bank:[{fxAccount:'KW',units}]});
  const r={kind:'posted',side:'ap',ref:'P',refs:['P','P-2'],party:'المورد',event:{fxAccount:'KW',party:'المورد'},
    currency:'KWD',digits:3,amount:10000,net:10600,parts:[fx(-4505),fx(-4500)],referenceNo:'01',referenceDate:'2025-01-02'};
  assert.deepEqual(paymentCheque(r),{payee:'المورد',chequeDate:'2025-01-02',chequeNo:'01',fxAccount:'KW',
    net:9005,paymentCurrency:'KWD',paymentPrecision:3});
  const received={...r,side:'ar',digits:2,currency:'USD',parts:[fx(2500),fx(1000)]};
  assert.equal(paymentCheque(received).net,350);
  for (const patch of [{transfer:true},{kind:'draft'},{kind:'cancelled'},{parts:[fx(-1)]},{parts:[fx(1),fx(-1)]},
    {parts:[fx(-1),{...fx(-1),cheque:{}}]},{parts:[fx(-1),{...fx(-1),doc:{party:'آخر'}}]},
    {event:{fxAccount:'EUR'}},{parts:[fx(-1),fx(-1)],digits:2}])
    assert.equal(paymentCheque({...r,...patch}),undefined);
});
