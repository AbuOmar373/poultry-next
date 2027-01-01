import assert from 'node:assert/strict';
import test from 'node:test';
import { accountCategoryChanges } from '../lib/chart-of-accounts.mjs';
import { prepareProfessionalEvent, professionalRecord } from '../lib/professional-accounting.mjs';
import { applySetup } from '../lib/professional-setup.mjs';

const kind='account-category';
const farm=(...professional)=>({professional,customAccounts:[],events:[]});
const save=(data,values,code='',version=0)=>professionalRecord({kind,code,version,values},data);
const create=(name,values={},code='')=>save(farm(),{name,...values},code).record;
const edit=(data,row,values)=>save(data,values,row.code,row.version);
const merge=(data,from,to)=>edit(data,from,{action:'merge',target:to.code,targetVersion:to.version});
const load=(data,rows)=>save(data,{action:'import',rows},'import');
const template={type:'statement_template',date:'2026-01-01',categories:['FOOD']};

test('يُشتق الرمز مرة واحدة، ويحتفظ تعديل الاسم بارتباطات التقارير ومنشأ التصنيف',()=>{
  const current={...create('Trade Receivables',{group:'asset',accounts:['111']}),createdAt:'2026-01-01'};
  assert.equal(current.code,'Trade_Receivables');
  const data=farm(current);
  const next=edit(data,current,{name:'ذمم تجارية',description:'السطر الأول\nالسطر الثاني'}).record;
  assert.deepEqual(next,{...current,name:'ذمم تجارية',description:'السطر الأول\nالسطر الثاني',
    previousNames:['Trade Receivables'],version:2});
  assert.equal(save(data,{name:'Trade/Receivables'}).record.code,'Trade_Receivables_2');
  assert.equal(create('ع'.repeat(80)).code.length,50);
  assert.throws(()=>save(data,{name:' TRADE   receivables '}),/مستخدم/);
  assert.throws(()=>save(data,{name:'أخرى'},'trade_receivables'),/مستخدم/);
  assert.throws(()=>save(data,{name:'\n '}));
  assert.throws(()=>save(data,{name:'اسم\u0000'}));
  assert.throws(()=>edit(data,current,{aliases:['FOOD']}));
  assert.throws(()=>edit(data,current,{createdAt:'2024-01-01'}));
  assert.throws(()=>edit(data,current,{previousNames:['Finance Costs']}));
  assert.equal(edit(farm(next),current,{name:'تعديل متأخر'}),null);
});

test('يقبل التصنيف العام حسابات فرعية من عدة جذور ويتحقق من توافقها عند التخصيص',()=>{
  const category=create('التجهيزات');
  assert.equal(category.group,'');
  assert.deepEqual(category.accounts,[]);
  const data=farm(category);
  data.customAccounts.push({code:'1000',group:'asset',isGroup:true});
  assert.throws(()=>edit(data,category,{accounts:['1000']}));
  assert.throws(()=>edit(data,category,{accounts:['111','111']}));
  assert.throws(()=>edit(data,category,{accounts:['unknown']}));
  assert.throws(()=>edit(data,category,{group:'asset',accounts:['301']}));
  const general=edit(data,category,{accounts:['111','301']}).record;
  assert.throws(()=>edit(farm(general),general,{group:'equity'}));
  assert.deepEqual(edit(farm(general),general,{group:'equity',accounts:['301']}).record.accounts,['301']);
  const other=create('رأس المال',{group:'equity',disabled:true,accounts:['301']});
  const both=farm(general,other);
  assert.throws(()=>edit(both,other,{action:'toggle',disabled:false}),/نشط آخر/);
  const off=edit(both,general,{action:'toggle',disabled:true}).record;
  assert.equal(off.disabled,true);
  assert.equal(edit(farm(off,other),other,{action:'toggle',disabled:false}).record.disabled,false);
  assert.throws(()=>edit(farm(off),off,{action:'delete'}),/مرتبط بحسابات/);
});

test('يتحقق الربط من الشجرة من الجذر ويحتفظ بالرموز المدمجة والتواريخ عند النقل',()=>{
  const old=create('إيرادات',{group:'income',accounts:['406']});
  const next={...create('عام'),aliases:['LEGACY'],createdAt:'2026-01-01',previousNames:['General']};
  const data=farm(old,next);
  const account={code:'406',group:'income'};
  const commands=accountCategoryChanges(data,account,next.code);
  assert.equal(commands.length,2);
  for (const command of commands) {
    const {record}=professionalRecord(command,data);
    data.professional=data.professional.map(r=>r.code===record.code?record:r);
  }
  assert.deepEqual(data.professional[0].accounts,[]);
  assert.deepEqual(data.professional[1],{...next,version:2,accounts:['406']});
  assert.throws(()=>accountCategoryChanges(data,{code:'111',group:'asset'},old.code));
  assert.throws(()=>accountCategoryChanges(data,{...account,isGroup:true},next.code));
});

