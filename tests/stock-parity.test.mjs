import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { stockMenu } from '../app/stock/_components/menu.js';
import { farmRoute } from '../public/farm-routes.js';
import { stockViews } from '../public/stock-routes.js';
import { simpleItemBalance, serialBatchBalance } from '../public/stock-detail-reports.js';

const read = file => JSON.parse(readFileSync(file, 'utf8'));
const { targets, additionalPaths } = read(new URL('../docs/stock-parity.json', import.meta.url));
const sources = ['W', 'S', 'I', 'R'];
const expected = source => targets.filter(([, , flags]) => flags.includes(source)).map(([id]) => id);
const pathFor = view => view.startsWith('/') ? view : view ? '/stock/' + view : '/stock';
const paths = finance => stockMenu(String, finance).flatMap(section => section.links.map(link => pathFor(link.view)));
function unique(values, scope) {
  const seen = new Set();
  for (const value of values) {
    assert(!seen.has(value), scope + ' · ' + value);
    seen.add(value);
  }
  return seen;
}

test('جرد روابط مخازن ERPNext يفصل مساحة العمل والشريطين وملفات تعريف التقارير', () => {
  assert.equal(unique(targets.map(([id])=>id), 'هدف مكرر').size, 100);
  assert.deepEqual(sources.map(key => expected(key).length), [70, 30, 52, 54]);
  assert.equal(new Set([...expected('W'), ...expected('S')]).size, 92);
  assert.equal(targets.filter(([, , flags])=>flags==='R').length, 7);
  const notes = readFileSync(new URL('../docs/stock-parity.md', import.meta.url), 'utf8');
  for (const [id, path, flags] of targets) {
    assert.match(id, /^(Workspace|Dashboard|Report|DocType|Page):.+$/);
    assert(flags.length && flags === sources.filter(key=>flags.includes(key)).join(''), id);
    assert.equal(id.startsWith('Report:'), flags.includes('R'), id);
    // A missing feature must stay visible. Never substitute an unrelated
    // menu item to reach a nominal count.
    if (path === null) {
      assert(!flags.includes('W') && !flags.includes('S'), id);
      assert(notes.includes(id), 'هدف بلا مسار أو تفسير · ' + id);
    } else assert.match(path, /^\/[a-z0-9/-]+$/);
  }
});

const item='A',location='W',start='2025-01-01',from='2025-02-01',to='2025-02-28';
const articles=[{code:item,name:'Feed',group:'G',unit:'kg'}, {code:'Z',name:'Empty',group:'G',unit:'kg'}];
const data={start,month:'2025-02',inventory:articles,items:articles,itemGroups:[{code:'G',name:'Grain'}],
  locations:[{code:location},{code:'E'}],materialMoves:[
    {type:'purchase',ref:'A1',item,location,date:start,qty:3000,value:100,balance:3000,balanceValue:100},
    {type:'transfer',ref:'T1',item,location,date:from,qty:1000,to:'E',value:0,balance:3000,balanceValue:100},
  ],stockRecords:[
    {kind:'stock-item',code:item,brand:'M'},
    {kind:'stock-brand',code:'M',name:'Mill'},
    ...['B1','B2'].map(code=>({kind:'stock-batch',code,item})),
    {kind:'stock-bundle',code:'X',item,ref:'A1',date:start,batch:'B1',serials:['N10','N1'],qty:2000},
    {kind:'stock-bundle',code:'Y',item,ref:'A1',date:start,batch:'B2',serials:['N2'],qty:1000},
    {kind:'stock-bundle',code:'Z',item,ref:'T1',date:from,batch:'B1',serials:['N10'],qty:1000},
  ]};

test('يحتفظ رصيد الصنف البسيط بالأصناف غير المتحركة ويفصل المستودعات والعلامة التجارية',()=>{
  const {rows}=simpleItemBalance(data,{to});
  assert.deepEqual(rows.map(r=>[r.item,r.location,r.qty]),[['A','E',1000],['A','W',2000],['Z',undefined,0]]);
  assert.equal(rows[0].groupName,'Grain');
  assert.equal(rows[1].brand,'Mill');
  assert.equal(simpleItemBalance(data,{to:start,location:'E'}).rows[0].qty,0);
});

test('رصيد الدفعة يعرض أرقامها المتاحة بعد النقل ويطابق الإجمالي من دون مضاعفة الكسور',()=>{
  const {rows}=serialBatchBalance(data,{from,to,financial:true});
  const [east,received,west,b1,b2]=rows;
  assert.deepEqual([east.qty,received.incoming,west.qty,b1.outgoing],[1000,1000,2000,1000]);
  assert.deepEqual(west.numbers,['N1','N2']);
  assert.deepEqual(received.numbers,['N10']);
  assert.equal(west.openingValue,b1.openingValue+b2.openingValue);
  assert.equal(west.value,b1.value+b2.value);
  assert.equal(east.value+west.value,100);
  assert.equal(b2.value,33);
  const before=serialBatchBalance(data,{from:start,to:start,financial:false}).rows;
  assert.deepEqual(before[0].numbers,['N1','N2','N10']);
  assert(before.every(row=>!('openingValue' in row || 'value' in row)));
});

