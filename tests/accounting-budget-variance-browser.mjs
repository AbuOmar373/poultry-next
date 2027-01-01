import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {itemBrowserTest} from './fixtures/item-browser.mjs';

itemBrowserTest('انحراف الميزانية عبر سنتين ماليتين مع تفاصيل الحركة وتصفية الأبعاد والتصدير',
  'variance-browser',async({page,origin,post})=>{
    const date='2024-04-01';
    const url=origin+'/accounts/budget?desk=professional&section=budget-variance&month=2024-06';
    const setup=(kind,code,values)=>post('accounting/professional',{kind,code,version:0,values});
    const event=values=>post('event',{event:{date,...values}});
    await post('settings',{start:date,name:'مزرعة النخيل'});
    await setup('fiscal-year','Y24',{name:'موسم 2024',from:'2024-04',to:'2025-03'});
    await setup('fiscal-year','Y25',{name:'موسم 2025',from:'2025-04',to:'2026-03'});
    await setup('custom-dimension','TEAM',{name:'الفريق',options:[{code:'EAST',name:'الفريق الشرقي'}]});
    await event({type:'cost_center',ref:'GROUP',name:'قطاع الإنتاج',isGroup:true});
    for (const [ref,name] of [['A','العنبر الأول'],['B','العنبر الثاني']])
      await event({type:'cost_center',ref,name,parentCenter:'GROUP'});
    await event({type:'cost_center',ref:'OUTSIDE',name:'المخزن'});
    await event({type:'cost_center',ref:'EMPTY',name:'المكتب'});
    const budget=(against,target,amount,extra={})=>setup('budget-document','',{
      action:'submit',against,target,account:'513',amount,frequency:'yearly',from:'2024-04',to:'2026-03',...extra,
    });
    await budget('center','A','2400');
    await budget('center','B','1600');
    await budget('center','OUTSIDE','700');
    await budget('project','P01','2400');
    await budget('dimension','EAST','2400',{dimension:'TEAM'});
    const journal=(ref,date,amount,center)=>event({
      type:'journal',ref,date,center,note:'مصروف التشغيل',project:'P01',dimensions:{TEAM:'EAST'},
      lines:[{account:'513',debit:amount},{account:'406',credit:amount}],
    });
    await journal('JV-MAY','2024-05-11','120.01','A');
    await journal('JV-NOV','2024-11-09','200.02','A');
    await journal('JV-JUL','2025-07-03','150.03','A');
    await journal('JV-B','2025-09-15','275.04','B');

    await page.setViewportSize({width:1380,height:1040});
    await page.goto(url,{waitUntil:'domcontentloaded'});
    const desk=page.locator('.bv-report');
    const form=page.locator('#acc-bv-filters');
    const field=name=>form.locator('[name="bv'+name+'"]');
    const picker=form.locator('details.bv-picker');
    const target=code=>picker.locator('[name=bvTarget][value="'+code+'"]');
    const openPicker=async()=>{
      if (!await picker.evaluate(el=>el.open)) await picker.locator('summary').click();
    };
    const apply=async()=>{
      if (await picker.evaluate(el=>el.open)) await picker.locator('summary').click();
      await form.locator('button[type=submit]').click();
    };
    const points=desk.locator('.bv-chart .bv-point');
    const rows=desk.locator('.bv-matrix tbody tr[data-target][data-account="513"]');
    const row=code=>rows.and(page.locator('[data-target="'+code+'"]'));
    const cells=(code,key)=>row(code).locator('td.bv-'+key);
    const params=()=>new URL(page.url()).searchParams;
    await row('A').waitFor();
    assert.equal(await field('From').inputValue(),'2024-04');
    assert.equal(await field('To').inputValue(),'2025-03');
    assert.equal(await field('Period').inputValue(),'yearly');
    assert(await field('Cumulative').isDisabled());
    assert.equal(await cells('A','actual').count(),1);
    // The November entry must appear even though the workspace is in June.
    assert.match(await cells('A','actual').innerText(),/320\.03/);
    assert.match(await cells('A','variance').innerText(),/879\.97/);
    assert.equal(await points.count(),1);
    await field('To').selectOption('2026-03');
    await field('Period').selectOption('quarterly');
    await field('Cumulative').check();
    await openPicker();
    await picker.locator('input[type=search]').fill('قطاع');
    assert(!await target('A').isVisible());
    await target('GROUP').check();
    await apply();
    await cells('A','actual').nth(8).waitFor();
    assert.equal(await points.count(),8);
    assert.match(await page.locator('.accounting .page-head').innerText(),/2024.*2026/);
    assert.equal(await rows.count(),2);
    assert.equal(await row('OUTSIDE').count(),0);
    assert.deepEqual(JSON.parse(params().get('bvTargets')),['GROUP']);
    assert.equal(params().get('month'),'2024-06');
    assert.equal(params().get('bvCumulative'),'1');
    assert.match(await cells('A','actual').nth(2).innerText(),/320\.03/);
    assert.match(await cells('A','actual').nth(5).innerText(),/470\.06/);
    assert.match(await cells('A','budget').nth(1).innerText(),/600\.00/);
    assert.match(await cells('A','actual').last().innerText(),/470\.06/);
    await cells('A','actual').nth(5).locator('[data-action=acc-bv-actual]').click();
    const details=page.locator('#dialog[open] .bv-detail');
    await details.waitFor();
    const text=await details.innerText();
    for (const ref of ['JV-MAY','JV-NOV','JV-JUL']) assert(text.includes(ref));
    assert(!text.includes('JV-B'));
    await details.getByText('JV-JUL',{exact:true}).click();
    await page.locator('.gl-report tr').filter({hasText:'JV-JUL'}).filter({hasText:'150.03'}).first().waitFor();
    assert.equal(params().get('center'),'A');
    await page.goBack({waitUntil:'domcontentloaded'});
    await cells('A','actual').nth(8).waitFor();
    if (await details.isVisible()) await page.keyboard.press('Escape');
    const [download]=await Promise.all([
      page.waitForEvent('download'),page.locator('[data-action=acc-export]').click(),
    ]);
    const csv=await readFile(await download.path(),'utf8');
    assert(csv.includes('470.06') && csv.includes('275.04') && !csv.includes('OUTSIDE'));
    await page.emulateMedia({media:'print'});
    assert(!await form.isVisible());
    assert(!await desk.locator('.bv-matrix').isVisible());
    assert.equal(await desk.locator('.bv-paper tbody tr:visible').count(),18);
    await page.emulateMedia({media:'screen'});

    await page.reload({waitUntil:'domcontentloaded'});
    await cells('B','actual').nth(8).waitFor();
    assert(await target('GROUP').isChecked());
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert(await desk.locator('.bv-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert(await cells('A','actual').first().isVisible());
    await page.setViewportSize({width:1380,height:1040});
    await openPicker();
    await target('GROUP').uncheck();
    await target('EMPTY').check();
    await apply();
    await row('A').waitFor({state:'detached'});
    assert.equal(await rows.count(),0);
    assert.equal(await points.count(),0);
    await field('Against').selectOption('project');
    await row('P01').waitFor();
    assert(!params().has('bvTargets'));
    assert.match(await cells('P01','actual').last().innerText(),/745\.10/);
    await field('Against').selectOption('dimension-TEAM');
    await row('EAST').waitFor();
    assert.match(await cells('EAST','actual').last().innerText(),/745\.10/);
    assert.equal(await rows.count(),1);
    await field('Period').selectOption('yearly');
    assert(await field('Cumulative').isDisabled());
    assert(!await field('Cumulative').isChecked());
    await form.locator('a[href*="budget-variance"]').click();
    await row('A').waitFor();
    assert.equal(await rows.count(),3);
    assert.equal(await field('To').inputValue(),'2025-03');
  });
