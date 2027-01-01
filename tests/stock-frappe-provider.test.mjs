import test from 'node:test';
import assert from 'node:assert/strict';
import {FarmError} from '../lib/engine.mjs';
import {fetchFrappeCustomizations,frappeCredentials,frappeOrigin} from '../lib/stock-frappe-provider.mjs';
import {customTargets} from '../public/stock-custom-fields.js';
import {stockForms,stockChildName} from '../public/stock-form-catalog.js';

const url='http://127.0.0.1:8080';
const connection={url,apiKey:'integration-key',apiSecret:'private-secret'};
const header='Sales Invoice',item=header+' Item';
const accountant={role:'Accounts User',permlevel:0,read:1,write:1};
const field=(fieldname,patch={})=>({name:header+'-'+fieldname,dt:header,fieldname,label:fieldname,fieldtype:'Data',...patch});
const setter=(field_name,property,value,doc_type=header)=>({name:[doc_type,field_name,property].join('-'),
  doctype_or_field:'DocField',doc_type,field_name,property,value});
function setup(t) {
  const previous=process.env.FARM_FRAPPE_ORIGINS;
  delete process.env.FARM_FRAPPE_ORIGINS;
  t.after(()=>{
    if (previous==null) delete process.env.FARM_FRAPPE_ORIGINS;
    else process.env.FARM_FRAPPE_ORIGINS=previous;
  });
}
function endpoint(t,{fields=[],setters=[],perms=[],docs={},intercept}={}) {
  setup(t);
  const calls=[];
  const lists={'Custom Field':fields,'Property Setter':setters,'Custom DocPerm':perms};
  t.mock.method(globalThis,'fetch',async (input,options)=>{
    const u=new URL(input);
    const [,api,resource,type,doc]=u.pathname.split('/').map(decodeURIComponent);
    assert.equal(api,'api');
    assert.equal(resource,'resource');
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.cache,'no-store');
    assert.equal(options.credentials,'omit');
    assert.equal(options.headers.Authorization,'token '+connection.apiKey+':'+connection.apiSecret);
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(!u.href.includes(connection.apiKey) && !u.href.includes(connection.apiSecret));
    const query=u.searchParams;
    const call={type,doc,query,origin:u.origin};
    calls.push(call);
    const response=intercept?.(call);
    if (response) return response;
    if (type==='DocType') return docs[doc]?Response.json({data:docs[doc]}):new Response(null,{status:404});
    const [[key,op,values]]=JSON.parse(query.get('filters'));
    assert.equal(op,'in');
    assert.ok(JSON.parse(query.get('fields')).includes(key));
    assert.equal(query.get('order_by'),'name asc');
    const offset=Number(query.get('limit_start')),n=Number(query.get('limit_page_length'));
    const data=lists[type].filter(row=>values.includes(row[key])).slice(offset,offset+n);
    return Response.json({data});
  });
  return calls;
}
const sync=patch=>fetchFrappeCustomizations({...connection,targets:['sale'],...patch});

test('تتطلب وجهة Frappe موافقة الخادم وبيانات اتصال صالحة عند كل مزامنة',async t=>{
  const calls=endpoint(t);
  const secure='https://erp.example.test';
  assert.equal(frappeOrigin(url+'/'),url);
  assert.equal(frappeOrigin(secure),'');
  process.env.FARM_FRAPPE_ORIGINS=secure+', http://not-allowed.example.test';
  for (const bad of [url,'http://not-allowed.example.test',secure+'?key=1',secure+'/../',secure+'#',secure+'@evil.test',
    'https://user@erp.example.test','https://erp.example.test/path','https://erp.example.test.evil.test',undefined]) {
    assert.equal(frappeOrigin(bad),'');
    await assert.rejects(sync({url:bad}),FarmError);
  }
  for (const apiKey of [null,'tiny','space in key','header\ninject','foo:bar:token','x'.repeat(129)]) {
    assert.equal(frappeCredentials(apiKey,connection.apiSecret),false);
    await assert.rejects(sync({url:secure,apiKey}),FarmError);
  }
  for (const targets of [[],['sale','sale'],['__proto__'],['Sales Invoice']])
    await assert.rejects(sync({url:secure,targets}),FarmError);
  assert.equal(calls.length,0);
  const {forms}=await fetchFrappeCustomizations({...connection,url:secure});
  assert.deepEqual(Object.keys(forms),Object.keys(customTargets));
  assert.ok(calls.every(c=>c.origin===secure));
  const expected=Object.keys(customTargets).flatMap(code=>[customTargets[code],stockChildName(code)]).filter(Boolean);
  for (const type of ['Custom Field','Property Setter']) {
    const batches=calls.filter(c=>c.type===type).map(c=>JSON.parse(c.query.get('filters'))[0][2]);
    assert.ok(batches.length>1 && batches.every(batch=>batch.length<=16));
    assert.deepEqual(batches.flat(),expected);
    assert.equal(new Set(expected).size,Object.keys(stockForms).length);
  }
  process.env.FARM_FRAPPE_ORIGINS='';
  await assert.rejects(sync({url:secure}),FarmError);
});

