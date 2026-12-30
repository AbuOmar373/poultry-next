import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تتطابق معاينة قالب الصنف في الشراء السريع وفاتورة البيع مع الترحيل والطباعة',
  'item-tax-invoices',async({page,origin,post,submit})=>{
    const query='mode=demo&month=2025-02';
    const path=origin+'/accounts/tax-templates?section=item-tax-template&'+query;
    const date='2025-01-01';
    await post('settings?mode=demo',{start:date,name:'مزرعة الوادي'});
    const save=(kind,code,values)=>post('accounting/professional?mode=demo',{kind,code,values,version:0});
    await save('sales-tax-template','OUTPUT',{name:'بيع شامل',isDefault:true,date,rows:[
      {chargeType:'On Net Total',account:'213',rate:'15',includedInPrintRate:true},
      {chargeType:'Actual',account:'513',amount:'10',description:'أجور التوصيل'},
    ]});
    await save('item-tax-template','FEED',{name:'ضريبة العلف',rows:[
      {account:'213',rate:'5'},{account:'113',rate:'7'},{account:'513',notApplicable:true}],
      assignments:[{item:'F01',validFrom:date,maximumNetRate:'100'}]});
    await page.setViewportSize({width:1380,height:960});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    const card=page.locator('[data-itpl-row="FEED"]');
    await card.locator('a[href*="purchase-invoices"]').click();
    await page.waitForURL(u=>u.searchParams.get('itRef')==='FEED');
    await page.locator('.si-desk [data-action=event][data-value=purchase]').first().click();
    const quick=page.locator('#event-form');
    const field=name=>quick.locator('[name="'+name+'"]');
    await field('item').selectOption('F01');
    await field('location').selectOption('MAIN');
    await field('ref').fill('PO-ITEM');
    await field('party').fill('مورد العلف');
    await field('qty').fill('4');
    await field('price').fill('101');
    assert.equal(await field('itemTaxTemplate').inputValue(),'');
    await field('price').fill('100');
    assert.equal(await field('itemTaxTemplate').inputValue(),'FEED');
    assert.match(await quick.locator('#stock-unit-preview').innerText(),/428/);
    await submit(quick,'event');
    await page.locator('[data-sales-ref="PO-ITEM"]').first().waitFor();
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await card.locator('a[href*="sales-invoices"]').click();
    await page.locator('.si-desk [data-action=acc-lines-sale]').first().click();
    const invoice=page.locator('#acc-lines-sale');
    const line=name=>invoice.locator('[name="'+name+'"]');
    await line('ref').fill('SI-ITEM');
    await line('party').fill('عميل العلف');
    await line('item_1').selectOption('F01');
    await line('qty_1').fill('1');
    await line('price_1').fill('105');
    assert.equal(await line('itemTaxTemplate_1').inputValue(),'FEED');
    await invoice.locator('[data-copy-line]').click();
    await line('price_2').fill('115');
    assert.equal(await line('itemTaxTemplate_2').inputValue(),'');
    assert.match(await invoice.locator('[data-invoice-totals]').innerText(),/230/);
    await submit(invoice,'event');
    const row=page.locator('[data-sales-ref="SI-ITEM"]').first();
    await row.waitFor();
    const state=await (await page.request.get(origin+'/api/state?'+query)).json();
    assert.equal(state.invoices.find(i=>i.ref==='PO-ITEM').tax,2800);
    const bill=state.invoices.find(i=>i.ref==='SI-ITEM');
    assert.deepEqual(bill.lines.map(l=>l.charges),[[500,0],[1500,1000]]);
    assert.equal(bill.total,23000);
    await row.locator('[data-action=acc-invoice]').first().click();
    assert.match(await page.locator('#dialog .acc-invoice').innerText(),/ضريبة العلف/);
    await page.keyboard.press('Escape');
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await card.locator('[data-action=acc-itpl-documents]').click();
    const docs=await page.locator('#dialog').innerText();
    assert.match(docs,/PO-ITEM/);
    assert.match(docs,/SI-ITEM/);
  });

