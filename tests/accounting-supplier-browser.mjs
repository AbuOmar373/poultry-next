import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

async function reveal(control) {
  const closed=control.locator('xpath=ancestor::details[not(@open)]');
  while (await closed.count()) await closed.first().locator('summary').first().click();
}

itemBrowserTest('تفصل كشوف الموردين الالتزامات عن المبيعات وتراعي مجموعات الموردين وإيقاف السداد',
  'supplier-statements',async ({page,origin,post})=>{
    const start='2025-01-01',from='2025-01-10',to='2025-01-31';
    const stock={item:'F01',location:'MAIN',qty:'1'};
    const purchase=(ref,party,date,price)=>({
      ...stock,type:'purchase',ref,party,date,price,supplierBill:'BILL-'+ref,billDate:'2025-01-02',
    });
    const payment={type:'pay',invoice:'SP-OLD',cashAccount:'111'};
    await post('settings?mode=demo',{start,name:'مزرعة بيّاض'});
    for (const event of [
      {type:'capital',ref:'CASH',date:start,cashAccount:'111',amount:'500'},
      {type:'open_due',ref:'WAGES',direction:'wages',party:'Alpha',date:start,amount:'75'},
      purchase('SP-OLD','Alpha','2025-01-03','160'),
      purchase('SP-NEW','Alpha','2025-01-12','24'),
      purchase('SP-HOLD','Beta','2025-01-13','33.25'),
      {...stock,type:'sale',ref:'CUSTOMER',product:'item',party:'Alpha',date:'2025-01-15',price:'205'},
      {...payment,ref:'PART',date:'2025-01-20',amount:'40'},
      {...payment,invoice:'WAGES',ref:'STAFF-PAY',date:'2025-01-21',amount:'8'},
      {...payment,ref:'LATER',date:'2025-02-02',amount:'120'},
    ]) await post('event?mode=demo',{event});
    await post('accounting/purchase-organize?mode=demo',{
      entries:[{ref:'SP-NEW',version:0}],supplierGroup:'Feed / Local',supplierTaxId:'VAT-A',
    });
    await post('accounting/purchase-hold?mode=demo',{
      action:'hold',invoices:['SP-HOLD'],reason:'تدقيق الاستلام',
    });

    const url=origin+'/accounts/suppliers?desk=professional&mode=demo&month=2025-02';
    await page.setViewportSize({width:1440,height:900});
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.cs-desk'),form=desk.locator('#acc-cs-filters');
    const field=name=>form.locator('[name="'+name+'"]');
    const summary=desk.locator('.cs-summary'),sheets=desk.locator('.cs-sheet');
    const apply=async()=>{
      const old=await form.elementHandle();
      await form.locator('[type=submit]').click();
      await page.waitForFunction(node=>!node.isConnected,old);
      await old.dispose();
      await form.waitFor();
    };
    const download=async()=>{
      const button=page.locator('.acc-detail [data-action=acc-export]');
      await reveal(button);
      const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
      return readFile(await file.path(),'utf8');
    };
    await form.waitFor();
    await field('glFrom').fill(from);
    await field('glTo').fill(to);
    const parent=form.locator('[data-tb-multi=supplierGroup] input[value=Feed]');
    await reveal(parent);
    await parent.check();
    await apply();
    const alpha=summary.locator('tbody tr').filter({hasText:'Alpha'});
    await alpha.waitFor();
    assert.match(await alpha.innerText(),/Feed \/ Local/);
    const amounts=await alpha.locator('td').allInnerTexts();
    const numbers=amounts.map(text=>Number.parseFloat(text.replace(/[\s\u200e\u200f,]/g,'')));
    for (const value of [160,24,40,144]) assert(numbers.includes(value),amounts.join(' '));
    assert.doesNotMatch(await summary.innerText(),/Beta|205/);
    const filtered=await download();
    assert.match(filtered,/144/);
    assert.doesNotMatch(filtered,/Beta|205/);
    await reveal(parent);
    await parent.uncheck();
    await apply();
    assert.match(await summary.innerText(),/33\.25/);
    const csv=await download();
    for (const token of ['Alpha','Beta','144','33.25']) assert(csv.includes(token),token);

    await alpha.locator('a[href*="/accounts/suppliers"][href*="party="]').first().click();
    await sheets.waitFor();
    assert.match(await sheets.innerText(),/VAT-A/);
    const params=new URL(page.url()).searchParams;
    assert(params.get('party'));
    assert.equal(params.get('glFrom'),from);
    assert.equal(params.get('glTo'),to);
    const vouchers=new URL(await sheets.locator('.actions a[href*="/accounts/payments"]').getAttribute('href'),origin);
    assert.equal(vouchers.searchParams.get('party'),params.get('party'));
    assert.equal(vouchers.searchParams.get('partyType'),'supplier');
    assert.equal(vouchers.searchParams.has('side'),false);
    await sheets.locator('.actions a[href*="/accounts/payments"]').click();
    const paymentList=page.locator('.pe-desk');
    const kind=paymentList.locator('[data-acc-filter=partyType]');
    await paymentList.locator('[data-payment-ref="PART"]').first().waitFor();
    assert.equal(await kind.inputValue(),'supplier');
    assert.equal(await paymentList.locator('[data-payment-ref="STAFF-PAY"]').count(),0);
    await kind.selectOption('other');
    await paymentList.locator('[data-payment-ref="STAFF-PAY"]').first().waitFor();
    assert.equal(await paymentList.locator('[data-payment-ref="PART"]').count(),0);
    await page.goBack();
    await page.goBack();
    await sheets.waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await sheets.waitFor();
    assert.equal(await field('csMode').inputValue(),'ledger');
    for (const text of [await sheets.innerText(),await download()]) {
      for (const token of ['Alpha','SP-NEW','PART','144']) assert(text.includes(token),text);
      assert.doesNotMatch(text,/LATER|Beta|SP-HOLD|CUSTOMER/);
    }
    await sheets.locator('.actions a[href*="/accounts/general-ledger"]').click();
    await page.locator('.gl-report tbody tr').first().waitFor();
    const gl=new URL(page.url()).searchParams;
    assert.equal(gl.get('glPartyKey'),params.get('party'));
    assert.equal(gl.get('partyType'),'supplier');
    const ledger=await page.locator('.gl-report tbody').first().innerText();
    assert.match(ledger,/SP-NEW/);
    assert.doesNotMatch(ledger,/LATER|SP-HOLD|CUSTOMER/);
    await page.goBack();
    await sheets.waitFor();

    const supplier=name=>form.locator('[data-tb-multi=party] label').filter({hasText:name}).locator('input');
    await reveal(supplier('Beta'));
    assert(await supplier('Alpha').isChecked());
    await supplier('Beta').check();
    await field('csMode').selectOption('payables');
    const ageing=form.locator('input[name=csFlags][value=ageing]');
    await reveal(ageing);
    await ageing.check();
    await apply();
    const first=sheets.filter({hasText:'Alpha'}),second=sheets.filter({hasText:'Beta'});
    assert.equal(await sheets.count(),2);
    assert.equal(await sheets.locator('.cs-age').count(),2);
    assert.match(await first.innerText(),/BILL-SP-OLD/);
    assert.match(await first.innerText(),/BILL-SP-NEW/);
    assert.doesNotMatch(await first.innerText(),/SP-HOLD|LATER|CUSTOMER/);
    assert.match(await second.innerText(),/BILL-SP-HOLD/);
    assert.doesNotMatch(await second.innerText(),/SP-OLD|SP-NEW/);
    const payables=await download();
    for (const ref of ['BILL-SP-OLD','BILL-SP-NEW','BILL-SP-HOLD','33.25']) assert(payables.includes(ref),ref);
    assert.equal(await sheets.locator('[data-action=settle]').count(),0);
    await page.emulateMedia({media:'print'});
    assert(await form.isHidden());
    assert(await first.isVisible() && await second.isVisible());
    const pdf=await page.pdf({preferCSSPageSize:true});
    assert.equal(pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length,2);
    await page.emulateMedia({media:'screen'});
    await field('glTo').fill('2025-02-28');
    await apply();
    assert.doesNotMatch(await first.innerText(),/SP-OLD/);
    assert.equal(await first.locator('[data-action=settle][data-value="SP-NEW"]').count(),1);
    assert.equal(await second.locator('[data-action=settle]').count(),0);
    await page.setViewportSize({width:375,height:812});
    assert.equal(await desk.evaluate(el=>getComputedStyle(el).direction),'rtl');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.doesNotMatch(await desk.innerText(),/NaN|undefined|Infinity/);
    await page.setViewportSize({width:1440,height:900});
    await page.locator('#language').selectOption('en');
    await page.locator('html[lang=en][dir=ltr] .cs-sheet').first().waitFor();
    assert.equal(await sheets.count(),2);
    assert.equal(await field('glTo').inputValue(),'2025-02-28');
    assert.match(await first.innerText(),/BILL-SP-NEW/);

    await page.goto(url+'&party=missing-supplier',{waitUntil:'domcontentloaded'});
    await form.waitFor();
    assert.equal(await sheets.count(),0);
    assert.equal(await summary.locator('tbody tr').filter({hasText:/Alpha|Beta/}).count(),0);
  });
