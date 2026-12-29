import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('حفظ قالب بالسنتيمتر ونشره وتحديثه لسندات القبض والصرف مع فصل صورة المحاذاة عن الطباعة',
  'cheque-desk',async({page,origin,post,submit})=>{
    const date='2025-01-01';
    await post('settings?mode=demo',{name:'مزرعة النخيل',start:date});
    const add=event=>post('event?mode=demo',{event:{date,...event}});
    const goto=name=>page.goto(origin+'/accounts/'+name+'?mode=demo&month=2025-01&desk=professional',
      {waitUntil:'domcontentloaded'});
    const action=(name,ref)=>page.locator('[data-action="acc-banking-'+name+'"][data-value="'+ref+'"]');
    const dialog=page.locator('#dialog[open]');
    const close=()=>dialog.locator('.dialog-head [data-action=close-dialog]').click();
    const form=dialog.locator('#acc-banking-template');
    const input=name=>form.locator('[name="'+name+'"]');
    const preview=dialog.locator('.cp-preview');
    const proof=preview.locator('.cp-paper');
    const api='accounting/cheque-template';
    const publish=async version=>{
      await action('publish','GULF').click();
      const body=await submit(dialog.locator('#acc-banking-publish'),api);
      assert.deepEqual(body,{action:'publish',ref:'GULF',version});
      await page.locator('[data-cp-row=GULF] .cp-state.published').waitFor();
    };
    await add({type:'open_cash',ref:'OPEN',amount:'10000'});
    await add({type:'bank_profile',ref:'BANK',name:'بنك التدريب',cashAccount:'111',accountType:'جاري',accountTail:'0709'});
    await add({type:'cheque_template',ref:'BRANCH',name:'حساب الفرع',width:175,height:80,dateLeft:10,dateTop:10,
      payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27});
    await goto('cheque-templates');
    await action('template','').click();
    await input('date').fill(date);
    await input('ref').fill('GULF');
    await input('name').fill('مصرف الخليج');
    await form.locator('[data-cp-standard]').click();
    assert.equal(await input('width').inputValue(),'20');
    await form.locator('[data-cp-unit]').selectOption('mm');
    assert.equal(await input('amountTop').inputValue(),'35');
    await form.locator('[data-cp-unit]').selectOption('cm');
    assert.equal(await input('amountTop').inputValue(),'3.5');
    assert.equal(await form.locator('[data-cp-error]').textContent(),'');
    const {event}=await submit(form,'event');
    assert.equal(event.width,'200');
    assert.equal(event.compact,'yes');
    assert.equal(event.cp_unit,undefined);
    await publish(0);
    await action('edit','GULF').click();
    assert(await input('ref').evaluate(el=>el.readOnly));
    assert.equal(await input('height').inputValue(),'9');
    await input('dateLeft').fill('15.25');
    await input('crossingText').fill('للمستفيد فقط');
    await form.locator('[data-cp-image]').setInputFiles({
      name:'masked.png',mimeType:'image/png',
      buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),
    });
    await form.locator('[data-cp-proof] canvas').waitFor();
    await form.locator('[data-cp-scan-fit]').selectOption('contain');
    await form.locator('[data-cp-scan-save]').click();
    await form.locator('[data-cp-scan-status]:not(:empty)').waitFor();
    const saved=await submit(form,api);
    assert.equal(saved.action,'save');
    assert.equal(saved.version,1);
    assert.equal(saved.template.dateLeft,'152.5');
    assert.doesNotMatch(JSON.stringify(saved),/masked|png|iVBOR|cp_unit/);
    await page.locator('[data-cp-row=GULF] .cp-state.changed').waitFor();
    await action('format','GULF').click();
    assert.equal(await proof.locator('[data-cheque-crossing]').innerText(),'Acc. Payee');
    await close();
    await action('sample','GULF').click();
    assert.equal(await proof.locator('[data-cheque-crossing]').innerText(),'للمستفيد فقط');
    await preview.locator('[data-cp-scan-load]').click();
    await proof.locator('canvas').waitFor();
    assert.equal(await preview.locator('[data-cp-scan-fit]').inputValue(),'contain');
    await page.emulateMedia({media:'print'});
    assert(await proof.locator('canvas').isHidden());
    assert(await preview.locator('.cp-scan').isHidden());
    await page.emulateMedia({media:'screen'});
    await preview.locator('[data-cp-scan-delete]').click();
    await preview.locator('[data-cp-scan-status]:not(:empty)').waitFor();
    assert.equal(await proof.locator('canvas').count(),0);
    await close();
    await publish(2);
    await goto('cheque-templates');
    await page.locator('[data-cp-row=GULF] .cp-state.published').waitFor();
    const filters=page.locator('#acc-cp-filters');
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const card=page.locator('[data-cp-row=GULF]');
    await card.locator('summary').click();
    await card.locator('a[href*="cpRef=GULF"]').click();
    await page.waitForURL(/cpRef=GULF/);
    assert.equal(await page.locator('[data-cp-row]').count(),1);
    await action('sample','GULF').click();
    await proof.waitFor();
    assert.equal(await proof.locator('canvas').count(),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await close();
    await filters.locator('a').click();
    await page.locator('[data-cp-row=BRANCH]').waitFor();
    await page.setViewportSize({width:1280,height:800});
    await filters.locator('[name=cpStatus]').selectOption('published');
    await filters.locator('[name=cpTerm]').fill('الخليج');
    await filters.locator('[type=submit]').click();
    await page.waitForURL(/cpStatus=published/);
    assert.equal(await page.locator('[data-cp-row]').count(),1);
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('[data-action=acc-export]').click()]);
    const csv=await readFile(await download.path(),'utf8');
    assert.match(csv,/GULF/);
    assert.doesNotMatch(csv,/BRANCH|0709/);
    for (const type of ['receive','pay'])
      await post('accounting/payment-entry?mode=demo',{action:'submit',version:0,event:{type,ref:type.toUpperCase(),
        date,cashAccount:'111',party:'متاجر النور',amount:type==='pay'?'123.14':'517.65',referenceDate:'2025-01-10',
        referenceNo:type==='pay'?'021':'022'}});
    await goto('payments');
    for (const [ref,amount] of [['PAY','123.14 SAR'],['RECEIVE','517.65 SAR']]) {
      await page.locator('[data-payment-ref="'+ref+'"] [data-action=acc-payments-open]').first().click();
      await dialog.locator('[data-action=acc-payments-cheque]').click();
      assert.equal(await proof.locator('[data-cheque-amount]').innerText(),amount);
      assert.equal(await proof.locator('[data-cheque-date]').innerText(),'2025-01-10');
      assert.equal(await proof.locator('[data-cheque-crossing]').innerText(),'للمستفيد فقط');
      assert.equal(await proof.locator('[data-cheque-payee]').innerText(),'متاجر النور');
      assert.equal(await preview.locator('[data-cp-template],canvas,.cp-scan').count(),0);
      assert(await preview.locator('[data-action=acc-print]').isEnabled());
      await page.emulateMedia({media:'print'});
      const pdf=await page.pdf({preferCSSPageSize:true});
      assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,1);
      const box=pdf.toString('latin1').match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
      assert.ok(box && Math.abs(box[1]*25.4/72-200)<1 && Math.abs(box[2]*25.4/72-90)<1);
      await page.emulateMedia({media:'screen'});
      await close();
    }
  });