test('تقرأ الصفحات وترتب حقول الرأس والبنود وتطبّق التخصيصات وتستعمل صلاحيات النوع الأصلي',async t=>{
  const fields=Array.from({length:100},(_,i)=>field('custom_off_'+i,{is_app_disabled:1}));
  fields.push(field('custom_after',{idx:1,insert_after:'custom_before',depends_on:'custom_before'}),
    field('custom_before',{idx:2}),field('custom_item',{dt:item,permlevel:1}));
  const setters=Array.from({length:100},(_,i)=>setter('unmapped_'+i,'label','outside'));
  setters.push(setter('custom_before','label','Reference'),setter('customer','label','Buyer'),
    setter('custom_item','reqd','1',item));
  const docs={[header]:{name:header,permissions:[accountant,{role:'All',permlevel:1,read:1}]}};
  const calls=endpoint(t,{fields,setters,docs});
  const {forms:{sale},skipped,counts}=await sync();
  assert.deepEqual(skipped,[]);
  assert.deepEqual(counts,{fields:3,setters:103,tables:0});
  for (const type of ['Custom Field','Property Setter'])
    assert.deepEqual(calls.filter(c=>c.type===type).map(c=>c.query.get('limit_start')),['0','100']);
  assert.deepEqual(sale.fields.map(f=>f.label),['Reference','custom_after']);
  assert.equal(sale.standard[0].label,'Buyer');
  assert.equal(sale.items[0].reqd,1);
  assert.equal(sale.items[0].accountant_access,'read');
});

test('تستبدل صلاحيات Frappe المخصصة الافتراضية ويحترم المحاسب مستويات الحقول والإخفاء وحدود المالك',async t=>{
  const fields=[field('custom_a'),field('custom_b'),field('custom_c',{permlevel:2}),
    field('custom_d',{mask:1}),field('custom_e',{mask:1,permlevel:1}),field('custom_f',{permlevel:3})];
  const setters=[setter('custom_b','permlevel','1')];
  const perms=[accountant,{permlevel:1,read:1,mask:1},{permlevel:2,read:1,write:1,if_owner:1},
    {permlevel:3,read:1,write:1,role:'Other'}].map((p,i)=>({...p,parent:header,name:'P'+i,role:p.role==='Other'?'Other':'Finance'}));
  const calls=endpoint(t,{fields,setters,perms});
  const {forms:{sale}}=await sync({accountantRole:'Finance'});
  assert.deepEqual(sale.fields.map(f=>f.accountant_access),['write','read','none','none','read','none']);
  assert.equal(sale.fields[1].permlevel,1);
  assert.equal(calls.some(c=>c.type==='DocType'),false);
  const result=await sync();
  assert.ok(result.forms.sale.fields.every(f=>f.accountant_access==='none'));
});

test('يقرأ الجدول الفرعي مرة واحدة وينقل أعمدته وتخصيصاتها ويعزل النموذج غير المدعوم',async t=>{
  const child='Invoice Checks';
  const fields=[field('custom_checks',{fieldtype:'Table',options:child}),
    field('custom_again',{dt:item,fieldtype:'Table',options:child}),
    field('custom_note',{dt:child,idx:2,depends_on:'eval:doc.score >= 65'}),
    field('custom_html',{dt:'Purchase Invoice',fieldtype:'HTML'})];
  const setters=[setter('score','label','Result',child),setter('custom_note','print_hide','1',child)];
  const docs={[child]:{name:child,istable:1,fields:[{fieldname:'score',label:'Score',fieldtype:'Percent',idx:1}]}};
  const calls=endpoint(t,{fields,setters,docs,perms:[{...accountant,parent:header,name:'P'}]});
  const result=await sync({targets:['sale','purchase']});
  assert.deepEqual(result.skipped,[{code:'purchase',reason:'unsupported'}]);
  const {fields:top,items}=result.forms.sale;
  assert.deepEqual(top[0].fields,items[0].fields);
  assert.equal(top[0].fields[0].fieldname,'custom_score');
  assert.equal(top[0].fields[0].label,'Result');
  assert.equal(top[0].fields[1].print_hide,1);
  assert.equal(top[0].fields[1].depends_on,'eval:doc.custom_score >= 65');
  assert.equal(calls.filter(c=>c.doc===child).length,1);
  assert.equal(result.counts.tables,1);
});

