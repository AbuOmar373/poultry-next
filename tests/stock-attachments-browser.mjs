import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

const pdf={name:'شهادة.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\n%%EOF')};
const png={name:'sample.png',mimeType:'image/png',buffer:Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')};

itemBrowserTest('رفع مرفق خاص وصورة ضمن جدول بند واستعادة المسودة ومعاينة وتنزيل الملف الموروث في الفاتورة',
  'attach-browser',async({page,origin,post})=>{
    const date='2025-03-01',endpoint='/api/inventory/attachments';
    await post('settings',{name:'مزرعة البستان',start:date});
    const fields=[{fieldname:'custom_file',fieldtype:'Attach',label:'المستند',reqd:1}];
    const items=[{fieldname:'custom_specs',fieldtype:'Table',label:'العينات',fields:[
      {fieldname:'custom_pic',label:'الصورة',fieldtype:'Attach Image'}]}];
    for (const code of ['stock-purchase-order','purchase'])
      await post('inventory/document',{kind:'stock-custom-fields',code,version:0,values:{fields,items}});
    await page.setViewportSize({width:390,height:844});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    const view=extra=>page.goto(origin+'/stock/purchase-order?month=2025-03'+(extra || ''),{waitUntil:'domcontentloaded'});
    const action=(name,value='')=>desk.locator('[data-action="stock-trade-'+name+'"][data-value="'+value+'"]').first().click();
    const state=async()=>(await page.request.get(origin+'/api/state?month=2025-03')).json();
    const doc='cf_custom_file',pic='ci_0_custom_specs_0_custom_pic';
    const upload=async(name,file)=>{
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname===endpoint),
        field(name).setInputFiles(file),
      ]);
      assert(response.ok(),await response.text());
      await field(name).locator('..').locator('.stock-file-link').waitFor();
      return response.json();
    };
    const save=async(draft=false)=>{
      const prior=await desk.elementHandle();
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname==='/api/inventory/document'),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(node=>!node.isConnected,prior);
      await prior.dispose();
      return response.json();
    };
    await view();
    await action('edit');
    await field('code').fill('PO-FILE');
    await field('party').fill('المورد');
    await field('date').fill(date);
    await field('dueDate').fill('2025-03-09');
    await field('item_0').selectOption('F01');
    await field('location_0').selectOption('MAIN');
    await field('qty_0').fill('2');
    await field('price_0').fill('40');
    const old=await upload(doc,pdf);
    assert(!(await state()).stockAttachments?.length);
    const [removed]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && new URL(r.url()).pathname===endpoint),
      field(doc).locator('..').locator('[data-file-remove]').click(),
    ]);
    assert(removed.ok(),await removed.text());
    assert(!(await page.request.get(origin+endpoint+'?id='+old.id)).ok());
    const file=await upload(doc,pdf);
    await form.locator('[data-custom-item] [data-child-add]').click();
    await field(pic).setInputFiles(pdf);
    await field(pic).locator('..').locator('[data-file-status].bad').waitFor();
    const photo=await upload(pic,png);
    assert.equal(photo.type,'image/png');
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    const order=await save(true);
    assert.equal(order.customFields.custom_file,file.id);
    assert.equal(order.customFields.items[0].custom_specs[0].custom_pic,photo.id);
    await action('edit','PO-FILE');
    assert.equal(await form.locator('.stock-file-link').count(),2);
    const thumbnail=field(pic).locator('..').locator('img');
    await thumbnail.scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>document.querySelector('#dialog .stock-file-link img')?.naturalWidth===1);
    await save();
    await view('&ref=PO-FILE');
    const link=desk.locator('a.stock-file-link').filter({hasText:pdf.name}).first();
    const [download]=await Promise.all([page.waitForEvent('download'),link.click()]);
    assert.equal(download.suggestedFilename(),pdf.name);
    assert.deepEqual(Buffer.concat(await (await download.createReadStream()).toArray()),pdf.buffer);
    await action('bill','PO-FILE');
    assert.equal(await form.locator('.stock-file-link').count(),2);
    await field('ref').fill('PI-FILE');
    await field('date').fill(date);
    await save();
    const after=await state();
    const invoice=after.invoices.find(i=>i.ref==='PI-FILE');
    assert.equal(invoice.customFields.custom_file,file.id);
    assert.equal(invoice.customFields.items[0].custom_specs[0].custom_pic,photo.id);
    assert.equal(after.stockAttachments.length,2);
    assert(!JSON.stringify(after).includes(png.buffer.toString('base64')));
    const response=await page.request.get(origin+endpoint+'?id='+photo.id+'&preview=1');
    assert.equal(response.headers()['content-type'],'image/png');
    assert.match(response.headers()['cache-control'],/no-store/);
    assert.deepEqual(await response.body(),png.buffer);
  });
