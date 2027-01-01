import assert from 'node:assert/strict';
import test from 'node:test';
import {
  centerExport, centerImport, centerImportPayload, previewCenters,
} from '../app/accounts/_components/ledger/center-transfer.js';
import { centerImportRows } from '../lib/cost-centers.mjs';

const state={name:'Farm',start:'2025-01-01',professional:[{kind:'company',name:'Farm One',abbr:'FO'}]};
const today=()=>'2025-09-01';
const header='ref,name,centerNumber,date,parentCenter,isGroup,disabled,company';
const preview=(lines,extra={})=>previewCenters([header,...lines].join('\n'),{state:{...state,...extra},today});
const group={type:'cost_center',ref:'CC01',name:'Production',centerNumber:'100',date:'2025-02-20',isGroup:true};
const line='CC02,Feed,200,2025-02-20,CC01,0,0,Farm One';

test('يعيد استيراد ملف دليل المراكز بالمراجع والتواريخ والحالة بعد تصديره دون المراكز المدمجة',()=>{
  const csv=(name,keys,rows)=>({name,keys,rows});
  const template=centerExport({csv,state});
  assert.equal(template.keys.join(','),header);
  assert.deepEqual(template.rows,[]);
  const leaf={ref:'CC02',name:'Feed',centerNumber:'200',date:'2025-02-20',parentCenter:'CC01',isGroup:false,disabled:true};
  const data=centerExport({csv,state},[leaf,group,{...leaf,mergedInto:'CC03'},{...group,voided:true}]);
  assert.deepEqual(data.rows,[
    ['CC02','Feed','200','2025-02-20','CC01',0,1,'Farm One'],
    ['CC01','Production','100','2025-02-20','',1,0,'Farm One'],
  ]);
  const entries=preview(data.rows.map(row=>row.join(',')));
  assert(entries.every(entry=>!entry.message));
  assert.deepEqual(entries.map(entry=>entry.number),[3,2]);
  assert.deepEqual(entries[1].row,leaf);
  const archived=preview([data.rows[0].join(','),'CC01,Production,100,2025-02-20,,1,1,Farm One']);
  assert(archived.every(entry=>!entry.message));
  assert.equal(centerImportRows({events:[]},archived.map(entry=>entry.row)).length,2);
});

test('يحوّل جذر ERPNext إلى جذر الشركة ويعالج أسماء المراكز المرقمة ولو سبق الفرع مجموعته في الملف',()=>{
  const source='\uFEFFID,Cost Center Name,Cost Center Number,Parent Cost Center,Is Group,Disabled,Company\r\n'+
    '"Feed, mill - FO","Feed, mill",,100 - Production - FO,0,Yes,Farm One\r\n'+
    '100 - Production - FO,Production,100,Farm One - FO,1,0,FO\r\n'+
    'Farm One - FO,Farm One,,,1,0,Farm One';
  const entries=previewCenters(source,{state:{...state,closedThrough:'2025-01-31'},today});
  assert(entries.every(e=>!e.message));
  assert.deepEqual(entries.map(e=>e.number),[3,2]);
  assert.deepEqual(entries[0].row,{ref:'CC-100',name:'Production',centerNumber:'100',parentCenter:'',
    isGroup:true,disabled:false,date:'2025-02-01'});
  assert.equal(entries[1].row.parentCenter,'CC-100');
  assert.equal(entries[1].row.ref,'CC-Feed-mill');
  assert.equal(entries[1].row.disabled,true);
  const [copied]=previewCenters('اسم مركز التكلفة\tتاريخ الحركة\tمجموعة\tمعطل\nالتربية\t٢٠٢٥-٠٢-٢٨\tنعم\t٠',{state,today});
  assert.equal(copied.message,'');
  assert.equal(copied.row.isGroup,true);
  assert.equal(copied.row.date,'2025-02-28');
  const undated=previewCenters('Cost Center Name,Parent Cost Center,Is Group\nLeaf,Yard,0\nYard,Production,1',
    {state:{...state,setup:[group]},today});
  assert(undated.every(entry=>!entry.message && entry.row.date===group.date));
});

