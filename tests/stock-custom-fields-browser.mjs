import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('تخصيص أمر الشراء والحقول الشرطية ونسخها إلى الفاتورة على شاشة الهاتف',
  'custom-ui',async({page,origin,post})=>{
    const day='2025-03-02',period='?month=2025-03';
    await post('settings',{name:'مزرعة النخيل',start:'2025-03-01'});
    const options=[
      {fieldname:'custom_grade',label:'تصنيف التوريد',fieldtype:'Select',options:'A\nB',reqd:1},
      {fieldname:'custom_note',label:'وصف الدفعة',fieldtype:'Data',depends_on:'eval:doc.custom_grade == "A"',
        mandatory_depends_on:'custom_grade',print_hide:1},
    ];
    const stamp={fieldname:'custom_stamp',fieldtype:'Data',label:'ختم'};
    await post('inventory/document',{kind:'stock-custom-fields',code:'purchase',version:0,values:{fields:[...options,stamp]}});
    await page.setViewportSize({width:390,height:844});
    const visit=(view,params='')=>page.goto(origin+'/stock/'+view+period+params,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    const open=action=>desk.locator('[data-action="stock-'+action+'"]').first().click();
    async function save(draft=false) {
      const before=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(c=>c.name)),[]);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    }

    await visit('custom-fields','&type=stock-purchase-order');
    await open('custom-edit');
    await form.locator('.stock-custom-json summary').click();
    const json=form.locator('[data-custom-json]');
    await json.fill(JSON.stringify(options));
    await form.locator('[data-custom-import]').click();
    assert.equal(await form.locator('[data-custom-row]').count(),2);
    await form.locator('[data-custom-add]').click();
    await field('def_2_label').fill('ختم');
    await field('def_2_fieldname').fill('custom_stamp');
    await field('def_2_permlevel').fill('3');
    await field('def_2_accountant_access').selectOption('read');
    await field('def_2_fieldtype').selectOption('Attach Image');
    assert(await field('def_2_default').isHidden());
    await field('def_2_fieldtype').selectOption('Data');
    await field('def_2_default').fill('جاهز');
    await field('def_2_read_only').check();
    await form.locator('[data-custom-export]').click();
    const exported=JSON.parse(await json.inputValue());
    assert.equal(exported[0].dt,'Purchase Order');
    assert.equal(exported[2].accountant_access,'read');
    assert.equal(exported[2].permlevel,3);
    await form.locator('[data-custom-properties]').click();
    const setter=JSON.parse(await json.inputValue()).find(p=>p.property==='label');
    assert.equal(setter.doctype,'Property Setter');
    await json.fill(JSON.stringify([{...setter,value:'تصنيف المورد'}]));
    await form.locator('[data-custom-import]').click();
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    const schema=await save();
    assert.equal(schema.fields[0].label,'تصنيف المورد');
    assert.equal(schema.fields[2].fieldname,'custom_stamp');
    assert.equal(schema.fields[2].permlevel,3);
    assert.equal(schema.fields[2].accountant_access,'read');

    await visit('purchase-order');
    await open('trade-edit');
    await field('code').fill('PO-C');
    await field('party').fill('مورد');
    await field('date').fill(day);
    await field('dueDate').fill('2025-03-20');
    await field('item_0').selectOption('F01');
    await field('location_0').selectOption('MAIN');
    await field('qty_0').fill('4');
    await field('price_0').fill('10');
    const grade=field('cf_custom_grade'),note=field('cf_custom_note');
    assert(await field('cf_custom_stamp').isDisabled());
    await grade.selectOption('B');
    assert(await note.isHidden());
    await grade.selectOption('A');
    assert(await note.isVisible());
    assert.equal(await note.getAttribute('aria-required'),'true');
    assert.equal((await save(true)).status,'draft');
    await desk.locator('[data-action="stock-trade-edit"][data-value="PO-C"]').first().click();
    assert.equal(await grade.inputValue(),'A');
    await note.fill('دفعة خاصة');
    assert.equal((await save()).customFields.custom_note,'دفعة خاصة');
    await post('inventory/document',{kind:'stock-custom-fields',code:'stock-purchase-order',version:1,
      values:{fields:schema.fields.map(f=>f.fieldname===stamp.fieldname?{...f,accountant_access:'none'}:f)}});
    await visit('purchase-order','&ref=PO-C');
    await desk.locator('.stock-custom-private').filter({hasText:'دفعة خاصة'}).waitFor();
    await open('trade-bill');
    assert.equal(await note.inputValue(),'دفعة خاصة');
    assert.equal(await field('cf_custom_stamp').inputValue(),'');
    await field('ref').fill('PI-C');
    await field('date').fill(day);
    await save();
    const state=await (await page.request.get(origin+'/api/state'+period)).json();
    assert.equal(state.invoices.find(i=>i.ref==='PI-C').customFields.custom_grade,'A');
    assert.equal(state.invoices.find(i=>i.ref==='PI-C').customFields.custom_stamp,'');

    await page.setViewportSize({width:1380,height:960});
    await page.goto(origin+'/accounts/purchase-invoices'+period+'&desk=professional',{waitUntil:'domcontentloaded'});
    await page.locator('.si-desk [data-action=event][data-value=purchase]').first().click();
    await grade.selectOption('A');
    assert(await note.isVisible());
    await page.keyboard.press('Escape');
    await page.locator('.si-desk [data-action=acc-lines-purchase]').first().click();
    await field('ref').fill('PI-C-DRAFT');
    await field('date').fill(day);
    await grade.selectOption('A');
    await note.fill('وصف إضافي');
    const [saved]=await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/accounting/purchase-draft')),
      form.locator('[data-save-draft]').click(),
    ]);
    assert(saved.ok(),await saved.text());
    assert.equal(saved.request().postDataJSON().event.customFields.custom_note,'وصف إضافي');
    await page.locator('.si-desk [data-action=acc-lines-purchase-draft]').first().click();
    assert.equal(await note.inputValue(),'وصف إضافي');
  });

