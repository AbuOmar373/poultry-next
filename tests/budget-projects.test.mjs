import test from 'node:test';
import assert from 'node:assert/strict';
import { ledgerPostings } from '../app/accounts/_components/reports/gl-report.js';
import { farmRoute } from '../public/farm-routes.js';
import { compute, normalizeEvent } from '../lib/engine.mjs';
import { dimensionEntries } from '../public/accounting-dimensions.js';
import { setupFields } from '../app/accounts/_components/ledger/templates.js';
import { journalPayload } from '../app/accounts/_components/journals/editor.js';
import { editorLine } from '../app/accounts/_components/invoices/sales-editor.js';

const date='2025-01-01';
const farm=()=>({events:[],professional:[],baseCurrency:'KWD',mode:'demo',start:date,
  items:[{code:'F01',group:'feed',name:'علف',unit:'kg'}],locations:[{code:'MAIN'}],barns:[]});
const ledger=events=>compute({...farm(),events:events.map(e=>normalizeEvent(e,'KWD'))},'2025-01').journal;
const debit={account:'111',debit:'4.002'};
const credit={account:'406',credit:'2.001'};
const journal={date,type:'journal',ref:'JV',note:'تحليل',project:'مزرعة 1',lines:[debit,credit,{...credit,project:'مزرعة 2'}]};

test('يُفصل حساب القيد نفسه بحسب مشروع السطر ويبقى التوزيع بعد عكس القيد',()=>{
  const entries=ledger([journal,{date:'2025-01-02',ref:'RV',type:'reverse_journal',note:'عكس',journalRef:'JV'}]);
  assert.equal(entries.length,2);
  for (const entry of entries) {
    const parts=dimensionEntries(entry);
    assert.deepEqual(parts.map(p=>[p.project,p.lines.length]),[['مزرعة 1',2],['مزرعة 2',1]]);
    assert.equal(parts[1].lines[0][entry.ref==='JV'?'credit':'debit'],2001);
  }
  assert.throws(()=>ledger([{...journal,lines:[debit,credit,{...credit,project:journal.project}]}]),/تكرار الحساب/);
  for (const project of ['a'.repeat(161),'x\0y',[],{}]) {
    assert.throws(()=>normalizeEvent({...journal,project}));
    assert.throws(()=>normalizeEvent({...journal,lines:[{...debit,project},credit,credit]}));
  }
  assert.throws(()=>normalizeEvent({type:'capital',ref:'CAP',date,amount:'4',project:'مزرعة 1'}));
});

test('يحمل رابط دفتر الأستاذ مشروع بند الميزانية ويستبعد مشروع رأس القيد',()=>{
  const data={...farm(),events:[normalizeEvent(journal,'KWD')]};
  const state={...data,...compute(data,'2025-01')};
  const query=new URLSearchParams({voucher:'JV',account:'406',glFrom:date,glTo:date,
    glMulti:JSON.stringify({project:['مزرعة 2']})});
  const {params}=farmRoute('/accounts/general-ledger?'+query);
  const result=ledgerPostings({state,tr:String,params},state.month);
  assert.equal(result.error,'');
  assert.deepEqual(result.postings.map(row=>[row.project,row.credit]),[['مزرعة 2',2001]]);
});

test('تنتقل مشاريع الفواتير إلى تكلفة المبيعات والإشعار والمرتجع والمصروفات',()=>{
  const item={item:'F01',qty:2,price:'5.501',location:'MAIN'};
  const bill={date,party:'المورد',project:'A',lines:[item,{...item,project:'B'}]};
  const note={date:'2025-01-02',invoice:'SO',note:'تصحيح',lineNo:2};
  const entries=ledger([{...bill,type:'purchase',ref:'PO'},{...bill,type:'sale',ref:'SO'},
    {...note,type:'credit_note',ref:'CN',amount:'1.001'},{...note,type:'return_item',ref:'RT',qty:1},
    {date,type:'expense',ref:'EX',project:' C ',category:'صيانة',party:'المورد',admin:'yes',wages:'no',amount:'2'}]);
  const projects=ref=>entries.filter(row=>row.ref===ref).map(row=>row.project);
  assert.deepEqual(projects('PO'),['A','B']);
  assert.deepEqual(projects('SO'),['A','A','B','B']);
  assert.deepEqual(projects('EX'),['C']);
  for (const ref of ['RT','CN']) assert.deepEqual([...new Set(projects(ref))],['B']);
});

test('يعرض المحرر أسماء المشاريع النشطة والسابقة ويحتفظ بالمشروع على مستوى المسودة والبند',()=>{
  const state={...farm(),journal:[journal],salesDrafts:[{project:'جديد'}],professional:['submitted','cancelled']
    .map((status,i)=>({kind:'budget-document',against:'project',status,target:'وحدة '+i}))};
  const ctx={state,tr:String,sf:(name,label,options)=>({name,options})};
  for (const type of ['journal','sale','purchase','expense']) {
    const select=setupFields(type,ctx).find(f=>f.name==='project');
    assert.deepEqual(select.options.map(([name])=>name),['وحدة 0','مزرعة 1','مزرعة 2','جديد']);
  }
  assert(!setupFields('pay',ctx).some(f=>f.name==='project'));
  const form={dataset:{savingDraft:'yes'},querySelectorAll:()=>[{dataset:{line:'1'}},{dataset:{line:'4'}}]};
  const [,body]=journalPayload(form,{project:'مزرعة 1','row-4-project':'مزرعة 2'});
  assert.equal(body.action,'save');
  assert.equal(body.event.project,'مزرعة 1');
  assert.deepEqual(body.event.lines,[{},{project:'مزرعة 2'}]);
  assert.equal(editorLine({project:'مزرعة 2'},4,state).values['row-4-project'],'مزرعة 2');
});