test('تُحل مراجع المجموعات الموجودة بأسمائها وأرقامها ويُرفض الاسم الملتبس والشركة الأخرى',()=>{
  for (const parent of ['CC01','Production','100','100 - Production','100 - Production - FO','Production - FO']) {
    const [{row,message}]=preview([line.replace('CC01',parent)],{setup:[group]});
    assert.equal(message,'',parent);
    assert.equal(row.parentCenter,'CC01');
  }
  for (const change of [{isGroup:false},{date:'2025-02-21'},{disabled:true},{mergedInto:'CC03'},{voided:true}])
    assert(preview([line],{setup:[{...group,...change}]})[0].message);
  const [sameName,ambiguous]=preview(['CC03,Production,101,,,1,0,',line.replace('CC01','Production')],{setup:[group]});
  assert.equal(sameName.message,'');
  assert(ambiguous.message);
  assert(preview([line.replace('Farm One','Farm Two')],{setup:[group]})[0].message);
  assert(previewCenters('ID,Cost Center Name\nFeed - ZZ,Feed',{state,today})[0].message);
  assert(previewCenters('ID,Cost Center Name,Is Group,Company\nZZ,Farm One,1,FO\nFeed,Feed,0,ZZ',
    {state,today})[0].message);
});

test('تُرفض الدورات والتكرارات والتواريخ المغلقة أو المستقبلية والأعمدة غير الصالحة قبل الإرسال',()=>{
  const loop=preview(['A,Group A,,,B,1,0,','B,Group B,,,A,1,0,','C,Leaf,,,A,0,0,']);
  assert(loop.every(e=>e.message));
  const setup=[group,{...group,ref:'Old',name:'Old',centerNumber:''}];
  assert.throws(()=>preview([line+',0'],{setup}));
  for (const invalid of [line.replace('CC02','cc01'),line.replace('200','100'),line.replace('Feed,200','OLD,'),
    line.replace('Feed','=SUM(A1)'),line.replace('200','x'.repeat(51)),line.replace('0,0','true,other'),
    line.replace('02-20','02-29'),line.replace('02-20','09-02'),line.replace('02-20,CC01','01-31,')])
    assert(preview([invalid],{setup,closedThrough:'2025-01-31'})[0].message,invalid);
  assert(preview([line],{setup,events:[{ref:'CC02'}]})[0].message);
  assert(preview([line,line],{setup})[1].message);
  for (const source of ['','foo,bar\nA,B','name,Cost Center Name\nA,A',header+'\n'+('ع'.repeat(132000))])
    assert.throws(()=>previewCenters(source,{state,today}));
  const batch=Array.from({length:100},(_,i)=>',Row '+i+','+i+',,,0,0,');
  assert(preview(batch).every(e=>!e.message));
  assert.throws(()=>preview([...batch,line]));
});

test('تمنع المعاينة الاستيراد الجزئي وتحترم تعديل النص أثناء قراءة ملف وتعرض القيم بأمان',async t=>{
  const original=globalThis.document;
  t.after(()=>{if (original) globalThis.document=original;else delete globalThis.document;});
  const file={},text={},submit={},panel={},error={};
  const fields={'#cc-file':file,'#cc-source':text,'[type=submit]':submit,'[data-cc-preview]':panel,
    '.form-error':error,'[data-cc-template]':{}};
  const form={isConnected:true,dataset:{},querySelector:key=>fields[key]};
  globalThis.document={getElementById:id=>id==='acc-cc-import'?form:null};
  centerImport({tr:String,E:v=>String(v).replaceAll('<','&lt;'),formHTML:()=>'',dialog:()=>{},state,today,
    table:(_heads,rows)=>JSON.stringify(rows)});
  assert(submit.disabled);
  const parent='CC01,<Production>,100,2025-02-20,,1,0,Farm One';
  const selected=new File([[header,line,parent].join('\n')],'centers.csv');
  file.files=[selected];
  const pending=file.onchange();
  text.value=[header,line,parent,line].join('\n');
  text.oninput();
  await pending;
  assert(submit.disabled);
  assert.match(panel.innerHTML,/class=\\?"bad/);
  assert.throws(()=>centerImportPayload(form));
  file.files=[selected];
  await file.onchange();
  assert(!submit.disabled);
  assert(!panel.innerHTML.includes('<Production>'));
  const payload=centerImportPayload(form);
  assert.deepEqual(payload,['accounting/cost-center',{action:'import',
    rows:preview([line,parent]).map(entry=>entry.row)}]);
  const [savedGroup,savedLeaf]=centerImportRows({events:[]},payload[1].rows);
  assert(savedGroup.isGroup);
  assert.equal(savedLeaf.parentCenter,savedGroup.ref);
  assert.equal(savedLeaf.centerNumber,'200');
  form.dataset.stale='yes';
  assert.throws(()=>centerImportPayload(form));
  form.dataset.stale='no';
  text.value='';
  assert.throws(()=>centerImportPayload(form));
  file.files=[new File([new Uint8Array([255])],'centers.csv')];
  await file.onchange();
  assert(submit.disabled);
  assert(error.textContent);
});
