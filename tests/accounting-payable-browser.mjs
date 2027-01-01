import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

const start='2025-01-01',cutoff='2025-01-31',period='month=2025-02';
const purchase=(ref,party,price,extra={})=>({
  type:'purchase',ref,party,price,item:'F01',location:'MAIN',qty:'1',supplierBill:'BILL-'+ref,
  date:'2025-01-09',billDate:'2025-01-02',dueDate:'2025-02-10',...extra,
});

async function reveal(control) {
  const closed=control.locator('xpath=ancestor::details[not(@open)]');
  while (await closed.count()) await closed.first().locator('summary').first().click();
}

async function payables({page,post,origin},events,commands=[]) {
  await post('settings',{start,name:'مزرعة بيّاض'});
  const capital={type:'capital',date:start,ref:'OPEN',cashAccount:'111',amount:'500'};
  for (const event of [capital,...events]) await post('event',{event});
  for (const [path,body] of commands) await post('accounting/purchase-'+path,body);
  const state=async()=>{
    const response=await page.request.get(origin+'/api/state?'+period,{headers:{Origin:origin}});
    assert(response.ok());
    return response.json();
  };
  await page.setViewportSize({width:1440,height:900});
  await page.goto(origin+'/accounts/payables?desk=professional&'+period,{waitUntil:'domcontentloaded'});
  const report=page.locator('.ap-report');
  const form=report.locator('#acc-ar-filters');
  const field=name=>form.locator('[name="'+name+'"]');
  const flag=value=>form.locator('[name=arFlags][value="'+value+'"]');
  const row=ref=>report.locator('.ar-table tr[data-ar-ref="'+ref+'"]');
  const values=(ref,key)=>row(ref).locator('td[data-ar-key="'+key+'"]').evaluateAll(
    cells=>cells.map(cell=>Number(cell.dataset.value)));
  const apply=async()=>{
    const prior=await form.elementHandle();
    await form.locator('button[type=submit]').click();
    await page.waitForFunction(node=>!node.isConnected,prior);
    await prior.dispose();
    await form.waitFor();
  };
  await form.waitFor();
  return {report,form,field,flag,row,values,apply,state};
}

