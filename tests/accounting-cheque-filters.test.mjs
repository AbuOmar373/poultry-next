import test from 'node:test';
import assert from 'node:assert/strict';
import {farmRoute} from '../public/farm-routes.js';
import {chequeReport} from '../app/accounts/_components/banking/cheque-report.js';
import {printReference} from '../app/accounts/_components/banking/cheque-register.js';

test('حفظ فلاتر الشيكات ومراعاة الفترة ومجال الحساب النقدي والمحفظة',()=>{
  const route='/accounts/cheque-register';
  const params='desk=professional&fxAccount=111&chView=in&chState=partial&chFrom=2025-01-01&chTerm=Cheque';
  assert.deepEqual(new URLSearchParams(farmRoute(route+'?'+params).url.split('?')[1]),new URLSearchParams(params));
  for (const query of ['chFrom=2025-02-29','chFrom=2025-02-01&chTo=2025-01-31','chState=unknown',
    'account=111&fxAccount=111','chView=unknown','chCurrency=123','chTerm=%00'])
    assert.match(farmRoute(route+'?'+query).url,/chInvalid=1/);
  assert.equal(farmRoute('/accounts/payments?chTerm=x').url,'/accounts/payments');
});

test('الاستحقاق والمطابقة الجزئية والاستعلام بتاريخ الكشف وفصل إجمالي كل عملة',()=>{
  const date='2025-01-07',due='2025-01-15',cleared='2025-01-22';
  const state={chartOfAccounts:[{code:'111',cash:true}],journal:[],accounts:{'111':['Cash']},
    fx:{accounts:[{ref:'111',currency:'KWD',precision:3}],movements:[]},
    banking:{profiles:[],eligible:[],cheques:[]},
    setup:[{type:'payment_mode',ref:'BOOK',name:'Book',modeType:'bank',isCheque:true}],
    paymentEntries:[{ref:'REC',type:'receive',paymentMode:'BOOK',referenceNo:'0001',referenceDate:due,party:'أحمد'},
      {ref:'PAY',type:'pay',paymentMode:'BOOK',referenceNo:'0002',referenceDate:'2025-02-01'}],
    clearances:[{ref:'MATCH',transactionRef:'REC',cashAccount:'111',allocatedAmount:25,date:cleared}]};
  state.journal.push({ref:'REC',date,lines:[{account:'111',debit:100,credit:0}]});
  state.fx.movements.push({ref:'PAY',date,units:-1001,fxAccount:'111',equivalent:1251});
  const report=query=>chequeReport(state,new URLSearchParams(query),'2025-01-31');
  const totals=report('').totals;
  assert.deepEqual(totals.map(t=>[t.currency,t.in,t.out,t.left]).sort(),[['KWD',0,1001,1001],['SAR',100,0,75]]);
  assert.equal(report('chTerm=احمد&chState=partial&account=111').rows[0].matched,25);
  assert.equal(report('chState=future&fxAccount=111').rows[0].net,1001);
  assert.equal(report('chFrom='+cleared+'&chTo='+cleared+'&chBasis=clearance').rows.length,1);
  assert.equal(report('chFrom='+cleared+'&chTo='+cleared+'&chBasis=posting').rows.length,0);
  assert.equal(report('chTerm=٠٠٠١&chState=due').rows.length,1);
  assert.equal(report('chView=in&chCurrency=KWD').rows.length,0);
});

test('القيد ذو المستفيدين لا يطبع شيكًا مجمعًا لأحدهما',()=>{
  const state={chartOfAccounts:[{code:'111',cash:true}],accounts:{'111':['Bank']},
    banking:{templates:[{ref:'PRINT'}],cheques:[],profiles:[],eligible:[]},
    setup:[{type:'payment_mode',modeType:'bank',ref:'BOOK',name:'Book',isCheque:true}],
    journal:[{ref:'J',date:'2025-01-04',lines:['A','B'].map((_,i)=>({account:'111',debit:0,credit:100,lineNo:i+1}))}],
    journalEntries:[{type:'journal',ref:'J',paymentMode:'BOOK',referenceNo:'009',referenceDate:'2025-01-04',
      lines:[{party:'A'},{party:'B'}]}]};
  const [row]=chequeReport(state).rows;
  assert.equal(row.payee,'');
  assert.deepEqual(row.parties,['A','B']);
  assert.equal(printReference({state,dialog:()=>assert.fail('Combined print')},row.key),undefined);
});