itemBrowserTest('قالب ضريبة الصنف يميّز عدم الانطباق عن النسبة الصفرية ويربط الحسابات بالأصناف والمجموعات',
  'item-tax-browser',async({page,origin,post,submit})=>{
    const path=origin+'/accounts/tax-templates?section=item-tax-template&mode=demo&month=2025-02';
    const setup='accounting/professional';
    await post('settings?mode=demo',{start:'2025-01-01',name:'مزرعة النخيل'});
    await page.setViewportSize({width:1380,height:960});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.itpl-desk'),form=page.locator('#acc-itpl-save');
    const card=desk.locator('[data-itpl-row="GRAIN"]'),copy=desk.locator('[data-itpl-row="COPY"]');
    const field=name=>form.locator('[name="'+name+'"]');
    const action=(target,key)=>target.locator('[data-action=acc-itpl-'+key+']');
    const add=type=>form.locator('[data-itpl-add='+type+']').click();
    const invalid=async name=>field(name).evaluate(el=>el.validity.customError);
    await desk.waitFor();
    assert.match(await page.locator('.accounting h1').innerText(),/قالب ضريبة الصنف/);
    await action(desk,'new').click();
    assert(await field('code').inputValue());
    await field('code').fill('GRAIN');
    await field('name').fill('الأعلاف، حبوب ومركزات');
    assert.equal(await field('account0').inputValue(),'213');
    assert.equal(await field('account0').locator('option[value="111"]').count(),0);
    await field('rate0').fill('5.25');
    await add('row');
    await field('account1').selectOption('213');
    assert(await invalid('account1'));
    await field('account1').selectOption('113');
    assert(!await invalid('account1'));
    await field('rate1').fill('15');
    await field('notApplicable1').check();
    assert.equal(await field('rate1').inputValue(),'0');
    assert(await field('rate1').evaluate(el=>el.readOnly));
    await field('notApplicable1').uncheck();
    assert(!await field('rate1').evaluate(el=>el.readOnly));
    await field('notApplicable1').check();
    await form.locator('[data-itpl-net]').fill('200');
    const preview=form.locator('[data-itpl-result]');
    assert.match(await preview.innerText(),/10\.50/);
    assert.match(await preview.innerText(),/غير منطبق/);
    await add('assignment');
    await field('item0').selectOption('F01');
    await field('taxCategory0').fill('محلي');
    await field('validFrom0').fill('2025-02-01');
    await field('minimumNetRate0').fill('10');
    await field('maximumNetRate0').fill('5');
    assert(await invalid('maximumNetRate0'));
    await field('maximumNetRate0').fill('199.125');
    assert(!await invalid('maximumNetRate0'));
    await add('assignment');
    await field('item1').selectOption('F01');
    await field('taxCategory1').fill('محلي');
    assert(await invalid('item1'));
    await field('scope1').selectOption('itemGroup');
    await field('itemGroup1').selectOption('all');
    assert(!await field('item1').isVisible());
    await field('taxCategory1').fill('دولي');
    const created=await submit(form,setup);
    assert.equal(created.kind,'item-tax-template');
    assert.deepEqual(created.values.rows,[
      {account:'213',rate:'5.25',notApplicable:false},{account:'113',rate:'0',notApplicable:true},
    ]);
    assert.deepEqual(created.values.assignments.map(a=>[a.item,a.itemGroup]),[['F01',''],['','all']]);
    await card.waitFor();
    await page.reload({waitUntil:'domcontentloaded'});
    await card.waitFor();
    assert.match(await card.innerText(),/غير منطبق/);
    assert.match(await card.innerText(),/199\.125/);
    for (const view of ['sales-invoices','purchase-invoices']) {
      const link=await card.locator('a[href*="'+view+'"]').getAttribute('href');
      assert.equal(new URL(link,origin).searchParams.get('itRef'),'GRAIN');
    }
    // Desktop item tax templates.
    await action(card,'edit').click();
    assert(await field('code').evaluate(el=>el.readOnly));
    await field('rate0').fill('0');
    const edited=await submit(form,setup);
    assert.equal(edited.version,1);
    assert.deepEqual(edited.values.rows.map(r=>r.notApplicable),[false,true]);
    await card.locator('bdi').filter({hasText:'0%'}).first().waitFor();
    await action(card,'copy').click();
    assert.equal(await field('name').inputValue(),'');
    await field('name').fill('نسخة للاختبار');
    await field('code').fill('COPY');
    await field('disabled').check();
    await form.locator('[data-itpl-remove=assignment]').first().click();
    await form.locator('[data-itpl-remove=assignment]').first().click();
    await submit(form,setup);
    await copy.waitFor();
    assert.match(await copy.innerText(),/معطّل/);
    const filters=desk.locator('#acc-itpl-filters');
    await filters.locator('[name=stStatus]').selectOption('active');
    await filters.locator('[name=stTerm]').fill('F01');
    await filters.locator('[name=stCategory]').selectOption('محلي');
    await filters.locator('[type=submit]').click();
    await copy.waitFor({state:'detached'});
    assert.equal(new URL(page.url()).searchParams.get('stCategory'),'محلي');
    const [csvFile]=await Promise.all([page.waitForEvent('download'),page.locator('[data-action=acc-export]').click()]);
    const csv=await readFile(await csvFile.path(),'utf8');
    assert.match(csv,/199\.125/);
    assert.match(csv,/F01/);
    assert.doesNotMatch(csv,/COPY|undefined|NaN/);
    await card.locator('.itpl-more summary').click();
    const [jsonFile]=await Promise.all([page.waitForEvent('download'),action(card,'download').click()]);
    const json=await readFile(await jsonFile.path(),'utf8');
    assert.equal(JSON.parse(json).kind,'item-tax-template');
    for (const [type,source] of [['json',json],['csv',csv]]) {
      await action(desk,'import').click();
      await page.locator('#itpl-file').setInputFiles({name:'template.'+type,
        mimeType:type==='json'?'application/json':'text/csv',buffer:Buffer.from(source)});
      await form.waitFor();
      assert.notEqual(await field('code').inputValue(),'GRAIN');
      assert.equal(await field('item0').inputValue(),'F01');
      assert.equal(await field('itemGroup1').inputValue(),'all');
      assert(await field('notApplicable1').isChecked());
      await page.keyboard.press('Escape');
    }
    await page.setViewportSize({width:390,height:844});
    await page.goto(path,{waitUntil:'domcontentloaded'});
    await copy.waitFor();
    await copy.locator('.itpl-more summary').click();
    await action(copy,'delete').click();
    const deletion=await submit(page.locator('#acc-itpl-delete'),setup);
    assert.deepEqual(deletion.values,{deleted:true});
    await copy.waitFor({state:'detached'});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    // Mobile item tax templates.
    await action(card,'edit').click();
    assert.equal(await field('rate0').inputValue(),'0');
    assert(await form.evaluate(f=>[f.closest('dialog'),f.closest('.dialog-body'),
      ...f.querySelectorAll('[data-itpl-row],[data-itpl-assignment]')].every(el=>el.scrollWidth<=el.clientWidth+1)));
    await page.keyboard.press('Escape');
    const itemUrl=new URL(await card.locator('a[href*="/items?"]').getAttribute('href'),origin);
    assert.equal(itemUrl.hash,'#tax');
    assert.equal(itemUrl.searchParams.get('mode'),'demo');
    await page.goto(itemUrl.href,{waitUntil:'domcontentloaded'});
    const back=page.locator('#item-form a[href*="stRef=GRAIN"]');
    await back.waitFor();
    const backUrl=new URL(await back.getAttribute('href'),origin);
    assert.equal(backUrl.searchParams.get('section'),'item-tax-template');
    assert.equal(backUrl.searchParams.get('mode'),'demo');
  });
