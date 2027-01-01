import assert from 'node:assert/strict';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('مراجعة عدة طلبات مع معاينة نتيجة الإجراء المشترك بحسب الكمية وسبب الإعادة',
  'bulk-web',async({page,origin,post,submit})=>{
    const date='2025-03-01',query='?month=2025-03';
    await post('settings',{start:date,name:'مزرعة الواحة'});
    const api='inventory/document';
    const edge=(from,to,action,condition)=>({from,to,action,condition,role:'owner',allowSelf:true});
    const large={field:'qty',operator:'gte',value:10};
    const workflow={states:['مراجعة','تدقيق إضافي'],transitions:[
      edge(0,'approved','إقرار'),edge(0,'rejected','رفض'),edge(0,1,'إقرار',large),
      edge(0,'rejected','تجاوز الكمية',large),edge(1,'approved','اعتماد'),edge(1,0,'إعادة')]};
    await post(api,{kind:'stock-approval-rule',code:'BR',version:0,values:{
      action:'save',name:'مراجعة الاحتياج',target:'stock-request',operation:'submit',workflow}});
    for (const [code,qty] of [['SMALL',4],['LARGE',10],['EXTRA',12],['OTHER',5]]) {
      await post(api,{kind:'stock-request',code,version:0,
        values:{action:'submit',date,purpose:'purchase',lines:[{location:'MAIN',item:'F01',qty}]}});
    }
    const records=async()=>(await (await page.request.get(origin+'/api/state'+query)).json()).stockRecords;
    const byDocument=new Map((await records()).filter(r=>r.kind==='stock-approval').map(r=>[r.document,r.code]));
    const desk=page.locator('.stock-approvals');
    const checkbox=code=>desk.locator('[data-approval-select][value="'+byDocument.get(code)+'"]');
    const open=()=>desk.locator('[data-action="stock-approval-bulk"]').click();
    const form=page.locator('#dialog[open] #stock-approval-bulk');
    const choose=label=>form.locator('[name="choice"]').selectOption({label});
    const reason=form.locator('textarea[name="reason"]');
    await page.setViewportSize({width:390,height:844});
    await page.goto(origin+'/stock/approvals'+query,{waitUntil:'domcontentloaded'});
    await checkbox('SMALL').check();
    await open();
    await page.getByText('حدّد من طلبين إلى 50 طلبًا في المرحلة نفسها من مسار واحد.',{exact:true}).waitFor();
    assert.equal(await form.count(),0);
    await checkbox('LARGE').check();
    await checkbox('EXTRA').check();
    await open();
    await form.waitFor();
    assert(await form.locator('button[type="submit"]').isDisabled());
    assert.equal(await form.locator('option').filter({hasText:'تجاوز الكمية'}).count(),0);
    await choose('رفض');
    assert(await reason.evaluate(el=>el.required && !el.checkValidity()));
    await choose('إقرار');
    assert(await reason.evaluate(el=>!el.required && el.checkValidity()));
    const preview=form.locator('[data-approval-preview]');
    await preview.getByText('معتمد',{exact:true}).first().waitFor();
    await preview.getByText('تدقيق إضافي',{exact:true}).first().waitFor();
    assert(await form.evaluate(f=>f.scrollWidth<=f.clientWidth+1));
    const {values,code,version}=await submit(form,api);
    assert.equal(values.action,'bulk');
    assert.equal(values.decisions[0].code,code);
    assert.equal(version,1);
    assert.deepEqual(new Map(values.decisions.map(d=>[d.code,d.transition])),new Map([
      [byDocument.get('SMALL'),0],[byDocument.get('LARGE'),1],[byDocument.get('EXTRA'),1]]));
    await checkbox('SMALL').waitFor({state:'detached'});
    assert.equal(await checkbox('OTHER').count(),0);
    await checkbox('LARGE').check();
    await checkbox('EXTRA').check();
    await open();
    await choose('إعادة');
    assert(await reason.evaluate(el=>el.required && !el.checkValidity()));
    await reason.fill('راجع الكميات');
    const returned=await submit(form,api);
    assert.equal(returned.values.decisions.length,2);
    assert(returned.values.decisions.every(d=>d.version===2 && d.transition===1));
    const state=await records();
    assert.equal(state.find(r=>r.code==='SMALL').status,'submitted');
    assert.equal(state.find(r=>r.code===byDocument.get('OTHER')).version,1);
    for (const doc of ['LARGE','EXTRA']) {
      const row=state.find(r=>r.code===byDocument.get(doc));
      assert.equal(row.step,0);
      assert.equal(row.history.at(-1).reason,'راجع الكميات');
      assert(!state.some(r=>r.code===doc));
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  },{timeout:130000});
