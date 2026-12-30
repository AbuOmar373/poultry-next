import assert from 'node:assert/strict';
import test from 'node:test';
import {compute,interpolate,TYPES} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {partyExport} from '../app/accounts/_components/parties/statements.js';
import {salesPreferences,salesRegister,exportSales} from '../app/accounts/_components/invoices/sales-register.js';
import {installmentRows} from '../app/accounts/_components/ledger/payment-terms.js';

const start = '2026-04-01', month = '2026-04';
const purchase={type:'purchase',ref:'PO',date:start,item:'F01',location:'MAIN',qty:'5',price:'10',party:'Supplier'};
const sale={...purchase,type:'sale',product:'item',ref:'A',qty:'1',price:'20',party:'Alice',taxRate:'15'};
const events = [
  purchase,sale,{...sale,ref:'B',party:'Bob'},
  {date:'2026-04-02',type:'receive',invoice:'A',ref:'REC',amount:'3',cashAccount:'111'},
  {date:'2026-04-03',type:'journal',ref:'WO',note:'AR',postedWriteOff:{side:'ar',refs:['A','B']},
    lines:[{account:'112',credit:'20'},{account:'112',credit:'23'},{account:'519',debit:'43'}]},
  {date:'2026-04-04',type:'journal',ref:'RELIEF',note:'AP',postedWriteOff:{side:'ap',refs:['PO']},
    lines:[{account:'211',debit:'50'},{account:'406',credit:'50'}]},
];
function context(view,options={},reversed=false) {
  const seed={start,mode:'live',name:'Test',items:[{code:'F01',name:'Feed',group:'feed',unit:'kg'}],
    locations:[{code:'MAIN',name:'Main'}],barns:[],events:reversed ?
      [...events,{date:'2026-04-05',type:'reverse_journal',ref:'REV',note:'Undo',journalRef:'WO'}] : events};
  const state={...seed,...compute(seed,month)};
  const {params}=farmRoute('/accounts/'+view+'?'+new URLSearchParams(options));
  return {state,month,view,params,TYPE:TYPES,tr:interpolate,sales:salesPreferences(view==='purchase-invoices'),
    today:()=>month+'-30',monthName:String,F:String,E:String,M:String,eventBtn:String,link:String,pill:String,
    btn:String,refText:String,csv:(_,heads,rows)=>rows.map(r=>Object.fromEntries(heads.map((key,i)=>[key,r[i]])))};
}

test('شطب ذمم أطراف متعددة في قيد واحد لا ينسب للعميل حركة غيره وعكسه يستعيد كشفه',()=>{
  for (const [page,party,invoice,amount] of [
    ['customers','Alice','A',20],['customers','Bob','B',23],['suppliers','Supplier','PO',50],
  ]) {
    const rows=partyExport(context(page,{party}));
    const ar=page==='customers';
    assert.equal(rows.at(-1)['الرصيد'],0);
    assert.equal(rows.at(-1)[ar?'دائن':'مدين'],amount);
    assert.equal(rows.at(-1)['الفاتورة'],invoice);
    const restored=partyExport(context(page,{party},true));
    assert.equal(restored.at(-1)['الرصيد'],ar?amount:0);
    if (ar) assert.deepEqual(restored.slice(-2).map(row=>row['المرجع']),['WO','REV']);
  }
});

test('يفصل سجل الفواتير وجدول الأقساط الشطب عن السداد والضريبة',()=>{
  const ctx=context('sales-invoices',{status:'written_off'});
  assert.equal(ctx.params.get('status'),'written_off');
  const report=salesRegister(ctx);
  assert.equal(report.rows.length,2);
  const rows=exportSales(ctx,report);
  const bill=rows.find(row=>row['الفاتورة']==='A');
  assert.deepEqual([bill['المسدد'],bill['الضريبة'],bill['المبلغ المشطوب'],bill['الباقي'],bill['قيد شطب']],[3,3,20,0,'WO']);
  const terms=installmentRows(ctx.state.invoices.find(i=>i.ref==='A'),{installments:[{days:0,percent:50},{days:7,percent:50}]});
  assert.deepEqual(terms.map(r=>[r.due,r.paid,r.writtenOff,r.balance]),[[1150,300,850,0],[1150,0,1150,0]]);
  assert.equal(salesRegister(context('sales-invoices',{status:'written_off'},true)).rows.length,0);
});