test('جميع مسارات بيّاض المقابلة والإضافية مسجّلة وقابلة للتوجيه مرة واحدة', () => {
  const mapped = targets.map(([, path])=>path).filter(Boolean);
  const inventory = unique([...mapped, ...additionalPaths], 'مسار مكرر في جدول المقارنة');
  const menu = unique(paths(true), 'مسار مكرر في قائمة بيّاض');
  assert.deepEqual(menu, inventory);
  assert.deepEqual(new Set([...menu].filter(p=>p.startsWith('/stock/'))), new Set([...stockViews].map(pathFor)));
  for (const path of menu) assert.equal(farmRoute(path)?.url, path, path);
  for (const path of unique(paths(false), 'مسار مكرر لأمين المستودع')) assert(menu.has(path), path);
});

// Use only the operator-supplied source directory. CI does not require an
// ERPNext installation, a running Frappe server or a customer login.
const root = process.env.ERPNEXT_STOCK_PATH;
if (root) test('مطابقة كل هدف مع ملفات ERPNext المحلية وتحديد أي تقرير جديد أو محذوف', () => {
  const workspace = read(join(root, 'workspace', 'stock', 'stock.json'));
  const sidebar = read(join(root, 'sidebar', 'stock', 'stock.json'));
  const links = entries => entries.filter(row=>row.type==='Link' && !row.hidden)
    .map(row=>row.link_type + ':' + row.link_to);
  const folder = join(root, 'report');
  const reports = readdirSync(folder, {recursive:true}).filter(path=>path.endsWith('.json'))
    .map(path=>read(join(folder, path))).filter(row=>row.doctype==='Report' && !row.disabled)
    .map(row=>'Report:' + row.name);
  const actual = { W:links(workspace.links), S:links(sidebar.items), I:links(workspace.sidebar_items), R:reports };
  for (const source of sources) {
    const found = unique(actual[source], 'هدف مكرر في المصدر ' + source);
    const snapshot = new Set(expected(source));
    const missing = [...snapshot].filter(id=>!found.has(id));
    const added = [...found].filter(id=>!snapshot.has(id));
    assert.deepEqual({source, missing, added}, {source, missing:[], added:[]});
  }
});

// Orders and invoices have schedules. Stock notes only carry the referenced
// currency and prices in the upstream schema. Check these contracts separately
// from link coverage so a schema change cannot pass as a navigation change.
if (root) test('تطابق مراجع حقول العملة وشروط السداد وأنواع المستندات الستة مع ERPNext المحلي',async()=>{
  const {customTargets}=await import('../public/stock-custom-fields.js');
  const schema=(module,kind)=>read(join(root,'..',module,'doctype',kind,kind+'.json'));
  const fields=doc=>new Map(doc.fields.map(f=>[f.fieldname,f]));
  for (const [kind,module] of Object.entries({'stock-sales-order':'selling','stock-purchase-order':'buying',
    'stock-purchase-receipt':'stock','stock-delivery-note':'stock',sale:'accounts',purchase:'accounts'})) {
    const name=customTargets[kind];
    const doc=schema(module,name.toLowerCase().replaceAll(' ','_')),index=fields(doc);
    assert.equal(doc.name,name);
    const child=index.get('items');
    assert.equal(child.fieldtype,'Table');
    assert.equal(child.options,name+' Item');
    const items=schema(module,child.options.toLowerCase().replaceAll(' ','_'));
    assert.equal(items.istable,1);
    for (const key of ['item_code','qty','rate']) assert.ok(fields(items).has(key),items.name+' '+key);
    for (const key of ['currency','conversion_rate','net_total','base_net_total','grand_total','base_grand_total'])
      assert.ok(index.has(key),name+' '+key);
    if (module!=='stock') {
      assert.equal(index.get('payment_terms_template').options,'Payment Terms Template');
      assert.equal(index.get('payment_schedule').options,'Payment Schedule');
    }
    if (module==='accounts') assert.equal(index.get('due_date').fieldtype,'Date');
  }
  const template=fields(schema('accounts','payment_terms_template_detail'));
  const schedule=fields(schema('accounts','payment_schedule'));
  for (const key of ['invoice_portion','credit_days','credit_months','discount_type','discount',
    'discount_validity_based_on','discount_validity']) {
    assert.ok(template.has(key),key);
    assert.ok(schedule.has(key),key);
  }
  for (const key of ['payment_amount','paid_amount','discounted_amount','outstanding','discount_date'])
    assert.ok(schedule.has(key),key);
  const entry=fields(schema('accounts','payment_entry_reference'));
  for (const key of ['payment_term','allocated_amount','payment_term_outstanding','payment_term_discount'])
    assert.ok(entry.has(key),key);
  assert.deepEqual(template.get('due_date_based_on').options.trim().split('\n'),[
    'Day(s) after invoice date','Day(s) after the end of the invoice month','Month(s) after the end of the invoice month']);
  const exchange=fields(schema('setup','currency_exchange'));
  for (const key of ['for_buying','for_selling','exchange_rate']) assert.ok(exchange.has(key),key);
});
