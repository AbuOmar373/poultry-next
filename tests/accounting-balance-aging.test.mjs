import assert from 'node:assert/strict';
import test from 'node:test';
import {compute} from '../lib/engine.mjs';
import {farmRoute} from '../public/farm-routes.js';
import {renderBalanceAging} from '../app/accounts/_components/parties/balance-aging.js';
import {generalLedger} from '../app/accounts/_components/reports/gl-report.js';

const start='2025-01-01',month='2025-03';
const flags='trialBasis,closingRate,unclosed,showOpening,allBooks';
function farm(events,extra={}) {
  const data={mode:'demo',name:'Farm',start,barns:[],locations:[],items:[],events,...extra};
  return {...data,...compute(data,month)};
}
function context(state,view,account,fields={}) {
  const query=new URLSearchParams({account,glFrom:'2025-02-01',glTo:'2025-02-10',glFlags:flags,...fields});
  const {params}=farmRoute('/accounts/'+view+'?'+query);
  return {state,view,params,tr:(s,args)=>s.replace('{date}',args?.date),E:x=>String(x).replaceAll('<','&lt;'),
    F:(v,d)=>v.toFixed(d),panel:(...args)=>args.join(' '),table:(...args)=>JSON.stringify(args),
    link:(page,title,filters)=>page+'?'+new URLSearchParams(filters),csv:(name,heads,rows)=>({name,heads,rows})};
}
function check(ctx) {
  const {rows,heads}=renderBalanceAging(ctx,true);
  const gl=generalLedger({...ctx,ledgerDetails:true},month);
  assert.equal(gl.error,'');
  for (const row of rows) assert.equal(row.length,heads.length);
  const net=rows.reduce((sum,row)=>sum+Math.round(row.at(-1)*10**gl.fxPrecision),0);
  assert.equal(net,ctx.view==='receivables'?gl.total.closing:0-gl.total.closing);
  return rows;
}

test('تعرض الذمم رصيد تاريخ المركز المالي قبل السداد اللاحق وتفصل حركة الفترة عن الأعمار',()=>{
  const state=farm([
    {type:'open_due',date:start,ref:'AR',party:'<A>',dueDate:'2025-01-10',amount:'100',direction:'ar'},
    {type:'receive',date:'2025-02-10',ref:'R',amount:'30',invoice:'AR'},
    {type:'receive',date:'2025-02-11',ref:'LATE',amount:'70',invoice:'AR'},
  ]);
  assert.equal(state.invoices[0].balance,0);
  const ctx=context(state,'receivables','112');
  assert.deepEqual(check(ctx),[['112','SAR','AR','<A>',start,'2025-01-10',31,'٣١–٦٠ يومًا',70]]);
  const page=renderBalanceAging(ctx);
  assert.match(page,/&lt;A>/);
  assert.ok(page.includes('general-ledger?'+ctx.params));
  assert.doesNotMatch(page,/<A>|NaN|undefined/);
  const movements=context(state,'receivables','112',{glFlags:flags+',noOpening'});
  assert.deepEqual(check(movements),[['112','SAR','AR','<A>',start,'2025-01-10',-30]]);
  assert.doesNotMatch(renderBalanceAging(movements),/أيام التأخير|العمر/);
  assert.deepEqual(check(context(state,'receivables','112',{glTo:'2025-02-11'})),[]);
});

test('يفصل الموردين عن الأجور ويربط تعديل الأصل بذمة المورد في تاريخ القيد',()=>{
  const state=farm([
    {type:'open_due',date:start,ref:'W',direction:'wages',amount:'20',party:'Worker'},
    {type:'asset',ref:'BUY',date:start,code:'A',name:'Pump',category:'equipment',
      amount:'610',lifeMonths:'2',readyNow:'yes',party:'Vendor',barn:'B'},
    {type:'asset_edit',ref:'EDIT',previousRef:'BUY',asset:'A',date:'2025-02-07',
      category:'equipment',amount:'626',lifeMonths:'2',residual:'0',allocationScope:'single',barn:'B'},
  ],{barns:[{code:'B',name:'Barn'}]});
  const supplier=fields=>check(context(state,'payables','211',fields)).map(r=>[r[2],r[3],r.at(-1)]);
  assert.deepEqual(supplier({glTo:'2025-02-06'}),[['BUY','Vendor',610]]);
  assert.deepEqual(supplier(),[['BUY','Vendor',626]]);
  assert.deepEqual(check(context(state,'payables','212')).map(r=>[r[2],r.at(-1)]),[['W',20]]);
  assert.match(renderBalanceAging(context(state,'receivables','211')),/لا توجد حسابات مطابقة/);
});

test('يحافظ الحساب المخصص على الطرف والأرصدة العكسية وغير المعيّنة وسعر نهاية التقرير',()=>{
  const account='1601',date='2025-02-07';
  const lines=[{account,party:'A',credit:1234,debit:0},{account,debit:345,credit:0}];
  const journal=[{ref:'J',date,center:'B',lines},{ref:'X',date,center:'C',lines}];
  const state={mode:'demo',start,month,trial:[{account,group:'liability',name:'AP'}],
    chartOfAccounts:[{code:account,accountType:'Payable',group:'liability'}],
    events:journal.map(row=>({...row,type:'journal'})),journal,
    setup:['B','C'].map(ref=>({type:'cost_center',ref})),
    fx:{accounts:[{currency:'KWD',precision:3}],rates:[
      {date:start,purpose:'market',currency:'KWD',fxRate:1},
      {date:'2025-03-31',purpose:'market',currency:'KWD',fxRate:10},
    ]}};
  const ctx=context(state,'payables',account,{glCurrency:'KWD',glRateDate:'2025-03-31',
    glMulti:JSON.stringify({center:['B']})});
  assert.deepEqual(check(ctx),[
    [account,'KWD','J','A',date,'','','دون تحديد',1.234],
    [account,'KWD','J','دون تحديد',date,'','','الرصيد المدين',-0.345],
  ]);
  assert.match(renderBalanceAging(ctx),/0\.889/);
  state.events[0].dueDate='2025-02-09';
  assert.deepEqual(check(ctx)[0].slice(5,8),['2025-02-09',1,'١–٣٠ يومًا']);
  const reversal={ref:'REV',date:'2025-02-10',center:'B'};
  state.events.push({...reversal,type:'reverse_journal',journalRef:'J'});
  state.journal.push({...reversal,lines:lines.map(({debit,credit})=>({account,debit:credit,credit:debit}))});
  assert.deepEqual(check(ctx),[]);
});
