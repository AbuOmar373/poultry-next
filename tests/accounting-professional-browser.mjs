import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { chromiumPath } from '../lib/renewal-export.mjs';
import { isolate } from './fixtures/isolate.mjs';

test('حفظ إعدادات القائمة الاحترافية من المتصفح وإعادة فتحها وتطبيقها', {timeout:120000}, async t => {
  await isolate(t);
  const env = {...process.env, DATABASE_URL:process.env.DATABASE_URL ?? '', FARM_PUBLIC_ORIGIN:'',
    FARM_SECURE_COOKIE:'0', NEXT_TELEMETRY_DISABLED:'1'};
  delete env.FARM_TEST_POSTGRES;
  delete env.FARM_BANK_CONNECTIONS;
  delete env.FARM_ZATCA_UNITS;
  const server = spawn(process.execPath, ['backend/dist/main.js','--port','0'], { env, stdio:['ignore','pipe','inherit'] });
  let browser;
  try {
    let origin;
    for await (const line of createInterface({input:server.stdout})) {
      origin = line.match(/http:\/\/127\.0\.0\.1:[1-9]\d*/)?.[0];
      if (origin) break;
    }
    assert(origin);
    browser = await chromium.launch({headless:true, executablePath:await chromiumPath()});
    const page = await browser.newPage({viewport:{width:1366,height:900}});
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const post = async (path,data) => {
      const result = await page.request.post(origin+'/api/'+path,{headers:{Origin:origin},data});
      assert(result.ok(),path+' '+await result.text());
    };
    await post('register',{tenant:'pro-browser',username:'owner',password:'Temporary-owner-123',
      email:'owner@example.test',name:'المالك',farmName:'بيّاض'});
    const date = '2025-01-01';
    await post('settings',{start:date,name:'بيّاض'});
    for (const ref of ['C0','C1','C2']) await post('event',{event:{type:'cost_center',ref,name:ref,date}});
    for (const ref of ['BK1','BK2']) await post('event',{event:{type:'finance_book',ref,name:ref,date}});
    await post('event',{event:{type:'payment_term',ref:'NET7',name:'أسبوع',days:7,date}});
    await post('event',{event:{type:'tax_template',ref:'TAX',name:'بيع',appliesTo:'sale',percent:'5',date}});

    await page.goto(origin+'/accounts/professional?month=2025-01',{waitUntil:'domcontentloaded'});
    await page.locator('.acc-professional').waitFor();
    async function save(label, action, values, key) {
      const link = page.locator('.sidebar .professional-nav a').filter({hasText:new RegExp('^'+label+'$')});
      const details = link.locator('xpath=ancestor::details');
      if (!await details.evaluate(el => el.open)) await details.locator('summary').click();
      await link.click();
      const trigger = page.locator('[data-action="acc-'+action+'"]'+(key ? '[data-value="'+key+'"]' : ''));
      await trigger.click();
      const form = page.locator('#dialog[open] form');
      for (const [name,value] of Object.entries(values)) {
        const field = form.locator('[name="'+name+'"]');
        if (name==='accounts') await field.and(form.locator('[value="'+value+'"]')).check();
        else if (await field.evaluate(el => el.tagName==='SELECT')) await field.selectOption(value);
        else await field.fill(value);
      }
      assert.deepEqual(await form.evaluate(el=>Array.from(el.querySelectorAll(':invalid'),f=>f.name)),[],action);
      const previous = await page.locator('.accounting').elementHandle();
      const [response] = await Promise.all([
        page.waitForResponse(r=>new URL(r.url()).pathname===(action.startsWith('setup-') ? '/api/event' : '/api/accounting/professional')),
        form.locator('button[type=submit]').click(),
      ]);
      const row = await response.json();
      assert(response.ok(),action+' '+JSON.stringify(row));
      await page.waitForFunction(el=>!el.isConnected,previous);
      await previous.dispose();
      assert.equal(await page.locator('.sidebar .professional-nav [aria-current]').innerText(),label);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),label);
      return row;
    }
    await save('الشركة','pconfig-company',{name:'شركة البيض',abbr:'EGGS',currency:'KWD'});
    await page.locator('.acc-detail').getByText(/KWD/).first().waitFor();
    await save('السنة المالية','pconfig-fiscal-year',{code:'FY25',name:'2025',startDate:'2025-01-01'});
    await save('البعد المحاسبي','pconfig-dimension',{defaultRef:'C0',required:'yes'},'center');
    await save('البعد المحاسبي','pconfig-custom-dimension',{code:'PROJECT',name:'المشروع',required:'yes',
      optionCode1:'P1',optionName1:'الإنتاج',optionCode2:'P2',optionName2:'التوزيع',defaultRef:'P1'});
    await save('تصنيف الحساب','pconfig-account-category',{code:'CASH',name:'النقد',accounts:'111'},'group:asset');
    await save('إعدادات الحسابات','policy-policy',{purchaseTerm:'NET7',enforceFreshRates:'yes',staleDays:'10'});
    await save('إعدادات الاشتراك','policy-subscriptions',{graceDays:'5',cycles:'6',prorate:'yes'});
    await save('قالب ضريبة الصنف','ptax-item-tax',{name:'علف',appliesTo:'purchase',item:'F01',percent:'10'});
    await save('القاعدة الضريبية','ptax-tax-rule',{name:'بيع',template:'TAX',priority:'1'});
    await save('التوزيع الشهري','pbudget-distribution',{code:'WEIGHT',name:'تقسيم'});
    const plan = await save('ميزانية','pbudget-annual-budget',{code:'PLAN',account:'406',amount:'123.457',distribution:'WEIGHT'});
    assert.equal(plan.amounts.reduce((a,b)=>a+b,0),123457);
    await save('توزيع مركز التكلفة','pbudget-allocation',{name:'إدارة',source:'C0',from:date,percent1:'65',percent2:'35'});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.locator('.acc-detail').getByText('إدارة',{exact:true}).first().waitFor();
    await save('نموذج شروط الدفع','setup-payment_term',{ref:'TWO',name:'دفعتان',termCount:'2',
      portion1:'40',creditDays1:'0',portion2:'60',creditDays2:'30'});
    await save('طريقة الدفع','setup-payment_mode',{ref:'WIRE',name:'تحويل',modeType:'bank',defaultAccount:'111'});
    await save('نموذج شروط الدفع','setup-payment_term',{ref:'EOM',name:'نهاية الشهر',basis:'invoice',termCount:'2',
      portion1:'40',creditDays1:'0',creditBasis2:'months',creditDays2:'1',portion2:'60',
      discountType2:'percentage',discount2:'1.50',discountBasis2:'month-end',discountValidity2:'4'});
    await page.locator('.sidebar .acc-nav-back').click();
    await page.locator('.sidebar [data-value=accounts]').click();
    await page.locator('[data-action=event][data-value=purchase]').click();
    const invoice = page.locator('#event-form');
    await invoice.locator('[name=item]').selectOption('F01');
    assert.equal(await invoice.locator('[name=termRef]').inputValue(),'NET7');
    assert.equal(await invoice.locator('[name=dueDate]').inputValue(),'2025-02-07');
    assert.equal(await invoice.locator('[name=center]').inputValue(),'C0');
    assert.equal(await invoice.locator('[name=dimension-PROJECT]').inputValue(),'P1');
    assert.equal(Number(await invoice.locator('[name=taxRate]').inputValue()),10);
    await invoice.locator('.acc-options summary').click();
    await invoice.locator('[name=termRef]').selectOption('EOM');
    assert.equal(await invoice.locator('[name=dueDate]').inputValue(),'2025-02-28');
    await invoice.locator('[name=termRef]').selectOption('TWO');
    assert.equal(await invoice.locator('[name=dueDate]').inputValue(),'2025-03-02');
    await invoice.locator('[name=dimension-PROJECT]').selectOption('P2');
    for (const [name,value] of Object.entries({ref:'PO-KWD',party:'المورد',qty:'2',price:'30'}))
      await invoice.locator('[name="'+name+'"]').fill(value);
    await invoice.locator('[name=location]').selectOption('MAIN');
    assert.deepEqual(await invoice.evaluate(el=>Array.from(el.querySelectorAll(':invalid'),f=>f.name)),[]);
    const [purchase] = await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'),
      invoice.locator('button[type=submit]').click()]);
    assert(purchase.ok(),await purchase.text());
    const state = await (await page.request.get(origin+'/api/state?month=2025-01')).json();
    assert.equal(state.professional.length,12);
    assert.equal(state.baseCurrency,'KWD');
    assert.equal(state.currencyLocked,true);
    assert.equal(state.events.find(row=>row.ref==='PO-KWD').postedCompany.currency,'KWD');
    assert.equal(state.journal.find(row=>row.ref==='PO-KWD').dimensions.PROJECT,'P2');
    assert.equal(state.budgets.length,12);
    assert.deepEqual(state.setup.find(row=>row.ref==='TWO').installments.map(r=>r.days),[0,30]);
    assert.equal(state.setup.find(row=>row.ref==='EOM').installments[1].basis,'months');
    assert.deepEqual(state.setup.find(row=>row.ref==='EOM').installments[1],{basis:'months',days:1,
      percent:'60.00',discountType:'percentage',discount:'1.50',discountBasis:'month-end',discountValidity:4});
    assert.deepEqual(state.invoices.find(row=>row.ref==='PO-KWD').paymentSchedule.map(r=>[r.date,r.balance]),
      [['2025-01-31',26400],['2025-03-02',39600]]);
    await page.goto(origin+'/accounts/general-ledger?desk=professional&month=2025-01',{waitUntil:'domcontentloaded'});
    const filter = page.locator('[data-acc-filter=dimension-PROJECT]');
    await filter.selectOption('P1');
    assert.equal(await page.locator('.acc-detail table').getByText('PO-KWD',{exact:true}).count(),0);
    await filter.selectOption('P2');
    await page.locator('.acc-detail table').getByText('PO-KWD',{exact:true}).first().waitFor();
    const visit = view => page.goto(origin+'/accounts/'+view+'?desk=professional&month=2025-01',
      {waitUntil:'domcontentloaded'});
    async function enter(form,values) {
      for (const [name,value] of Object.entries(values)) {
        const input = form.locator('[name="'+name+'"]');
        if (await input.evaluate(el=>el.tagName==='SELECT')) await input.selectOption(value);
        else await input.fill(value);
      }
    }
    async function submit(form) {
      assert.deepEqual(await form.evaluate(el=>Array.from(el.querySelectorAll(':invalid'),f=>f.name)),[]);
      assert(await page.locator('#dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
      const [response] = await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'),
        form.locator('button[type=submit]').click()]);
      assert(response.ok(),await response.text());
      await form.waitFor({state:'hidden'});
      return response;
    }
    await visit('purchase-invoices');
    await page.locator('[data-action=acc-lines-purchase]').click();
    const multi = page.locator('#acc-lines-purchase');
    await multi.locator('[data-add-line]').click();
    await enter(multi,{ref:'PO-SPLIT',party:'مورد',book:'BK1','row-2-book':'BK2',item_1:'F01',qty_1:'1',price_1:'1.001',
      freight_1:'0.001',taxRate_1:'0','row-1-center':'C1',
      item_2:'F01',qty_2:'1',price_2:'2.003',taxRate_2:'0','row-2-center':'C2','row-2-dimension-PROJECT':'P2'});
    assert.equal(await multi.locator('[name=freight_1]').getAttribute('step'),'0.001');
    assert.match(await multi.locator('[data-invoice-totals]').innerText(),/3\.005/);
    await page.setViewportSize({width:390,height:845});
    await submit(multi);
    await visit('journal-entry');
    await page.locator('[data-action=acc-journal][data-value=""]').first().click();
    const journal = page.locator('#acc-journal');
    await journal.locator('[data-action=acc-add]').click();
    await enter(journal,{ref:'J-SPLIT',note:'توزيع مصروف',book:'BK1','row-1-book':'BK2',account0:'519',debit0:'1.002',
      'row-0-dimension-PROJECT':'P1','row-0-center':'C1',account1:'519',debit1:'2.003',
      'row-1-dimension-PROJECT':'P2','row-1-center':'C2',account2:'213',credit2:'3.005'});
    assert.match(await journal.locator('.acc-line-totals .good').innerText(),/0\.000/);
    await submit(journal);
    const saved = await (await page.request.get(origin+'/api/state?month=2025-01')).json();
    const entries = saved.journal.filter(row=>row.ref==='PO-SPLIT');
    assert.deepEqual(entries.map(e=>e.book),['BK1','BK2']);
    const split = saved.journal.find(e=>e.ref==='J-SPLIT');
    assert.deepEqual(split.lines.map(l=>l.book || split.book),['BK1','BK2','BK1']);
    assert.deepEqual(entries.map(e=>[e.dimensions.PROJECT,e.center,e.lines[0].debit]),[['P1','C1',1002],['P2','C2',2003]]);
    assert.deepEqual(saved.journal.find(row=>row.ref==='J-SPLIT').lines.slice(0,2)
      .map(r=>[r.dimensions.PROJECT,r.center,r.debit]),[['P1','C1',1002],['P2','C2',2003]]);
    await page.setViewportSize({width:1366,height:900});
    await visit('general-ledger');
    for (const [code,show,hide] of [['P1','1.002','2.003'],['P2','2.003','1.002']]) {
      await filter.selectOption(code);
      const lines = page.locator('.acc-detail tbody tr').filter({hasText:'PO-SPLIT'});
      assert((await lines.allInnerTexts()).some(text=>text.includes(show)),code);
      assert(!(await lines.allInnerTexts()).some(text=>text.includes(hide)),code);
    }
    await filter.selectOption('');
    const book = page.locator('[data-acc-filter=book]');
    for (const [value,shown,hidden] of [['BK1','1.002','2.003'],['BK2','2.003','1.002']]) {
      await book.selectOption(value);
      for (const ref of ['PO-SPLIT','J-SPLIT']) {
        const text = (await page.locator('.acc-detail tbody tr').filter({hasText:ref}).allInnerTexts()).join(' ');
        assert(text.includes(shown) && !text.includes(hidden),value+' '+ref+' '+text);
      }
    }
    await visit('journal-entry');
    await page.locator('[data-action=acc-journal][data-value=""]').first().click();
    await journal.locator('[data-action=acc-add]').click();
    await enter(journal,{ref:'J-BANK',date,note:'إيداعان',book:'BK1',
      account0:'111',debit0:'1.001',account1:'213',credit1:'2.002',account2:'111',debit2:'1.001','row-2-book':'BK2'});
    await submit(journal);
    await page.setViewportSize({width:390,height:845});
    await visit('bank-reconciliation');
    const lineButton = n => page.locator("[data-action=acc-clear][data-value='[\"111\",\"J-BANK\","+n+"]']");
    assert.match(await lineButton(1).locator('xpath=ancestor::tr').innerText(),/BK1/);
    assert.match(await lineButton(3).locator('xpath=ancestor::tr').innerText(),/BK2/);
    await lineButton(3).click();
    const clear = page.locator('#acc-clear');
    assert.match(await clear.innerText(),/BK2/);
    assert.doesNotMatch(await clear.innerText(),/BK1/);
    await enter(clear,{ref:'BANK3',date});
    await submit(clear);
    await page.locator('[data-action=void][data-value="BANK3"]').waitFor();
    await lineButton(1).waitFor();
    assert.equal(await lineButton(3).count(),0);
    await page.locator('[data-action=acc-statement]').click();
    const statement = page.locator('#acc-statement');
    await statement.locator('input[type=file]').setInputFiles({name:'bank.csv',mimeType:'text/csv',
      buffer:Buffer.from('date,transactionRef,amount,lineNo\n'+date+',J-BANK,1.001,1\n'+date+',J-BANK,1.001,3')});
    await statement.locator('input[data-line="0"]').check();
    assert.equal(await statement.locator('input[data-line="1"]').count(),0);
    await submit(statement);
    const bank = await (await page.request.get(origin+'/api/state?month=2025-01')).json();
    assert.deepEqual(bank.clearances.filter(c=>c.transactionRef==='J-BANK').map(c=>c.lineNo).sort(),[1,3]);
    assert.equal(bank.clearances.find(c=>c.ref==='BANK3').lineNo,3);
    await post('void',{ref:'BANK3',reason:'مطابقة على دفعتين'});
    await visit('bank-reconciliation');
    await lineButton(3).click();
    assert.equal(await clear.locator('[name=allocatedAmount]').inputValue(),'1.001');
    await enter(clear,{ref:'PART-1',allocatedAmount:'0.701',date});
    await submit(clear);
    await page.locator('[data-acc-filter=status]').selectOption('partial');
    await lineButton(3).click();
    assert.equal(await clear.locator('[name=allocatedAmount]').inputValue(),'0.300');
    await enter(clear,{ref:'PART-2',date});
    await submit(clear);
    const partialState = await (await page.request.get(origin+'/api/state?month=2025-01')).json();
    assert.deepEqual(partialState.clearances.filter(c=>c.transactionRef==='J-BANK' && c.lineNo===3)
      .map(c=>c.allocatedAmount),[701,300]);
    assert.deepEqual(partialState.balances,bank.balances);
    // No provider is configured in this browser. Distribute two statement
    // rows against two journal lines, including a one-fils residual.
    await post('event',{event:{type:'journal',date,ref:'LOCAL-JV',note:'تحصيل',book:'BK1',lines:[
      {account:'111',debit:'1.001'},{account:'213',credit:'3.001'},{account:'111',debit:'2.000'},
    ]}});
    await visit('bank-reconciliation');
    await page.locator('[data-action=acc-feed-statement][data-value="111"]').click();
    const local = page.locator('#acc-feed-statement');
    assert.equal(await local.locator('[name=account]').inputValue(),'111');
    await enter(local,{date0:date,reference0:'KWD-A',direction0:'receipt',amount0:'1.500'});
    await local.locator('[data-statement-add]').click();
    await enter(local,{date1:date,reference1:'KWD-B',direction1:'receipt',amount1:'1.500'});
    await submit(local);
    await page.waitForURL(url=>url.pathname==='/accounts/bank-feed' && url.searchParams.get('account')==='111' &&
      url.searchParams.get('desk')==='professional');
    const read = async () => (await page.request.get(origin+'/api/state?month=2025-01')).json();
    const imported = await read();
    const rowId = ref=>imported.bankFeed.rows.find(r=>r.manual && r.description===ref).id;
    const bankA = rowId('KWD-A'), bankB = rowId('KWD-B');
    await page.locator('[data-action=acc-feed-allocate][data-value="'+bankA+'"]').click();
    const editor = page.locator('#acc-feed-allocate');
    for (const [i,id,n,expected] of [[0,bankA,1,1.001],[1,bankA,3,0.499],[2,bankB,3,1.5]]) {
      if (i) await editor.locator('[data-bank-add]').click();
      await enter(editor,{['bankRow'+i]:id,['voucher'+i]:JSON.stringify(['LOCAL-JV',n])});
      assert.equal(Number(await editor.locator('[name=portion'+i+']').inputValue()),expected);
    }
    await submit(editor);
    const allocated = await read();
    assert.equal(allocated.bankFeed.rows.filter(r=>r.manual && r.remainingAmount===0).length,2);
    assert.deepEqual(allocated.balances,imported.balances);
    await visit('bank-reconciliation');
    const tiny = page.locator("[data-action=acc-clear][data-value='[\"111\",\"LOCAL-JV\",3]']");
    await tiny.click();
    assert.equal(await clear.locator('[name=allocatedAmount]').inputValue(),'0.001');
    await enter(clear,{ref:'LAST-FILS',date});
    await submit(clear);

    // A smaller deposit leaves a voucher open. A larger one leaves the
    // bank row open. The automatic option must be explicit on mobile.
    for (const [ref,amount] of [['CAP-A','2.000'],['CAP-B','1.000'],['CAP-C','1.150']])
      await post('event',{event:{type:'capital',date,ref,amount,cashAccount:'111'}});
    const addRows = rows => post('accounting/bank-statement',{cashAccount:'111',currency:'KWD',precision:3,rows});
    await addRows([{date,reference:'DEPOSIT CAP-A',amount:1004},{date,reference:'DEPOSIT CAP-C',amount:1152}]);
    await visit('bank-feed');
    await page.locator('[data-action=acc-feed-auto][data-value="local:111"]').click();
    const auto = page.locator('#acc-feed-auto');
    const option = auto.locator('[name=autoPartial]');
    const preview = auto.locator('[data-auto-preview]');
    assert.equal(await option.isChecked(),false);
    assert.equal(await preview.locator('li').count(),0);
    await option.check();
    assert.equal(await preview.locator('li').count(),2);
    await preview.locator('summary').click();
    assert.match(await preview.innerText(),/CAP-A.*1\.004/);
    assert.match(await preview.innerText(),/CAP-C.*1\.150/);
    assert.equal((await read()).bankFeed.rows.find(r=>r.description==='DEPOSIT CAP-A').allocatedAmount,undefined);
    const response = await submit(auto);
    assert.equal(new URL(response.url()).pathname,'/api/accounting/bank-auto');
    assert.deepEqual(response.request().postDataJSON(),{
      cashAccount:'111',manual:true,autoPartial:true,from:date,to:'2025-01-31',
    });
    assert.deepEqual(await response.json(),{matched:1,partial:1,remaining:1});
    const autoState = await read();
    const byRef = (state,ref)=>state.bankFeed.rows.find(r=>r.description===ref);
    assert.equal(byRef(autoState,'DEPOSIT CAP-A').remainingAmount,0);
    assert.equal(byRef(autoState,'DEPOSIT CAP-C').remainingAmount,2);

    // An explicit preview offers only the residual of CAP-A and the full
    // CAP-B. Editing the proposal must not write anything until confirmation.
    const combo = 'CAP-A / CAP-B';
    await addRows([{date,reference:combo,amount:1996}]);
    await visit('bank-feed');
    const combined = byRef(await read(),combo);
    await page.locator('[data-action=acc-feed-allocate][data-value="'+combined.id+'"]').click();
    const suggest = editor.locator('[data-bank-suggest]');
    await suggest.click();
    assert.equal(await suggest.isVisible(),false);
    const proposed = await editor.locator('[data-bank-part]').evaluateAll(lines=>lines.map(line=>[
      JSON.parse(line.querySelector('[name^=voucher]').value)[0],
      Number(line.querySelector('[name^=portion]').value),
    ]));
    assert.deepEqual(proposed.sort(),[['CAP-A',0.996],['CAP-B',1]]);
    const portion = editor.locator('[name^=portion]').first();
    const beforeEdit = await portion.inputValue();
    await portion.fill('1.001');
    assert(await editor.locator('button[type=submit]').isDisabled());
    assert.equal(byRef(await read(),combo).allocations,undefined);
    await portion.fill(beforeEdit);
    await submit(editor);
    const reviewed = await read();
    const approved = byRef(reviewed,combo);
    assert.equal(approved.remainingAmount,0);
    assert.deepEqual(approved.allocations.map(a=>[a.transactionRef,a.allocatedAmount]).sort(),[['CAP-A',996],['CAP-B',1000]]);
    assert.deepEqual(reviewed.balances,autoState.balances);
    assert.equal(byRef(reviewed,'DEPOSIT CAP-C').remainingAmount,2);
    await page.setViewportSize({width:1366,height:900});
    await page.goto(origin+'/accounts/settings?desk=professional&section=company&month=2025-01',{waitUntil:'domcontentloaded'});
    await page.locator('[data-action=acc-pconfig-company]').click();
    const unit = page.locator('#dialog[open] [name=currency]');
    assert.equal(await unit.inputValue(),'KWD');
    assert(await unit.isDisabled());
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    if (server.exitCode == null && !server.signalCode) {
      const exited = once(server,'exit');
      server.kill();
      const force = setTimeout(()=>server.kill('SIGKILL'),4000);
      await exited;
      clearTimeout(force);
    }
  }
});