itemBrowserTest('تتبع الذمم الدائنة تاريخ فاتورة المورد والسداد اللاحق وتعرض ملخص الأستاذ وفروع الموردين',
  'payable-history',async fixture=>{
    const {page,submit}=fixture;
    const {report,form,field,flag,row,values,apply}=await payables(fixture,[
      purchase('AP-A','Alpha','120',{dueDate:'2025-01-12'}),
      purchase('AP-B','Beta','35',{billDate:'2025-01-05'}),
      {type:'pay',ref:'PART',date:'2025-01-20',amount:'20',invoice:'AP-A',cashAccount:'111'},
      {type:'pay',ref:'LATER',date:'2025-02-09',amount:'100',invoice:'AP-A',cashAccount:'111'},
    ],[['receipt',{ref:'PR-B',date:'2025-01-10',invoices:['AP-B']}]]);
    await row('AP-B').waitFor();
    assert.equal(await row('AP-A').count(),0);
    await field('arDate').fill(cutoff);
    await field('arBasis').selectOption('bill');
    await field('arRanges').fill('٧، ٢٠، ٤٠');
    await reveal(field('arType'));
    await field('arType').selectOption('supplier');
    assert(await form.locator('[data-ar-multi=supplierGroup]').isVisible());
    for (const key of ['group','future','delivery']) await flag(key).check();
    await apply();
    await row('AP-A').waitFor();
    const params=new URL(page.url()).searchParams;
    assert.equal(params.get('apDate'),cutoff);
    assert.equal(params.get('apType'),'supplier');
    assert.equal(params.get('apBasis'),'bill');
    assert.equal(params.get('apRanges'),'7,20,40');
    assert(!params.has('arDate'));
    for (const flag of ['group','future','delivery']) assert(params.get('apFlags').split(',').includes(flag));
    for (const [key,amount] of Object.entries({invoiced:120,paid:20,outstanding:100,future:100,remaining:0,age:29}))
      assert.deepEqual(await values('AP-A',key),[amount],key);
    assert.deepEqual(await values('AP-B','age'),[26]);
    assert.match(await row('AP-A').innerText(),/BILL-AP-A/);
    assert.match(await row('AP-A').innerText(),/LATER/);
    await row('AP-B').locator('[data-action=acc-sales-delivery-view]').click();
    const dialog=page.locator('#dialog[open]');
    await dialog.locator('[data-action=acc-print]').waitFor();
    assert.match(await dialog.innerText(),/PR-B/);
    assert.equal(await dialog.locator('[data-action=acc-sales-delivery-cancel]').count(),0);
    await dialog.locator('.dialog-head [data-action=close-dialog]').click();
    await report.locator('[data-ar-search=outstanding]').fill('>50');
    assert(await row('AP-B').isHidden());
    assert(await row('AP-A').isVisible());
    const exportButton=page.locator('.acc-detail [data-action=acc-export]');
    await reveal(exportButton);
    const [download]=await Promise.all([page.waitForEvent('download'),exportButton.click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert(csv.includes('BILL-AP-A') && csv.includes('LATER') && !csv.includes('AP-B'));
    await report.locator('[data-action=acc-ar-clear]').click();
    assert(await row('AP-B').isVisible());
    await report.locator('a[href*="/accounts/payables-summary"]').first().click();
    const summary=page.locator('.ar-summary .ar-table');
    await summary.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('apDate'),cutoff);
    for (const value of ['Alpha','Beta','100','35']) assert((await summary.innerText()).includes(value));
    await reveal(flag('glBalance'));
    await flag('glBalance').check();
    await apply();
    assert.deepEqual(await summary.locator('[data-ar-index] [data-ar-key=difference]').evaluateAll(
      cells=>cells.map(cell=>cell.dataset.value)),['0','0']);
    await report.locator('a[href*="/accounts/payables?"]').filter({hasText:'تفاصيل الذمم الدائنة'}).click();
    await row('AP-B').waitFor();
    await row('AP-B').locator('[data-action=acc-sales-payable]').click();
    const edit=page.locator('#acc-sales-payable');
    await edit.locator('[name=supplierGroup]').fill('Feed / Local');
    await edit.locator('[name=supplierTaxId]').fill('VAT-B');
    const change=await submit(edit,'accounting/purchase-organize');
    assert.equal(change.supplierTaxId,'VAT-B');
    assert.equal(change.entries[0].ref,'AP-B');
    assert.equal(change.supplierGroup,'Feed / Local');
    const parent=form.locator('[data-ar-multi=supplierGroup] input[value="Feed"]');
    await parent.waitFor({state:'attached'});
    await reveal(parent);
    await parent.check();
    await apply();
    assert.equal(await row('AP-A').count(),0);
    assert.match(await row('AP-B').innerText(),/Feed \/ Local/);
    assert.deepEqual(await values('AP-B','outstanding'),[35]);
    await page.setViewportSize({width:375,height:812});
    assert.equal(await report.evaluate(el=>getComputedStyle(el).direction),'rtl');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.doesNotMatch(await report.innerText(),/NaN|undefined|Infinity/);
    const pdf=await page.pdf({preferCSSPageSize:true});
    assert(pdf.length>2000);
  });

itemBrowserTest('تجمع مسودات صرف الذمم فواتير المورد دون تكرار الأقساط وتستبعد الفواتير المعلّقة دون ترحيل',
  'payable-drafts',async fixture=>{
    const {page,submit}=fixture;
    const {report,flag,row,values,apply,state}=await payables(fixture,[
      {type:'payment_term',ref:'SPLIT',date:start,name:'Split',installments:[
        {days:'0',percent:'50'},{days:'30',percent:'50'},
      ]},
      purchase('AP-1','Alpha','120',{termRef:'SPLIT',dueDate:'2025-02-01'}),
      purchase('AP-2','Alpha','30'),purchase('AP-3','Beta','40'),purchase('AP-HOLD','Gamma','45'),
    ],[['hold',{action:'hold',invoices:['AP-HOLD'],reason:'تدقيق الاستلام'}]]);
    const before=await state();
    await reveal(flag('terms'));
    await flag('terms').check();
    await apply();
    assert.deepEqual(await values('AP-1','outstanding'),[60,60]);
    assert.equal(await row('AP-HOLD').locator('[data-action=settle]').count(),0);
    const preview=report.locator('[data-action=acc-ap-preview]');
    assert(await preview.isHidden());
    await row('AP-1').locator('input[data-ap-select]').first().check();
    assert(await preview.isVisible());
    assert.equal(await row('AP-1').locator('input[data-ap-select]:checked').count(),1);
    const [only]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/accounting/payment-entry' &&
        r.request().postDataJSON()?.action==='previewPayables'),preview.click(),
    ]);
    assert.deepEqual(only.request().postDataJSON().installments,[{invoice:'AP-1',installmentNo:1}]);
    assert.equal((await only.json()).groups[0].amount,6000);
    await page.locator('#acc-ap-create [data-action=close-dialog]').click();
    assert.equal(await report.locator('[data-ap-count]').textContent(),'1');
    await report.locator('[data-action=acc-ap-clear]').click();
    assert(await preview.isHidden());
    await report.locator('input[data-ap-all]').check();
    assert.equal(await report.locator('input[data-ap-select]:checked').count(),5);
    assert.equal(await report.locator('[data-ap-count]').textContent(),'4');
    const [response]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' &&
        new URL(r.url()).pathname==='/api/accounting/payment-entry' &&
        r.request().postDataJSON()?.action==='previewPayables'),
      preview.click(),
    ]);
    assert(response.ok());
    const plan=await response.json();
    assert.deepEqual(plan.excluded,[{ref:'AP-HOLD',reason:'hold'}]);
    assert.deepEqual(plan.groups.map(group=>group.refs),[['AP-1','AP-2'],['AP-3']]);
    assert.deepEqual(plan.groups.map(group=>group.amount),[15000,4000]);
    const create=page.locator('#acc-ap-create');
    await create.waitFor();
    const text=await page.locator('#dialog[open]').innerText();
    for (const token of ['Alpha','Beta','AP-HOLD']) assert(text.includes(token),token);
    assert.equal((await state()).paymentDrafts.length,0);
    const request=await submit(create,'accounting/payment-entry');
    assert.equal(request.action,'draftPayables');
    assert.equal(request.token,plan.token);
    const after=await state();
    assert.deepEqual(after.paymentDrafts.map(d=>d.entries.map(e=>e.invoice).sort()).sort(),[['AP-1','AP-1','AP-2'],['AP-3']]);
    assert.deepEqual(after.paymentDrafts.flatMap(d=>d.entries).filter(e=>e.invoice==='AP-1')
      .map(e=>[Number(e.installmentNo),Number(e.amount)]),[[1,60],[2,60]]);
    assert.deepEqual(after.paymentDrafts.map(d=>Number(d.amount)).sort((a,b)=>a-b),[40,150]);
    for (const key of ['invoices','journal','paymentEntries','purchaseHolds']) assert.deepEqual(after[key],before[key],key);
    await page.locator('#dialog[open] [data-action=acc-link][href*="/accounts/payments"]').click();
    await page.waitForURL(url=>url.pathname==='/accounts/payments' && url.searchParams.get('status')==='draft');
    for (const draft of after.paymentDrafts) await page.locator('[data-payment-ref="'+draft.ref+'"]').waitFor();
  });

