import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import ExcelJS from 'exceljs';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('استيراد كشف البنك يقرأ CSV وExcel وPDF محليًا ويعرض تعارض المراجع قبل الحفظ',
  'bank-importer',async ({page,origin,post,submit})=>{
    await page.setContent('<table style="width:100%;font:12pt Arial;text-align:left"><tr>'+
      '<td>Date</td><td>Reference</td><td>Amount</td></tr>'+
      '<tr><td>2025-01-16</td><td>PDF-8</td><td>-1.25</td></tr></table>');
    const pdf=await page.pdf({format:'A4'});
    await post('settings?mode=demo',{start:'2025-01-01',name:'مزرعة بيّاض'});
    await post('accounting/bank-account?mode=demo',{action:'save',account:{
      ref:'PRIMARY',date:'2025-01-01',accountName:'Alpha',bank:'Bank',isCompanyAccount:true,
      cashAccount:'111',statementPassword:'Secret!',version:0,
    }});
    const url=origin+'/accounts/bank-feed?desk=professional&mode=demo&month=2025-02';
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const form=page.locator('#acc-feed-statement');
    const open=async()=>{
      await page.locator('[data-action=acc-feed-statement]').first().click();
      await form.waitFor();
      const details=form.locator('details.acc-options');
      if (!await details.evaluate(el=>el.open)) await details.locator('summary').first().click();
    };
    const preview=form.locator('[data-statement-preview]');
    const apply=preview.locator('[data-import-apply]');
    const pick=preview.locator('[data-import-pick]');
    async function upload(name,mimeType,buffer) {
      const field=form.locator('#local-bank-file');
      await field.setInputFiles({name,mimeType,buffer});
      await page.waitForFunction(()=>!document.querySelector('#local-bank-file')?.disabled);
      const error=await form.locator('.form-error').innerText();
      assert.equal(error,'',name+' '+error);
      assert(await preview.isVisible(),name);
    }
    const log=[],lookups=[];
    page.on('request',request=>{
      if (request.method()==='POST' && request.url().includes('/api/accounting/bank-statement')) log.push(request.url());
      if (request.url().includes('/api/accounting/bank-account-password?')) lookups.push(new URL(request.url()));
    });
    await open();
    const storedPassword=form.locator('[data-import-saved-password]');
    const password=form.locator('[data-import-password]');
    assert(await storedPassword.isVisible());
    assert(!await storedPassword.isChecked());
    const csv=Buffer.from('بيانات الكشف\nالتاريخ;مرجع الحركة;البيان;مدين;دائن;العملة\n'+
      '١٤/١/٢٠٢٥;CSV-1;سداد فاتورة;٠٫٥٠;;SAR\n١٥/١/٢٠٢٥;CSV-2;تحصيل;;١٠;SAR\n'+
      '١٥/١/٢٠٢٥;CSV-2;تحصيل;;١٠;SAR');
    await upload('feed.csv','text/csv',csv);
    assert.equal(await pick.count(),3);
    assert(await pick.last().isDisabled());
    assert(await form.locator('[type=submit]').isDisabled());
    assert.equal(await preview.locator('[data-import-header]').inputValue(),'1');
    await preview.locator('[data-import-save]').check();
    await apply.click();
    assert.equal(await form.locator('[name=direction0]').inputValue(),'payment');
    assert.equal(await form.locator('[name=memo0]').inputValue(),'سداد فاتورة');
    await form.locator('details.acc-options > summary').click();
    const book=new ExcelJS.Workbook();
    book.addWorksheet('Statement').addRows([['Date','Reference','Amount'],[new Date('2025-02-06'),'XLSX-7',3.45]]);
    await upload('feed.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',Buffer.from(await book.xlsx.writeBuffer()));
    assert.equal(await pick.count(),1);
    await apply.click();
    await form.locator('details.acc-options > summary').click();
    await storedPassword.check();
    assert(await password.isDisabled());
    await upload('feed.pdf','application/pdf',pdf);
    assert.equal(lookups.length,0);
    assert(!await storedPassword.isChecked());
    assert.equal(await pick.count(),1,await preview.innerText());
    assert(await pick.first().isChecked(),await preview.innerText());
    const region=preview.locator('[data-bank-region]');
    await region.locator('summary').click();
    const box=await region.locator('canvas').boundingBox();
    assert(box && box.width>100 && box.height>100);
    await page.mouse.move(box.x+1,box.y+1);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width-1,box.y+box.height/3,{steps:5});
    await page.mouse.up();
    await region.locator('[data-region-apply]').click();
    await region.locator('canvas').waitFor({state:'hidden'});
    assert(await pick.first().isChecked());
    assert.deepEqual(log,[]);
    await apply.click();
    await form.locator('details.acc-options > summary').click();
    // Synthetic single-page test statement generated with Quartz, containing
    // a single date/reference/amount row. It requires a password to open.
    const locked=readFileSync(new URL('./fixtures/bank-sample-locked.pdf',import.meta.url));
    await form.locator('#local-bank-file').setInputFiles({name:'locked.pdf',mimeType:'application/pdf',buffer:locked});
    await page.waitForFunction(()=>!document.querySelector('#local-bank-file')?.disabled);
    assert.match(await form.locator('.form-error').innerText(),/PDF/);
    assert.equal(lookups.length,0);
    await storedPassword.check();
    await upload('locked.pdf','application/pdf',locked);
    assert.equal(lookups.length,1);
    assert.equal(lookups[0].searchParams.get('ref'),'PRIMARY');
    assert.equal(lookups[0].searchParams.get('version'),'1');
    assert(!lookups[0].href.includes('Secret'));
    assert.equal(await password.inputValue(),'');
    assert(!(await form.innerHTML()).includes('Secret!'));
    await apply.click();
    const body=await submit(form,'accounting/bank-statement');
    assert(!JSON.stringify(body).includes('Secret!'));
    assert.equal(body.rows[0].memo,'سداد فاتورة');
    assert.deepEqual(body.rows.map(r=>[r.reference,r.amount]),[['CSV-1',-50],['CSV-2',1000],['XLSX-7',345],['PDF-8',-125],['LOCKED-1',1325]]);
    assert.equal(log.length,1);
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await open();
    await page.setViewportSize({width:375,height:812});
    await upload('feed.csv','text/csv',csv);
    assert(await preview.locator('[data-import-save]').isChecked());
    assert(await preview.evaluate(element=>element.offsetWidth<=innerWidth));
    const stored=await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('bayyad.statement.')).map(k=>localStorage.getItem(k)));
    assert.equal(stored.length,1);
    assert.doesNotMatch(stored[0],/CSV-1|سداد فاتورة|CSV-2|تحصيل|Secret!/);
  });
