import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fiscalExport, fiscalImport, fiscalImportPayload, previewFiscalYears,
} from '../app/accounts/_components/ledger/fiscal-transfer.js';
import { professionalRecord } from '../lib/professional-accounting.mjs';

const state={professional:[]};
const header='code,name,startDate,endDate,isShortYear,disabled';
const good='FY25,Year 25,2025-01-01,2025-12-31,0,0';
const preview=(lines,professional=[])=>previewFiscalYears([header,...lines].join('\n'),{state:{professional}});

test('يدعم تصدير السنوات القديمة والقصيرة والقالب الفارغ وإعادة استيراد البيانات بتواريخها الدقيقة',()=>{
  const csv=(name,keys,rows)=>({name,keys,rows});
  const template=fiscalExport({csv});
  assert.equal(template.keys.join(','),header);
  assert.deepEqual(template.rows,[]);
  const data=fiscalExport({csv},[
    {name:'Year 24',code:'Y24',from:'2024-01',to:'2024-12'},
    {name:'سنة انتقالية',code:'Y25',startDate:'2025-01-01',endDate:'2025-03-17',isShortYear:true,disabled:true},
  ]);
  assert.deepEqual(data.rows,[['Y24','Year 24','2024-01-01','2024-12-31',0,0],
    ['Y25','سنة انتقالية','2025-01-01','2025-03-17',1,1]]);
  assert(preview(data.rows.map(row=>row.join(','))).every(entry=>!entry.message));
});

test('تُقرأ عناوين ERPNext وترتيبها والاقتباسات والنسخ من الجداول وتُشتق الرموز دون قبول مصدر الإنشاء',()=>{
  const source='\uFEFFID,Year Name,Disabled,Year Start Date,Is Short/Long Year,Year End Date,Auto Created\r\n'+
    '1,"Year, ""A""",1,2024-02-29,No,2025-02-27,1';
  const [{row,message}]=previewFiscalYears(source,{state});
  assert.equal(message,'');
  assert.deepEqual(row,{name:'Year, "A"',code:'FY-2024-02-29',disabled:true,isShortYear:false,
    startDate:'2024-02-29',endDate:'2025-02-27'});
  const [copied]=previewFiscalYears('year\tyear_start_date\tyear_end_date\tis_short_year\nتحويل\t٢٠٢٥-٠٢-٢٨\t٢٠٢٦-٠٨-١٠\tنعم',{state});
  assert.equal(copied.message,'');
  assert.equal(copied.row.code,'FY-2025-02-28');
  assert.equal(copied.row.disabled,false);
  assert.equal(copied.row.isShortYear,true);
});

test('تُكشف أخطاء الصفوف والتداخل مع السنوات والميزانيات وتكرار الأسماء والرموز قبل الحفظ',()=>{
  for (const text of ['','year,code\n2025,Y','name,year,startDate,endDate\nx,x,2025-01-01,2025-12-31',
    header+'\n'+('x'.repeat(256*1024)),header+'\n'+Array(101).fill(good).join('\n')])
    assert.throws(()=>previewFiscalYears(text,{state}));
  assert.equal(preview(Array(100).fill(good)).length,100);
  for (const line of [good+',0',good.replace('Year 25','=SUM(A1)'),good.replace('FY25','A B'),good.replace(',0,0',',maybe,0'),
    good.replace('2025-01-01','1999-01-01'),good.replace('2025-01-01','2025-02-29'),
    good.replace('2025-12-31','2025-12-30'),good.replace('2025-12-31,0','2100-12-31,1'),
    good.replace('2025-12-31,0','2024-12-31,1')]) assert(preview([line])[0].message,line);
  const rows=preview([good,'fy25,B,2026-01-01,2026-12-31,0,0','C,year 25,2027-01-01,2027-12-31,0,0',
    'D,D,2025-12-31,2026-01-01,1,0']);
  assert.deepEqual(rows.map(r=>!!r.message),[false,true,true,true]);
  assert(preview([good],[{kind:'fiscal-year',code:'A',name:'A',from:'2025-02',to:'2025-04',disabled:true}])[0].message);
  const budget={kind:'budget-document',from:'2025-03',to:'2025-06'};
  assert(preview([good],[budget])[0].message);
  assert(!preview([good],[{...budget,status:'cancelled'}])[0].message);
});

test('يبقى الاعتماد معطّلًا حتى سلامة كل الصفوف ويرسل الاستيراد دفعة واحدة كما راجعها المستخدم',async t=>{
  const original=globalThis.document;
  t.after(()=>{if (original) globalThis.document=original;else delete globalThis.document;});
  const file={},text={},submit={},panel={},error={};
  const fields={'#fy-file':file,'#fy-source':text,'[type=submit]':submit,'[data-fy-preview]':panel,
    '.form-error':error,'[data-fy-template]':{}};
  const form={isConnected:true,dataset:{},querySelector:key=>fields[key]};
  globalThis.document={getElementById:id=>id==='acc-fy-import'?form:null};
  fiscalImport({tr:String,E:v=>String(v).replaceAll('<','&lt;'),formHTML:()=>'',dialog:()=>{},state,
    table:(_heads,rows)=>JSON.stringify(rows)});
  assert(submit.disabled);
  file.files=[new File([header+'\n'+good],'years.csv')];
  const pending=file.onchange();
  text.value=header+'\n'+good+'\n'+good;
  text.oninput();
  await pending;
  assert(submit.disabled);
  assert.match(panel.innerHTML,/class=\\?"bad/);
  assert.throws(()=>fiscalImportPayload(form));
  file.files=[new File([header+'\n'+good+'\nY26,<test>,2026-01-01,2026-12-31,0,1'],'years.csv')];
  await file.onchange();
  assert(!submit.disabled);
  assert(!panel.innerHTML.includes('<test>'));
  const [path,body]=fiscalImportPayload(form);
  assert.equal(path,'accounting/professional');
  assert.equal(body.values.years.length,2);
  const {record,related}=professionalRecord(body,state);
  assert.equal(related[0].code,'FY25');
  assert.equal(record.disabled,true);
  text.value='';
  assert.throws(()=>fiscalImportPayload(form));
});
