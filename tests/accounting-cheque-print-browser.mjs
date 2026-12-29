import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('محاذاة قالب شيك على A4 وطباعة صافي السند واختيار لغة التفقيط والنسخة دون تعديل الأصل',
  'cheque-print',async({page,origin,post,submit})=>{
    const date='2025-01-01';
    await post('settings?mode=demo',{name:'مزرعة الطباعة',start:date});
    const add = event=>post('event?mode=demo',{event:{date,...event}});
    await add({type:'open_cash',ref:'OPEN',amount:'200'});
    await add({type:'open_due',ref:'BILL',direction:'ap',amount:'100',party:'Merchant'});
    await add({type:'pay',ref:'PAY',invoice:'BILL',amount:'100',withholdingRate:'5',cashAccount:'111'});
    await add({type:'bank_profile',ref:'BANK',cashAccount:'111',accountType:'Current',name:'Bank',accountTail:'0012'});
    const goto = view=>page.goto(origin+'/accounts/'+view+'?mode=demo&month=2025-01&desk=professional',
      {waitUntil:'domcontentloaded'});
    await goto('cheque-templates');
    const form = page.locator('#acc-banking-template');
    const field = name=>form.locator('[name="'+name+'"]');
    const action = (name,ref)=>page.locator('[data-action="acc-banking-'+name+'"][data-value="'+ref+'"]');
    await action('template','').click();
    await field('ref').fill('A4FORM');
    await field('name').fill('Business');
    await field('date').fill(date);
    await field('paper').selectOption('A4');
    await field('offsetTop').fill('30.1');
    await form.locator('[data-cp-enable=account]').check();
    await field('wordsTop').fill('29');
    assert(await form.locator('[type=submit]').isDisabled());
    await field('wordsTop').fill('48');
    await form.locator('[data-cp-image]').setInputFiles({
      name:'alignment.png',mimeType:'image/png',
      buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),
    });
    await form.locator('[data-cp-proof] canvas').waitFor();
    const {event} = await submit(form,'event');
    assert.equal(event.offsetTop,'30.1');
    assert.doesNotMatch(JSON.stringify(event),/png|alignment|iVBOR/);
    await action('template','A4FORM').click();
    await field('name').fill('Paper');
    await field('ref').fill('PAPER');
    await field('paper').selectOption('regular');
    const copy = await submit(form,'event');
    assert.equal(copy.event.offsetTop,undefined);
    await action('sample','PAPER').click();
    const preview = page.locator('.cp-preview');
    await preview.locator('.cp-paper strong').waitFor();
    await page.locator('#dialog [data-action=close-dialog]').click();
    await add({type:'cheque_issue',date:'2025-01-31',ref:'TEST',chequeNo:'024',
      chequeDate:'2025-01-31',templateRef:'A4FORM',paymentRef:'PAY',payee:'Merchant'});
    await goto('cheque-register');
    await action('print','TEST').click();
    assert.match(await preview.locator('[data-cheque-amount]').innerText(),/95\.00 SAR/);
    await preview.locator('[data-cp-lang]').selectOption('en');
    assert.match(await preview.locator('[data-cheque-words]').innerText(),/ninety/i);
    const temp = preview.locator('[data-cp-account] input');
    await temp.fill('990077');
    assert(await preview.locator('[data-action=acc-print]').isDisabled());
    await temp.fill('990012');
    assert(await preview.locator('[data-action=acc-print]').isEnabled());
    assert.equal(await preview.locator('[data-cheque-account]').innerText(),'990012');
    await page.emulateMedia({media:'print'});
    assert(await temp.isHidden());
    assert(await preview.locator('[data-cheque-words]').isVisible());
    const pdf = await page.pdf({preferCSSPageSize:true});
    assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length,1);
    await page.emulateMedia({media:'screen'});
    await preview.locator('[data-cp-template]').selectOption('PAPER');
    assert.equal(await preview.locator('.cp-offset').evaluate(el=>el.style.paddingTop),'0mm');
    await page.locator('#dialog [data-action=close-dialog]').click();
    await action('print','TEST').click();
    assert.equal(await temp.inputValue(),'');
    assert.equal(await preview.locator('[data-cp-template]').inputValue(),'A4FORM');
    await page.setViewportSize({width:375,height:812});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  });