test('لا تتبع المزامنة مراجع غير آمنة أو دورية ولا تمنح المحاسب صلاحية عند تعذّر التحقق',async t=>{
  const fields=[field('custom_table',{fieldtype:'Table',options:'../Secret'})];
  const perms=[{...accountant,parent:header,name:'P'}];
  const calls=endpoint(t,{fields,perms});
  for (const options of ['../Secret','https://other.site',header,item,'Unknown Table']) {
    fields[0].options=options;
    assert.deepEqual((await sync()).skipped,[{code:'sale',reason:'table'}]);
  }
  assert.deepEqual(calls.filter(c=>c.type==='DocType').map(c=>c.doc),['Unknown Table']);
  perms.length=0;
  assert.deepEqual((await sync()).skipped,[{code:'sale',reason:'permissions'}]);
});

test('ترفض المزامنة إعادة التوجيه والنتائج المبتورة والمكررة وتسريب بيانات الاتصال في الخطأ أو التخصيصات',async t=>{
  const failures=[
    ()=>Response.redirect('https://elsewhere.test'),
    ()=>new Response(connection.apiSecret,{status:403}),
    ()=>{throw Error(connection.apiKey);},
    ()=>Response.json({data:null}),
    ()=>Response.json({data:[field('custom_secret',{label:connection.apiSecret})]}),
    ()=>Response.json({data:[field('custom_one'),field('custom_one')]}),
    ()=>Response.json({data:[field('custom_one',{dt:'Unknown'})]}),
    ()=>Response.json({data:[field('custom_a',{description:'x'.repeat(4194304)})]}),
  ];
  const calls=endpoint(t,{intercept:()=>failures.shift()()});
  const size=failures.length;
  for (let i=0;i<size;i++) await assert.rejects(sync(),error=>{
    assert.ok(error instanceof FarmError);
    assert.doesNotMatch(error.message,/integration-key|private-secret|https?:/);
    return true;
  });
  assert.equal(calls.length,size);
});

test('توقف المزامنة الاستجابة المستمرة عند حد الطلبات دون قبول تعريف مبتور',async t=>{
  const calls=endpoint(t,{intercept:({query})=>{
    const offset=Number(query.get('limit_start'));
    return Response.json({data:Array.from({length:100},(_,i)=>({name:'R'+(offset+i),dt:header}))});
  }});
  await assert.rejects(sync(),FarmError);
  assert.equal(calls.length,64);
});

test('يقرأ كل أنواع المخازن وبنودها الفعلية في مجموعات ويعيد استخدام صلاحيات الآباء',async t=>{
  const codes=Object.keys(customTargets);
  const docs={},fields=[];
  for (const [code,form] of Object.entries(stockForms)) {
    if (!form.child) docs[form.name]={name:form.name,permissions:[accountant]};
    fields.push(field('custom_code',{dt:form.name,name:code}));
  }
  const calls=endpoint(t,{fields,docs});
  const {forms,skipped,counts}=await sync({targets:codes});
  assert.equal(counts.fields,fields.length);
  const orphans=codes.filter(code=>stockForms[code].child && !stockForms[code].parents.length);
  assert.deepEqual(orphans,['stock-item-variant','stock-item-website-specification']);
  assert.deepEqual(skipped,[]);
  for (const code of codes) {
    const row=forms[code];
    assert.equal(row.fields[0].dt,stockForms[code].name);
    assert.equal(row.fields[0].accountant_access,orphans.includes(code)?'none':'write');
    if (stockChildName(code)) assert.equal(row.items[0].dt,stockChildName(code));
    else assert.equal(row.items,undefined);
  }
  const parents=calls.filter(c=>c.type==='DocType').map(c=>c.doc);
  assert.equal(parents.length,Object.keys(docs).length);
  assert.deepEqual(new Set(parents),new Set(Object.keys(docs)));
  assert.equal(parents.includes('Stock Entry Item'),false);
  assert.equal(forms['stock-voucher'].items[0].dt,'Stock Entry Detail');
  assert.equal(forms['stock-shipment'].items[0].dt,'Shipment Parcel');
});

