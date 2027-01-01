import assert from 'node:assert/strict';
import test from 'node:test';
import {budgetLedger,budgetUsage,budgetViolations} from '../public/budget-controls.js';
import {projectedCommitments} from '../public/budget-commitments.js';
import {open} from '../app/accounts/_components/ledger/budget-documents.js';

const date='2026-02-03',month='2026-02',account='513';
const setup=[['ROOT'],['SRC','ROOT'],['DST','ROOT'],['MAIN','SRC'],['A','SRC'],['B','DST']]
  .map(([ref,parentCenter])=>({type:'cost_center',ref,parentCenter}));
const centerAllocation=[{center:'A',ppm:40_000_000,bps:4000},{center:'B',ppm:60_000_000,bps:6000}];
const move={date,ref:'EXP',center:'MAIN',centerAllocation,dimensions:{REG:'N'},project:'P',
  lines:[{account,debit:1001,credit:0},{account:'111',debit:0,credit:1001}]};
const doc=(target,amount=1001,extra={})=>({kind:'budget-document',status:'submitted',account,code:target,
  against:'center',target,amount,from:'2026-01',to:'2026-12',frequency:'yearly',
  periods:[{from:'2026-01',to:'2026-12',amount,percent:'100'}],
  controls:{actual:{annual:'stop',period:'ignore'}},...extra});
const farm=(journal,professional=[])=>({month,setup,journal,professional,accounts:{513:['مصروف','expense']}});

test('تخضع الحركة لحد المركز الرئيسي وحصص المستفيدين دون تكرار الأصول المشتركة أو المشروع أو الأبعاد',()=>{
  const budgets=[doc('MAIN',1000),doc('A',400),doc('B',600),doc('ROOT'),doc('SRC'),doc('DST',601),
    doc('P',1001,{against:'project'}),doc('N',1001,{against:'dimension',dimension:'REG'})];
  const state=farm([move],budgets);
  assert.deepEqual(budgets.map(row=>budgetUsage(state,row).actual),[1001,400,601,1001,1001,601,1001,1001]);
  const before=farm([],budgets);
  assert.deepEqual(budgetViolations(before,state).map(v=>[v.code,v.amount,v.allowed]),
    [['MAIN',1001,1000],['B',601,600]]);
  const reverse={...move,ref:'REV',lines:move.lines.map(line=>({...line,debit:line.credit,credit:line.debit}))};
  const reversed=farm([move,reverse],budgets);
  assert(budgets.every(row=>budgetUsage(reversed,row).actual===0));
  assert.deepEqual(budgetViolations(state,reversed),[]);
  assert.deepEqual(budgetViolations(reversed,state).map(v=>v.code),['MAIN','B']);
});

test('يحترم فحص الميزانية مركز كل بند ولا يعيد تفسير التوزيعات التاريخية',()=>{
  const state=farm([{...move,center:'B',centerAllocation:undefined,lines:[
    {account,center:'MAIN',centerAllocation,debit:1001,credit:0},{account,debit:10,credit:0},
    {account:'111',debit:0,credit:1011}]}]);
  assert.deepEqual(['MAIN','A','B','ROOT'].map(key=>budgetUsage(state,doc(key)).actual),[1001,400,611,1011]);
  const previous=farm([{...move,centerAllocation:centerAllocation.map(({center,bps})=>({center,bps}))}]);
  assert.deepEqual(['MAIN','A','B','ROOT'].map(key=>budgetUsage(previous,doc(key)).actual),[0,400,601,1001]);
});

test('تنفيذ أمر الشراء بسنده الموزع يحرر مبلغ الالتزام في النطاق المطابق فقط',()=>{
  for (const [target,actual] of [['MAIN',1001],['ROOT',1001],['SRC',1001],['A',400],['B',601],['DST',601]]) {
    const order={kind:'budget-commitment',type:'order',code:'O',reference:'PO',target,account,
      against:'center',date:'2026-01-01',amount:1500};
    const budget=doc(target,1500,{controls:{cumulative:{annual:'stop',period:'stop'}}});
    const before=farm([],[budget,order]);
    const state={...before,journal:[move],events:[{type:'purchase',date,ref:move.ref,purchaseOrder:'PO'}]};
    assert.equal(projectedCommitments(state)[1].fulfilled,actual);
    assert.deepEqual(budgetUsage(state,budget),{actual,ordered:1500-actual,requested:0,combined:1500,allocated:1500});
    assert.deepEqual(budgetViolations(before,state),[]);
    assert.equal(projectedCommitments({...state,events:[{...state.events[0],voided:true}]})[1].fulfilled,0);
  }
});

test('يفتح رابط ميزانية المصدر السند الموزع في الأستاذ ويحتفظ رابط المستفيد بمرشح المركز',()=>{
  for (const target of ['MAIN','A','ROOT']) {
    const budget=doc(target),state=farm([move],[budget]);
    assert.equal(budgetLedger(state,budget)[0].allocated===true,target==='MAIN');
    const links=[];
    open({state,month,tr:String,E:String,M:String,monthName:String,table:()=>'',dialog:()=>{},
      link:(view,label,filters)=>links.push({view,label,filters})},'acc-bdoc-detail',target);
    assert.equal(links.length,1);
    assert.equal(links[0].view,'general-ledger');
    assert.equal(links[0].filters.center,target==='MAIN'?undefined:target);
    assert.equal(links[0].filters.voucher,'EXP');
    assert.equal(links[0].filters.glFrom,date);
    assert.equal(links[0].filters.account,account);
  }
});