itemBrowserTest('تخصيص الحقول القياسية وبنود الأمر وإنشاء جدول فرعي ونسخ قيمه عند الفوترة',
  'standard-ui',async({page,origin,post})=>{
    const day='2025-03-02',period='?month=2025-03';
    await post('settings',{name:'مزرعة النخيل',start:'2025-03-01'});
    const samples={fieldname:'custom_samples',fieldtype:'Table',label:'العينات',options:'Sample',
      fields:[{fieldname:'custom_result',label:'النتيجة',fieldtype:'Data',reqd:1}]};
    const quality={fieldname:'custom_grade',label:'الجودة',fieldtype:'Data',reqd:1};
    await post('inventory/document',{kind:'stock-custom-fields',code:'purchase',version:0,values:{fields:[samples],items:[quality]}});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    const open=action=>desk.locator('[data-action="stock-'+action+'"]').first().click();
    const visit=(view,params='')=>page.goto(origin+'/stock/'+view+period+params,{waitUntil:'domcontentloaded'});
    async function save() {
      const before=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(c=>c.name)),[]);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator('button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    }
    await page.setViewportSize({width:390,height:844});
    await visit('custom-fields','&type=stock-purchase-order');
    await open('custom-edit');
    await form.locator('[data-add-standard]').click();
    await field('standard_0_name').selectOption('header:remarks');
    await field('standard_0_label').fill('مرجع الفحص');
    await field('standard_0_reqd').check();
    await form.locator('[data-add-standard]').click();
    await field('standard_1_name').selectOption('item:qty');
    await field('standard_1_label').fill('عدد الأكياس');
    assert(await field('standard_1_hidden').isHidden());
    await form.locator('[data-add-item-field]').click();
    await field('def_item_0_fieldname').fill(quality.fieldname);
    await field('def_item_0_label').fill(quality.label);
    await field('def_item_0_reqd').check();
    await form.locator('[data-custom-add]').click();
    await field('def_0_fieldname').fill(samples.fieldname);
    await field('def_0_label').fill(samples.label);
    await field('def_0_fieldtype').selectOption('Table');
    await field('def_0_options').fill(samples.options);
    await form.locator('[data-add-column]:visible').click();
    await field('def_0_col_0_label').fill('النتيجة');
    await field('def_0_col_0_fieldname').fill('custom_result');
    await field('def_0_col_0_reqd').check();
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    const schema=await save();
    assert.equal(schema.fields[0].fields[0].fieldname,'custom_result');
    assert.equal(schema.itemStandard[0].label,'عدد الأكياس');
    await visit('purchase-order');
    await open('trade-edit');
    await field('code').fill('PO-S');
    await field('party').fill('مورد');
    await field('date').fill(day);
    await field('dueDate').fill('2025-03-20');
    await field('item_0').selectOption('F01');
    await field('location_0').selectOption('MAIN');
    await field('qty_0').fill('4');
    await field('price_0').fill('10');
    assert.match(await form.locator('label[for=f-qty_0]').innerText(),/عدد الأكياس/);
    assert.match(await form.locator('label[for=f-note]').innerText(),/مرجع الفحص/);
    await field('note').fill('LAB-1');
    await field('ci_0_custom_grade').fill('A');
    await form.locator('[data-child-add]').click();
    await field('cf_custom_samples_0_custom_result').fill('95');
    await form.locator('[data-child-add]').click();
    await field('cf_custom_samples_1_custom_result').fill('92');
    await form.locator('[data-child-up]').last().click();
    const saved=await save();
    assert.deepEqual(saved.customFields.custom_samples.map(r=>r.custom_result),['92','95']);
    await visit('purchase-order','&ref=PO-S');
    await open('trade-bill');
    assert.equal(await field('ci_0_custom_grade').inputValue(),'A');
    assert.equal(await field('cf_custom_samples_0_custom_result').inputValue(),'92');
    await field('ref').fill('PI-S');
    await field('date').fill(day);
    await save();
    const state=await (await page.request.get(origin+'/api/state'+period)).json();
    const invoice=state.invoices.find(i=>i.ref==='PI-S');
    assert.equal(invoice.customFields.items[0].custom_grade,'A');
    assert.equal(invoice.customFields.custom_samples.length,2);
  });

