import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEvent,compute } from '../lib/engine.mjs';
import { prepareProfessionalEvent } from '../lib/professional-accounting.mjs';
import { open, payload,render } from '../app/accounts/_components/ledger/templates.js';
import { statementTemplates } from '../app/accounts/_components/reports/statement-templates.js';
import { profitReport } from '../app/accounts/_components/reports/profit-report.js';
import { balanceReport } from '../app/accounts/_components/reports/balance-report.js';
import { cashReport } from '../app/accounts/_components/reports/cash-report.js';
import { cashIfrs } from '../app/accounts/_components/reports/cash-ifrs.js';
import { generalLedger } from '../app/accounts/_components/reports/gl-report.js';

const date='2025-01-01', month='2025-01';
const category={kind:'account-category',name:'نشاط',code:'OPS',group:'',accounts:['111','406']};
const definition={type:'statement_template',ref:'ST',date,name:'نشاط المزرعة',categories:['OPS']};

function farm() {
  const data={start:date,mode:'live',customAccounts:[],items:[],locations:[],barns:[],professional:[category],
    events:[definition,{type:'journal',date,ref:'A',note:'بيع',
      lines:[{account:'111',debit:'10'},{account:'406',credit:'10'}]},
    {type:'journal',date,ref:'B',note:'صرف',lines:[{account:'111',credit:'4'},{account:'519',debit:'4'}]}]};
  return {...data,...compute(data,month),month};
}

test('يحمل قالب القوائم رموز التصنيفات بمعزل عن الحسابات اليدوية ويرفض المكررة وغير المتاحة',()=>{
  const form={id:'acc-setup-statement_template',
    querySelectorAll:()=>[{name:'category1',value:'OPS'},{name:'include0',value:'111'}]};
  const [,body]=payload(form,{date,ref:'ST',name:definition.name,category1:'OPS',include0:'111'});
  assert.deepEqual(body.event,{...definition,accounts:['111']});
  assert.deepEqual(normalizeEvent(definition).accounts,[]);
  const data={professional:[category],events:[]};
  assert.deepEqual(prepareProfessionalEvent(definition,data).event.categories,['OPS']);
  for (const categories of [[],['OPS','OPS'],['bad/value'],[' OPS'],{},null]) {
    assert.throws(()=>normalizeEvent({...definition,categories}));
  }
  for (const professional of [[],[{...category,disabled:true}],[{...category,deleted:true}]]) {
    assert.throws(()=>prepareProfessionalEvent(definition,{...data,professional}),/القائمة المالية/);
  }
  assert(!Object.hasOwn(normalizeEvent({...definition,accounts:['111'],categories:[]}), 'categories'));
});

test('تتبع القوائم والأستاذ عضوية التصنيف وتغيّر اسمه ودمجه دون تعديل القالب الأصلي',()=>{
  const state=farm();
  const ctx={state,tr:String,params:new URLSearchParams({plTemplate:'ST'})};
  assert.equal(profitReport(ctx,month).rows.at(-1).total,1000);
  assert.deepEqual(balanceReport(ctx,month).template.accounts,['111']);
  assert.deepEqual(cashReport(ctx,month).template.accounts,['111','406']);
  const saved=structuredClone(state.setup);
  state.professional=[{...category,name:'كل النشاط',code:'ALL',aliases:['OPS'],accounts:['111','406','519']}];
  assert.equal(profitReport(ctx,month).rows.at(-1).total,600);
  assert.deepEqual(cashReport(ctx,month).template.accounts,['111','406','519']);
  const ledger=code=>generalLedger({...ctx,params:new URLSearchParams({category:code})},month);
  const gl=ledger('OPS');
  assert.equal(gl.category.code,'ALL');
  assert(gl.options.some(([id])=>id==='income'));
  assert(gl.options.some(([id])=>id==='asset'));
  assert(ledger('INVALID').error);
  assert.deepEqual(state.setup,saved);
  state.professional=[];
  assert(profitReport(ctx,month).error);
});

test('يجمع التصدير الحساب مرة واحدة عند اختياره يدويًا ومع التصنيف ويعرض اسم التصنيف الحالي',()=>{
  const state=farm();
  state.setup=[{...definition,categories:['OPS','BRANCH'],accounts:['111','519']}];
  state.professional=[{...category,aliases:['BRANCH']}];
  assert.deepEqual(statementTemplates(state)[0].accounts,['111','519','406']);
  const context={state,view:'custom-financial-statement',tr:String,params:new URLSearchParams(),
    csv:(name,heads,rows)=>({name,heads,rows})};
  const {heads,rows}=render(context,true);
  assert.equal(heads.at(-1),'تصنيف الحساب');
  assert.equal(rows.length,4);
  assert.deepEqual(rows.slice(0,3).map(row=>row.at(-1)),['نشاط','','نشاط']);
  assert.deepEqual(rows.at(-1).slice(1,4),[10,10,0]);
});

test('يعرض محرر القالب التصنيفات النشطة ويربط قالبًا سابقًا بالتصنيف الحالي بعد الدمج',()=>{
  const state=farm();
  state.professional=[{...category,code:'FARM',aliases:['OPS']},{...category,code:'OFF',disabled:true}];
  let fields;
  const ctx={state,view:'custom-financial-statement',tr:String,E:String,params:new URLSearchParams(),
    TYPE:{statement_template:'Template'},df:String,tf:String,noteField:String,defaultDate:()=>date,newRef:()=>'ST2',
    formHTML:(_action,_fields,extra)=>extra,dialog:(_title,_company,html)=>{fields=html;},
    btn:()=>'',M:String,link:(view,name,params)=>view+'?'+new URLSearchParams(params),table:()=>'',
    panel:(_title,_hint,body)=>body};
  open(ctx,'acc-setup-statement_template');
  assert.match(fields,/name="category0" value="FARM"/);
  assert(!fields.includes('value="OFF"'));
  assert.match(render(ctx,false),/settings\?section=account-category&acCode=FARM/);
});

test('يتعرّف نموذج التدفقات على مسمّيات التصنيفات السابقة ورموزها المدمجة',()=>{
  const professional=[{...category,code:'O',accounts:['519'],previousNames:['Tax Expense']},
    {...category,code:'A',accounts:['406'],aliases:['Investment_Income']}];
  const trial=[{account:'519',group:'expense'},{account:'406',group:'income'}];
  const rows=cashIfrs({trial,professional},new Map(trial.map(a=>[a.account,a.group])),String).flat();
  assert.deepEqual(rows.find(row=>row.code==='CF_OP300').accounts,['519']);
  assert.deepEqual(rows.find(row=>row.code==='CF_ADJ300').accounts,['406']);
});