test('تضيق صلاحيات تعريف الجدول المشترك إلى صلاحيات جميع المستندات الأم',async t=>{
  const code='stock-item-default',dt='Item Default';
  const fields=[field('custom_grade',{dt})];
  const perms=stockForms[code].parents.map((key,i)=>({...accountant,parent:stockForms[key].name,name:key,write:i?0:1}));
  assert.ok(perms.length>1);
  const calls=endpoint(t,{fields,perms});
  assert.equal((await sync({targets:[code]})).forms[code].fields[0].accountant_access,'read');
  perms[1].read=0;
  assert.equal((await sync({targets:[code]})).forms[code].fields[0].accountant_access,'none');
  perms.pop();
  assert.deepEqual((await sync({targets:[code]})).skipped,[{code,reason:'permissions'}]);
  assert.ok(!calls.some(call=>call.doc===dt));
});

test('تعتمد تخصيصات الحقول القياسية في الرأس والبنود مستوى الصلاحية بعد التعديل',async t=>{
  const dt='Stock Entry',detail='Stock Entry Detail';
  const setters=[setter('remarks','label','Entry note',dt),setter('remarks','permlevel','2',dt),
    setter('remarks','accountant_access','write',dt),setter('description','permlevel','1',detail)];
  const perms=[{...accountant,name:'R0',parent:dt},{...accountant,name:'R1',parent:dt,permlevel:1,write:0}];
  const calls=endpoint(t,{setters,perms});
  const record=(await sync({targets:['stock-voucher']})).forms['stock-voucher'];
  assert.equal(record.standard[0].label,'Entry note');
  assert.equal(record.standard[0].permlevel,2);
  assert.equal(record.standard[0].accountant_access,'none');
  assert.equal(record.itemStandard[0].permlevel,1);
  assert.equal(record.itemStandard[0].accountant_access,'read');
  assert.ok(calls.some(c=>c.type==='Custom DocPerm'));
});

test('تعتمد المزرعة كل التعريفات المئة والتسعة وتحفظ هوية كل حقل ونموذجه دون تكرار',async t=>{
  const {isolate}=await import('./fixtures/isolate.mjs');
  const {stockFixture}=await import('./fixtures/stock-api.mjs');
  await isolate(t);
  const {runMigrations}=await import('../lib/database.mjs');
  await runMigrations();
  const {api,state,staff}=await stockFixture('catalog-sync');
  await staff('accountant');
  const targets=Object.keys(customTargets),fields=[],perms=[];
  for (const [code,doc] of Object.entries(stockForms)) {
    fields.push(field('custom_sync',{dt:doc.name,name:code,label:doc.name,reqd:'0',permlevel:'0'}));
    if (!doc.child) perms.push({...accountant,name:code,parent:doc.name});
  }
  assert.equal(fields.length,109);
  endpoint(t,{fields,perms});
  const sync=body=>api('inventory/frappe-sync',body,201);
  const config={...connection,targets,intervalMinutes:15,version:0,accountantRole:'Accounts User'};
  const preview=await sync({...config,action:'preview'});
  assert.equal(preview.counts.fields,109);
  assert.equal(preview.changes.length,targets.length);
  assert.ok(preview.changes.every(c=>c.state==='update'));
  const result=await sync({...config,action:'connect',token:preview.token});
  assert.equal(result.report.updates,targets.length);
  assert.ok(result.report.changes.every(c=>c.state==='applied'));
  const snapshot=async role=>{
    const {stockRecords}=await state(role);
    return stockRecords.filter(r=>r.kind==='stock-custom-fields').flatMap(r=>{
      for (const row of r.fields) assert.equal(row.dt,customTargets[r.code]);
      for (const row of r.items ?? []) assert.equal(row.dt,stockChildName(r.code));
      return [...r.fields,...r.items ?? []];
    });
  };
  const owner=await snapshot('owner');
  assert.equal(owner.length,109);
  assert.deepEqual(new Set(owner.map(f=>f.dt)),new Set(fields.map(f=>f.dt)));
  for (const row of owner) {
    assert.equal(row.fieldname,'custom_sync');
    assert.equal(row.label,row.dt);
    assert.equal(row.reqd,0);
    assert.equal(row.permlevel,0);
  }
  const visible=await snapshot('accountant');
  assert.deepEqual(owner.filter(f=>!visible.some(v=>v.dt===f.dt)).map(f=>f.dt).sort(),
    ['Item Variant','Item Website Specification']);
  const recheck=await sync({action:'sync',version:result.version});
  assert.equal(recheck.report.updates,0);
  assert.ok(recheck.report.changes.every(c=>c.state==='same'));
});
