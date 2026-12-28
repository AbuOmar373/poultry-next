import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

const start='2025-01-01';
const cutoff='2025-01-31';
const stock={item:'F01',location:'MAIN',qty:'1'};
const supply={...stock,type:'purchase',ref:'FEED',date:start,price:'10',qty:'4',party:'المورّد'};
const sale={...stock,type:'sale',product:'item',date:'2025-01-03',ref:'AR-A',price:'120',party:'Alpha',dueDate:'2025-01-12'};
const receipt={type:'receive',ref:'PART',date:'2025-01-20',amount:'20',invoice:'AR-A',cashAccount:'111'};

async function reveal(control) {
  // Some controls are nested in the collapsed advanced filters.
  const closed=control.locator('xpath=ancestor::details[not(@open)]');
  while (await closed.count()) await closed.first().locator('summary').first().click();
}

async function receivables({page,post,origin},events) {
  await post('settings?mode=demo',{start,name:'مزرعة بيّاض'});
  for (const event of events) await post('event?mode=demo',{event});
  await page.setViewportSize({width:1440,height:900});
  await page.goto(origin+'/accounts/receivables?desk=professional&mode=demo&month=2025-02',
    {waitUntil:'domcontentloaded'});
  const report=page.locator('.ar-report');
  const form=report.locator('#acc-ar-filters');
  const field=name=>form.locator('[name="'+name+'"]');
  const flag=value=>form.locator('[name=arFlags][value="'+value+'"]');
  const row=ref=>report.locator('.ar-table tr[data-ar-ref="'+ref+'"]');
  const cells=(ref,key)=>row(ref).locator('td[data-ar-key="'+key+'"]');
  const submit=form.locator('button[type=submit]');
  const apply=async()=>{
    const old=await form.elementHandle();
    await submit.click();
    await page.waitForFunction(node=>!node.isConnected,old);
    await old.dispose();
    await form.waitFor();
  };
  const values=async(ref,key)=>{
    const texts=await cells(ref,key).allInnerTexts();
    return texts.map(text=>Number.parseFloat(text.replace(/[\s\u200e\u200f,]/g,'').replace('−','-')));
  };
  await form.waitFor();
  return {report,form,field,flag,row,cells,submit,apply,values};
}

