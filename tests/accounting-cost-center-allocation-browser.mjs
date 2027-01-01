import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

itemBrowserTest('دورة توزيع مركز التكلفة وترتيب الحصص ومعاينة السريان والتصفية والتصدير','cca-browser',
  async({page,origin,post,submit})=>{
    const path=origin+'/accounts/budget?desk=professional&section=cost-center-allocation&month=2025-02';
    const setup='accounting/professional',date='2025-01-01';
    await post('settings',{start:date,name:'مزرعة النخيل'});
    for (const [ref,name] of [['C0','التشغيل'],['C1','الإنتاج'],['C2','النقل'],['GROUP','المجموعة']])
      await post('event',{event:{type:'cost_center',date,ref,name,isGroup:ref==='GROUP'}});
    await post(setup,{kind:'allocation',version:0,code:'NEXT',values:{
      action:'submit',source:'C0',from:'2025-03-01',targets:[{center:'C2',percent:'100'}],
    }});
    await page.setViewportSize({width:1380,height:960});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.cca-desk'),form=page.locator('#acc-pbudget-allocation'),confirmation=page.locator('#acc-cca-action');
    const field=key=>form.locator('[name="'+key+'"]');
    const op=key=>form.locator('[data-cca-op="'+key+'"]');
    const card=status=>desk.locator('[data-cca][data-status="'+status+'"]');
    const action=(target,key)=>target.locator('[data-action="acc-cca-'+key+'"]');
    await card('scheduled').waitFor();
    await desk.locator('[data-action=acc-pbudget-allocation]').click();
    assert(!await field('company').isEditable());
    assert.equal(await field('source').locator('option[value=GROUP]').count(),0);
    await field('source').selectOption('C0');
    await field('from').fill('2025-03-01');
    assert(await field('from').evaluate(el=>el.validity.customError));
    await field('from').fill(date);
    assert.match(await form.locator('[data-cca-warning]').textContent(),/2025-02-28/);
    await field('name').fill('توزيع الشتاء');
    await op('remove').last().click();
    assert.equal(await form.locator('[data-cca-row]').count(),1);
    await op('add').click();
    await op('equal').click();
    assert.equal(await field('percent1').inputValue(),'50');
    const target=await field('target2').inputValue();
    await op('up').last().click();
    assert.equal(await field('target1').inputValue(),target);
    await field('preview').fill('100.01');
    await field('percent1').fill('33.333333');
    assert(!await form.evaluate(f=>f.checkValidity()));
    await op('balance').click();
    assert.equal(await field('percent2').inputValue(),'66.666667');
    assert(await form.evaluate(f=>f.checkValidity()));
    assert.match(await form.locator('[data-cca-row] output').first().textContent(),/33\.34/);
    // Allocation editor.
    await form.locator('[data-save-draft]').click();
    await card('draft').waitFor();
    const code=await card('draft').getAttribute('data-cca');
    assert.match(code,/^CC-ALLOC-\d{5}$/);
    await action(card('draft'),'edit').click();
    assert.equal(await field('percent1').inputValue(),'33.333333');
    const result=await submit(form,setup);
    assert.equal(result.values.action,'submit');
    assert.equal(result.values.targets[0].center,target);
    await card('effective').waitFor();
    assert.match(await card('effective').textContent(),/2025-02-28/);
    await page.locator('.toast.warning').filter({hasText:'2025-02-28'}).waitFor();
    // Allocation register.
    await action(card('effective'),'share').click();
    const sheet=page.locator('#dialog .cca-share');
    const address=await sheet.locator('input').inputValue();
    const shared=new URL(address);
    assert.equal(shared.origin,origin);
    assert.equal(shared.pathname,'/accounts/budget');
    assert.deepEqual(['mode','desk','section','ccTerm'].map(key=>shared.searchParams.get(key)),
      [null,'professional','cost-center-allocation',code]);
    const mail=new URL(await sheet.locator('a').getAttribute('href'));
    assert.equal(mail.protocol,'mailto:');
    assert(mail.searchParams.get('body').startsWith(address));
    await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{
      writeText:async text=>{window.copied=text;},
    }}));
    await sheet.locator('[data-copy-link]').click();
    assert.equal(await page.evaluate(()=>window.copied),address);
    await page.keyboard.press('Escape');
    await page.emulateMedia({media:'print'});
    await page.evaluate(()=>{
      window.print=()=>{window.printed=[...document.querySelectorAll('[data-cca]')]
        .filter(el=>el.getClientRects().length).map(el=>el.dataset.cca);};
    });
    await action(card('effective'),'print').dispatchEvent('click');
    await page.waitForFunction(()=>window.printed!==undefined);
    assert.deepEqual(await page.evaluate(()=>window.printed),[code]);
    await page.emulateMedia({media:'screen'});
    assert.equal(await desk.locator('[data-cca]:visible').count(),2);
    await action(card('effective'),'copy').click();
    assert.equal(await field('code').inputValue(),'');
    assert.equal(await field('percent1').inputValue(),'33.333333');
    await page.keyboard.press('Escape');
    const filters=desk.locator('#acc-cca-filters');
    await filters.locator('[name=ccDate]').fill('2025-03-02');
    await filters.locator('[name=ccStatus]').selectOption('expired');
    await filters.locator('button[type=submit]').click();
    await card('expired').waitFor();
    assert.equal(new URL(page.url()).searchParams.get('ccStatus'),'expired');
    const [download]=await Promise.all([page.waitForEvent('download'),action(desk,'export').click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert(csv.includes(code) && csv.includes('33.333333') && !csv.includes('NEXT'));
    await action(card('expired'),'rename').click();
    await confirmation.locator('[name=newCode]').fill('CC-WINTER');
    await submit(confirmation,setup);
    const renamed=desk.locator('[data-cca="CC-WINTER"]');
    await renamed.waitFor();
    await action(renamed,'cancel').click();
    await submit(confirmation,setup);
    await card('cancelled').waitFor();
    await action(card('cancelled'),'amend').click();
    await submit(confirmation,setup);
    await card('draft').waitFor();
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await action(card('draft'),'edit').click();
    assert.equal(await field('percent2').inputValue(),'66.666667');
    // Mobile allocation.
    assert(await form.evaluate(f=>[f.closest('dialog'),f.closest('.dialog-body'),...f.querySelectorAll('[data-cca-row]')]
      .every(el=>el.scrollWidth<=el.clientWidth+1)));
    await page.keyboard.press('Escape');
    await action(card('draft'),'delete').click();
    await submit(confirmation,setup);
    await card('draft').waitFor({state:'detached'});
  });