itemBrowserTest('الجداول المتداخلة في الرأس والبنود من تخصيص النموذج حتى الفاتورة وطباعة الحقول العامة',
  'nested-fields-ui',async({page,origin,post})=>{
    const day='2025-03-02',period='?month=2025-03';
    await post('settings',{name:'مزرعة النخيل',start:'2025-03-01'});
    const table=(fieldname,label,fields)=>({fieldname,fieldtype:'Table',label,fields,reqd:1});
    const readings=table('custom_checks','الفحوص',[
      {fieldname:'custom_score',fieldtype:'Int',label:'الدرجة',depends_on:'eval:parent.custom_grade == "A"',reqd:1},
      {fieldname:'custom_stamp',fieldtype:'Data',label:'الختم',print_hide:1,no_copy:1},
    ]);
    const lots=table('custom_lots','الدفعات',[
      {fieldname:'custom_grade',fieldtype:'Select',label:'التصنيف',options:'A\nB',reqd:1},readings,
    ]);
    const values={fields:[lots],items:[table('custom_box','الصناديق',[
      table('custom_samples','العينات',[{fieldname:'custom_value',fieldtype:'Data',label:'القياس',reqd:1}]),
    ])]};
    await post('inventory/document',{kind:'stock-custom-fields',code:'purchase',version:0,values});
    const desk=page.locator('.stock-workspace'),form=page.locator('#dialog[open] form');
    const field=name=>form.locator('[name="'+name+'"]');
    const open=action=>desk.locator('[data-action="stock-'+action+'"]').first().click();
    const visit=(view,params='')=>page.goto(origin+'/stock/'+view+period+params,{waitUntil:'domcontentloaded'});
    const add=key=>form.locator('[data-table-field="custom_'+key+'"] > [data-child-add]').first().click();
    async function save(draft=false) {
      const before=await desk.elementHandle();
      assert.deepEqual(await form.evaluate(f=>[...f.querySelectorAll(':invalid')].map(c=>c.name)),[]);
      const [response]=await Promise.all([
        page.waitForResponse(r=>r.request().method()==='POST' && r.url().endsWith('/api/inventory/document')),
        form.locator(draft?'[data-draft]':'button.primary[type=submit]').click(),
      ]);
      assert(response.ok(),await response.text());
      await page.waitForFunction(el=>!el.isConnected,before);
      await before.dispose();
      return response.json();
    }
    await page.setViewportSize({width:390,height:844});
    await visit('custom-fields','&type=stock-purchase-order');
    await open('custom-edit');
    await form.locator('.stock-custom-json summary').click();
    const json=form.locator('[data-custom-json]');
    await json.fill(JSON.stringify(values));
    await form.locator('[data-custom-import]').click();
    await form.locator('[data-custom-rows] > details > summary').click();
    await form.locator('[data-custom-rows] details[data-depth="1"] > summary').last().click();
    await form.locator('[data-custom-rows] details[data-depth="2"] > summary').first().click();
    await field('def_0_col_1_col_0_label').fill('نتيجة الفحص');
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    await form.locator('[data-custom-properties]').click();
    const properties=JSON.parse(await json.inputValue());
    assert(properties.some(s=>s.field_path==='fields.custom_lots.custom_checks' && s.value==='نتيجة الفحص'));
    await form.locator('[data-custom-export]').click();
    assert.equal(JSON.parse(await json.inputValue())[1].dt,'Purchase Order Item');
    const schema=await save();
    assert.equal(schema.items[0].fields[0].fields[0].fieldname,'custom_value');

    await visit('purchase-order');
    await open('trade-edit');
    await field('code').fill('PO-N');
    await field('party').fill('مورد');
    await field('date').fill(day);
    await field('dueDate').fill('2025-03-20');
    await field('item_0').selectOption('F01');
    await field('location_0').selectOption('MAIN');
    await field('qty_0').fill('4');
    await field('price_0').fill('10');
    await add('lots');
    await add('checks');
    const grade=field('cf_custom_lots_0_custom_grade');
    const score=field('cf_custom_lots_0_custom_checks_0_custom_score');
    const stamp=field('cf_custom_lots_0_custom_checks_0_custom_stamp');
    const measurement=field('ci_0_custom_box_0_custom_samples_0_custom_value');
    await grade.selectOption('B');
    assert(await score.isHidden());
    await grade.selectOption('A');
    await score.fill('23');
    await stamp.fill('سري-١');
    await add('checks');
    await field('cf_custom_lots_0_custom_checks_1_custom_score').fill('57');
    await form.locator('[data-table-field=custom_checks] [data-child-up]').last().click();
    await add('box');
    await add('samples');
    await measurement.fill('وزن العينة 9');
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    const draft=await save(true);
    assert.deepEqual(draft.customFields.custom_lots[0].custom_checks.map(r=>r.custom_score),[57,23]);
    await desk.locator('[data-action="stock-trade-edit"][data-value="PO-N"]').first().click();
    assert.equal(await score.inputValue(),'57');
    assert.equal(await measurement.inputValue(),'وزن العينة 9');
    await save();
    await visit('purchase-order','&ref=PO-N');
    const secret=desk.locator('.stock-custom-private').filter({hasText:'سري-١'}).last();
    await secret.waitFor();
    await page.emulateMedia({media:'print'});
    assert(await secret.isHidden());
    await page.emulateMedia({media:'screen'});
    await open('trade-bill');
    assert.equal(await score.inputValue(),'57');
    assert.equal(await measurement.inputValue(),'وزن العينة 9');
    assert.equal(await field('cf_custom_lots_0_custom_checks_1_custom_stamp').inputValue(),'');
    await field('ref').fill('PI-N');
    await field('date').fill(day);
    await save();
    const state=await (await page.request.get(origin+'/api/state'+period)).json();
    const invoice=state.invoices.find(i=>i.ref==='PI-N');
    assert.equal(invoice.customFields.items[0].custom_box[0].custom_samples[0].custom_value,'وزن العينة 9');
    assert.equal(invoice.customFields.custom_lots[0].custom_checks[1].custom_stamp,'');
  });