itemBrowserTest('تعرض الذمم رصيد التاريخ السابق ومقبوضاته اللاحقة وتنتقل بالاختيارات إلى ملخص العملاء',
  'receivable-history',async fixture=>{
    const {page,submit}=fixture;
    const ar=await receivables(fixture,[
      supply,sale,{...sale,ref:'AR-B',date:'2025-01-09',dueDate:'2025-02-10',party:'Beta',price:'35'},receipt,
      {...receipt,ref:'LATER',date:'2025-02-09',amount:'100'},
    ]);
    const {form,report,field,flag,row,values,apply}=ar;
    await row('AR-B').waitFor();
    assert.equal(await row('AR-A').count(),0);
    await field('arDate').fill(cutoff);
    await reveal(field('arRanges'));
    await field('arRanges').fill('30,10');
    await ar.submit.click();
    await form.locator('[role=alert]').filter({hasText:/\S/}).waitFor();
    assert.equal(await row('AR-A').count(),0);
    await field('arRanges').fill('7,20,40');
    await reveal(flag('future'));
    await flag('future').check();
    await flag('group').check();
    await apply();
    await row('AR-A').waitFor();
    assert.equal(await field('arDate').inputValue(),cutoff);
    assert.equal((await field('arRanges').inputValue()).replaceAll(' ',''),'7,20,40');
    assert(await flag('group').isChecked());
    for (const [key,expected] of Object.entries({invoiced:120,paid:20,outstanding:100,future:100,remaining:0,age:19}))
      assert.deepEqual(await values('AR-A',key),[expected],key);
    assert.deepEqual(await values('AR-B','age'),[-10]);
    assert.match(await row('AR-A').innerText(),/LATER/);
    const button=page.locator('.acc-detail [data-action=acc-export]');
    await reveal(button);
    const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
    const csv=await readFile(await file.path(),'utf8');
    for (const value of ['AR-A','AR-B','LATER','Alpha','Beta','100','35']) assert(csv.includes(value),value);
    await report.locator('[data-ar-search=outstanding]').fill('>50');
    assert(await row('AR-B').isHidden());
    assert(await row('AR-A').isVisible());
    const [filtered]=await Promise.all([page.waitForEvent('download'),button.click()]);
    const visible=await readFile(await filtered.path(),'utf8');
    assert(visible.includes('AR-A') && !visible.includes('AR-B'));
    await report.locator('[data-action=acc-ar-clear]').click();
    assert(await row('AR-B').isVisible());
    const pdf=await page.pdf({preferCSSPageSize:true});
    assert(pdf.length>2000);

    await reveal(field('arBasis'));
    await field('arBasis').selectOption('posting');
    await apply();
    assert.deepEqual(await values('AR-A','age'),[28]);
    assert.deepEqual(await values('AR-B','age'),[22]);
    const summary=report.locator('a[href*="/accounts/receivables-summary"]').first();
    await summary.click();
    const table=page.locator('.ar-summary table').first();
    await table.waitFor();
    assert.equal(new URL(page.url()).searchParams.get('arDate'),cutoff);
    const text=await table.innerText();
    for (const value of ['Alpha','Beta','100','35']) assert(text.includes(value),value);
    await reveal(flag('glBalance'));
    await flag('glBalance').check();
    await apply();
    assert.deepEqual(await table.locator('[data-ar-index] [data-ar-key=difference]').evaluateAll(
      cells=>cells.map(cell=>cell.dataset.value)),['0','0']);
    await page.goBack();
    await table.waitFor();
    await page.goBack();
    await row('AR-B').waitFor();

    // A sales assignment changes the available filters, never the ledger.
    const edit=row('AR-B').locator('[data-action=acc-sales-receivable]');
    await reveal(edit);
    await edit.click();
    const dialog=page.locator('#acc-sales-receivable');
    const fields={customerGroup:'Retail',territory:'North',salesPerson:'Ali',salesPartner:'Farm'};
    for (const [name,value] of Object.entries(fields)) await dialog.locator('[name="'+name+'"]').fill(value);
    const request=await submit(dialog,'accounting/sales-organize');
    assert.equal(request.entries[0].ref,'AR-B');
    for (const [name,value] of Object.entries(fields)) assert.equal(request[name],value);
    const north=form.locator('details[data-ar-multi=territory] input[value="North"]');
    await north.waitFor({state:'attached'});
    await reveal(north);
    await north.check();
    await apply();
    assert.equal(await row('AR-A').count(),0);
    assert.deepEqual(await values('AR-B','outstanding'),[35]);
    await form.locator('[data-action=acc-ar-reset]').click();
    await page.waitForURL(url=>!url.searchParams.has('arDate'));
    assert.equal(await flag('future').isChecked(),false);

    await page.goto(fixture.origin+'/accounts/receivables?desk=professional&mode=demo&month=2025-01');
    await row('AR-A').waitFor();
    await reveal(field('arType'));
    await field('arType').selectOption('supplier');
    assert(await form.locator('[data-ar-multi=customerGroup]').isHidden());
    await field('arType').selectOption('customer');
    assert(await form.locator('[data-ar-multi=customerGroup]').isVisible());
    await flag('future').check();
    await apply();
    assert.deepEqual(await values('AR-A','future'),[100]);
    assert.equal(await field('arDate').inputValue(),cutoff);
    assert.equal(new URL(page.url()).searchParams.get('month'),'2025-02');
  });

itemBrowserTest('تتوزع الدفعات اللاحقة على أقساط الذمم بعملة العميل دون إخفاء أجزاء الدينار',
  'receivable-terms',async fixture=>{
    const {page}=fixture;
    const {report,field,flag,row,values,apply}=await receivables(fixture,[
      {type:'fx_account',date:start,ref:'KWD',currency:'KWD',precision:3,fxName:'دينار'},
      {type:'fx_rate',date:start,ref:'RATE',currency:'KWD',purpose:'market',fxRate:'12.5'},
      {type:'payment_term',date:start,ref:'SPLIT',name:'Split',installments:[
        {days:'0',percent:'30'},{days:'15',percent:'50'},{days:'30',percent:'20'},
      ]},supply,
      {...sale,price:'100.001',invoiceRateRef:'RATE',termRef:'SPLIT',dueDate:'2025-02-02'},
      {...receipt,ref:'K1',date:'2025-02-05',settlementRateRef:'RATE',amount:'20'},
      {...receipt,ref:'K2',date:'2025-02-06',settlementRateRef:'RATE',amount:'15'},
    ]);
    await row('AR-A').waitFor();
    assert.deepEqual(await values('AR-A','outstanding'),[812.51]);
    await field('arDate').fill(cutoff);
    await reveal(flag('terms'));
    for (const key of ['terms','future','currency']) await flag(key).check();
    await apply();
    assert.equal(await row('AR-A').count(),3);
    assert.deepEqual(await values('AR-A','age'),[28,13,-2]);
    assert.deepEqual(await values('AR-A','outstanding'),[30,50.001,20]);
    assert.deepEqual(await values('AR-A','future'),[30,5,0]);
    assert.deepEqual(await values('AR-A','remaining'),[0,45.001,20]);
    assert.match(await row('AR-A').first().innerText(),/K1/);
    assert.match(await row('AR-A').nth(1).innerText(),/K2/);
    assert.match(await report.innerText(),/KWD/);
    await page.setViewportSize({width:375,height:812});
    assert.equal(await report.evaluate(el=>getComputedStyle(el).direction),'rtl');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.doesNotMatch(await report.innerText(),/NaN|undefined|Infinity/);
  });