itemBrowserTest('تحفظ المزرعة حدود الأعمار ويمكن مراجعة سلفة موظف دون إسنادها إلى مورد بالاسم ذاته',
  'payable-staff',async fixture=>{
    const {page,submit,origin}=fixture;
    const {report,flag,row,values,apply,field}=await payables(fixture,[purchase('VENDOR','Sami','40')]);
    await page.goto(origin+'/accounts/settings?'+period);
    await page.locator('[data-action=acc-settings]').first().click();
    const settings=page.locator('#acc-settings');
    await settings.locator('[name=ageingRange]').fill('٥، ٢٥، ٤٥');
    await submit(settings,'accounting/settings');
    await page.goto(origin+'/accounts/payables?desk=professional&'+period);
    await row('VENDOR').waitFor();
    assert.equal(await field('arRanges').inputValue(),'5, 25, 45');
    await report.locator('a[href*="/accounts/payment-reconciliation"]').click();
    await page.locator('[data-action=acc-collections-advance]').first().click();
    const form=page.locator('#acc-collections-advance');
    await form.locator('[name=ref]').fill('STAFF');
    await form.locator('[name=direction]').selectOption('employee');
    await form.locator('[name=party]').fill('Sami');
    await form.locator('[name=amount]').fill('15');
    const request=await submit(form,'event');
    assert.equal(request.event.employee,true);
    assert.equal(request.event.direction,'ap');
    await page.goto(origin+'/accounts/payables?desk=professional&'+period);
    await row('VENDOR').waitFor();
    assert.equal(await row('STAFF').count(),0);
    await reveal(flag('employees'));
    await flag('employees').check();
    await field('arType').selectOption('other');
    await apply();
    assert.deepEqual(await values('STAFF','outstanding'),[-15]);
    assert.equal(await row('VENDOR').count(),0);
    assert.match(await row('STAFF').innerText(),/سلفة موظف/);
  });