test('تحفظ عملية الدمج المتسلسلة مراجع قوالب القوائم وتمنع التعطيل والحذف وكسر الروابط',()=>{
  const old=create('علف',{group:'asset',accounts:['111']},'FOOD');
  const target=create('بضاعة',{group:'asset',accounts:['112']},'GOODS');
  const general=create('بنود عامة',{},'ALL');
  const data=farm(old,target,general);
  data.events=[template];
  assert.throws(()=>edit(data,old,{disabled:true}),/قالب قائمة/);
  assert.throws(()=>edit(data,old,{action:'toggle',disabled:true}),/قالب قائمة/);
  const merged=merge(data,old,target);
  assert.equal(merged.record.deleted,true);
  assert.equal(merged.record.mergedInto,'GOODS');
  const [survivor]=merged.related;
  assert.deepEqual(survivor.accounts,['112','111']);
  assert.deepEqual(survivor.aliases,['FOOD']);
  assert.equal(survivor.version,2);
  const [final]=merge(farm(survivor,general),survivor,general).related;
  assert.deepEqual(final.aliases,['GOODS','FOOD']);
  const after=farm(final);
  after.events=[template];
  assert.throws(()=>edit(after,final,{action:'toggle',disabled:true}),/قالب قائمة/);
  assert.throws(()=>save(after,{name:'تصنيف جديد'},'FOOD'),/مستخدم/);
  assert.equal(save(after,{name:'FOOD'}).record.code,'FOOD_2');
  assert.throws(()=>applySetup(template,after),/القائمة المالية/);
  const valid={...template,categories:['ALL']};
  assert.deepEqual(applySetup(valid,after),valid);
  const empty=edit(after,final,{accounts:[]}).record;
  after.professional=[empty];
  after.events=[{...template,voided:true}];
  assert.throws(()=>edit(after,empty,{action:'delete'}),/قالب قائمة/);
  assert.equal(edit(after,empty,{action:'toggle',disabled:true}).record.disabled,true);
  assert.equal(edit(farm(empty),empty,{action:'delete'}).record.deleted,true);
});

test('يرفض الدمج عند تعارض الجذر أو الإسناد أو اختلاف نسخة المصدر أو الهدف',()=>{
  const old=create('علف',{accounts:['111'],group:'asset'},'A');
  const target=create('نقد',{group:'asset'},'B');
  const equity=create('حقوق',{group:'equity'},'C');
  const disabled={...target,disabled:true};
  const data=farm(old,target,equity);
  assert.equal(merge(data,{...old,version:2},target),null);
  assert.equal(merge(data,old,{...target,version:2}),null);
  assert.throws(()=>merge(data,old,old));
  assert.throws(()=>merge(data,old,equity));
  assert.throws(()=>merge(farm(old,disabled),old,disabled));
  const dormant=create('مجمد',{disabled:true,accounts:['111']},'D');
  assert.throws(()=>merge(farm(old,target,dormant),dormant,target),/نشط آخر/);
  assert.throws(()=>applySetup({...template,categories:['D']},farm(dormant)));
  assert.throws(()=>applySetup(template,farm()));
  assert.throws(()=>prepareProfessionalEvent(template,farm()),/القائمة المالية/);
});

test('يستورد ملف ERPNext كوحدة واحدة ويتخطى الأسماء الموجودة والمتكررة دون استبدال',()=>{
  const old=create('مخزون',{group:'asset',accounts:['111']});
  const data=farm(old);
  const rows=[
    {account_category_name:'مخزون',root_type:'Liability'},
    {account_category_name:'إيراد البيع',root_type:'Income',description:'بيع الإنتاج'},
    {account_category_name:'إيراد البيع',root_type:'Asset'},
    {account_category_name:'تجميع'},
    {account_category_name:'',root_type:'Expense'},
  ];
  const {record,related,imported,skipped}=load(data,rows);
  assert.deepEqual([imported,skipped],[2,3]);
  assert.equal(record.group,'income');
  assert.equal(record.description,'بيع الإنتاج');
  assert.equal(related[0].group,'');
  assert.deepEqual(load(farm(old,record,...related),rows),{unchanged:true,imported:0,skipped:5});
  assert.throws(()=>load(data,[...rows,{account_category_name:'X',root_type:'other'}]));
  assert.throws(()=>load(data,[...rows,{account_category_name:'X',accounts:['301']}]));
  assert.throws(()=>load(data,Array(501).fill(rows[0])));
  assert.deepEqual(data,farm(old));
});
