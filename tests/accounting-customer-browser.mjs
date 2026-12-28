import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

async function reveal(control) {
  const closed=control.locator('xpath=ancestor::details[not(@open)]');
  while (await closed.count()) await closed.first().locator('summary').first().click();
}

itemBrowserTest('تطابق كشوف العملاء أرصدة الفترة وتفصل كشف كل عميل في التصدير والطباعة',
  'customer-statements',async ({page,origin,post})=>{
    const start='2025-01-01',from='2025-01-10',to='2025-01-31';
    const stock={item:'F01',location:'MAIN'};
    const sale={...stock,type:'sale',product:'item',qty:'1',party:'Alpha'};
    const receipt={type:'receive',invoice:'CS-OLD',cashAccount:'111'};
    await post('settings?mode=demo',{start,name:'مزرعة بيّاض'});
    for (const event of [
      {...stock,type:'purchase',ref:'FEED',date:start,price:'10',qty:'4',party:'Vendor'},
      {...sale,ref:'CS-OLD',date:'2025-01-03',price:'120'},
      {...sale,ref:'CS-NEW',date:'2025-01-12',price:'17'},
      {...sale,ref:'CS-B',date:'2025-01-15',price:'55.25',party:'Beta'},
      {...receipt,ref:'PART',date:'2025-01-20',amount:'30'},
      {...receipt,ref:'LATER',date:'2025-02-02',amount:'90'},
    ]) await post('event?mode=demo',{event});

    const url=origin+'/accounts/customers?desk=professional&mode=demo&month=2025-02';
    await page.setViewportSize({width:1440,height:900});
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.cs-desk'),form=desk.locator('#acc-cs-filters');
    const field=name=>form.locator('[name="'+name+'"]');
    const summary=desk.locator('.cs-summary');
    const sheets=desk.locator('.cs-sheet');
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
    await reveal(field('glFrom'));
    await field('glFrom').fill(from);
    await field('glTo').fill(to);
    await apply();
    const alpha=summary.locator('tbody tr').filter({hasText:'Alpha'});
    await alpha.waitFor();
    const amounts=await alpha.locator('td').allInnerTexts();
    const numbers=amounts.map(text=>Number.parseFloat(text.replace(/[\s\u200e\u200f,]/g,'')));
    for (const n of [120,17,30,107]) assert(numbers.includes(n),amounts.join(' '));
    assert.match(await summary.innerText(),/55\.25/);
    assert.doesNotMatch(await summary.innerText(),/Vendor/);
    const csv=await download();
    for (const token of ['Alpha','Beta','107','55.25']) assert(csv.includes(token),token);
    const find=summary.locator('thead input').first();
    await find.fill('Alpha');
    assert.doesNotMatch(await download(),/Beta|55\.25/);
    await summary.locator('[data-action=acc-ar-clear]').click();
    assert.match(await summary.innerText(),/Beta/);

    await alpha.locator('a[href*="/accounts/customers"][href*="party="]').first().click();
    await sheets.waitFor();
    const params=new URL(page.url()).searchParams;
    assert(params.get('party'));
    assert.equal(params.get('glFrom'),from);
    assert.equal(params.get('glTo'),to);
    await page.reload({waitUntil:'domcontentloaded'});
    await sheets.waitFor();
    assert.equal(await field('csMode').inputValue(),'ledger');
    for (const text of [await sheets.innerText(),await download()]) {
      for (const token of ['Alpha','CS-NEW','PART','107']) assert(text.includes(token),text);
      assert.doesNotMatch(text,/LATER|Beta|CS-B|Vendor/);
    }
    await sheets.locator('.actions a[href*="/accounts/general-ledger"]').click();
    await page.locator('.gl-report tbody tr').first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get('glPartyKey'),params.get('party'));
    const ledger=await page.locator('.gl-report tbody').first().innerText();
    assert.match(ledger,/CS-NEW/);
    assert.doesNotMatch(ledger,/LATER|CS-B/);
    await page.goBack();
    await sheets.waitFor();

    const customer=name=>form.locator('[data-tb-multi=party] label').filter({hasText:name}).locator('input');
    await reveal(customer('Beta'));
    assert(await customer('Alpha').isChecked());
    await customer('Beta').check();
    await field('csMode').selectOption('receivables');
    const ageing=form.locator('input[name=csFlags][value=ageing]');
    await reveal(ageing);
    await ageing.check();
    await apply();
    assert.equal(await sheets.count(),2);
    const first=sheets.filter({hasText:'Alpha'}),second=sheets.filter({hasText:'Beta'});
    assert.equal(await sheets.locator('.cs-age').count(),2);
    assert.match(await first.innerText(),/CS-OLD/);
    assert.match(await first.innerText(),/CS-NEW/);
    assert.doesNotMatch(await first.innerText(),/CS-B|LATER/);
    assert.match(await second.innerText(),/CS-B/);
    assert.doesNotMatch(await second.innerText(),/CS-OLD|CS-NEW/);
    const receivables=await download();
    for (const token of ['CS-OLD','CS-NEW','CS-B','55.25']) assert(receivables.includes(token),token);
    await page.emulateMedia({media:'print'});
    assert(await form.isHidden());
    assert(await first.isVisible() && await second.isVisible());
    const pdf=await page.pdf({preferCSSPageSize:true});
    assert.equal(pdf.toString('latin1').match(/\/Type \/Page\b/g)?.length,2);
    await page.emulateMedia({media:'screen'});
    await page.setViewportSize({width:375,height:812});
    assert.equal(await desk.evaluate(el=>getComputedStyle(el).direction),'rtl');
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.doesNotMatch(await desk.innerText(),/NaN|undefined|Infinity/);
    await page.setViewportSize({width:1440,height:900});
    await page.locator('#language').selectOption('en');
    await page.locator('html[lang=en][dir=ltr] .cs-sheet').first().waitFor();
    assert.equal(await sheets.count(),2);
    assert.equal(await field('glTo').inputValue(),to);
    assert.match(await first.innerText(),/CS-OLD/);

    await page.goto(url+'&party=missing-customer',{waitUntil:'domcontentloaded'});
    await form.waitFor();
    assert.equal(await sheets.count(),0);
    assert.equal(await summary.locator('tbody tr').filter({hasText:/Alpha|Beta/}).count(),0);
  });
