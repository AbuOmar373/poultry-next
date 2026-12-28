import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { itemBrowserTest } from './fixtures/item-browser.mjs';

const date = '2025-02-07';
const period = 'mode=demo&month=2025-02';
const path = '/api/accounting/journal-entry';

async function journals({page,origin,post},events=[],accounts=[]) {
  await post('settings?mode=demo',{start:'2025-01-01',name:'مزرعة بيّاض'});
  for (const value of [{code:'119',group:'asset',cash:true,name:'مصرف المزرعة'},...accounts])
    await post('master?mode=demo',{kind:'account',value});
  for (const event of [{ref:'START',type:'capital',cashAccount:'111',amount:'500'},...events])
    await post('event?mode=demo',{event:{date:'2025-02-01',...event}});
  const state = async ()=>{
    const response = await page.request.get(origin+'/api/state?'+period);
    assert(response.ok(),await response.text());
    return response.json();
  };
  const desk = page.locator('.acc-detail');
  const dialog = page.locator('#dialog[open]');
  const form = dialog.locator('#acc-journal');
  const field = name=>form.locator('[name="'+name+'"]');
  const row = ref=>desk.locator('[data-journal-ref="'+ref+'"]');
  const pick = ref=>desk.locator('[data-journal-pick="'+ref+'"]');
  const batch = desk.locator('.si-batch');
  const status = desk.locator('[data-acc-filter=status]');
  const click = (where,action)=>where.locator('[data-action="acc-journals-'+action+'"]').first().click();
  const close = ()=>dialog.locator('.dialog-head [data-action=close-dialog]').click();
  async function create(ref,values={}) {
    await desk.locator('[data-action=acc-journal][data-value=""]').click();
    for (const [key,value] of Object.entries({ref,date,note:'بيان '+ref,...values})) {
      const control = field(key);
      if (await control.evaluate(el=>el.tagName==='SELECT')) await control.selectOption(value);
      else await control.fill(value);
    }
  }
  // Closing the form happens before the state refresh. Read the new register
  // only after the previous element was detached to avoid racing the redraw.
  async function save(action,button) {
    const previous = await desk.elementHandle();
    const [response] = await Promise.all([
      page.waitForResponse(r=>r.request().method()==='POST' &&
        new URL(r.url()).pathname===(action==='reverse'?'/api/event':path)),
      button.click(),
    ]);
    assert.equal(new URL(response.url()).searchParams.get('mode'),'demo');
    if (!response.ok()) assert.fail(response.status()+' '+await response.text());
    const body = response.request().postDataJSON();
    if (action==='reverse') assert.equal(body.event.type,'reverse_journal');
    else assert.equal(body.action,action);
    await dialog.waitFor({state:'hidden'});
    await page.waitForFunction(node=>!node.isConnected,previous);
    await previous.dispose();
    await desk.waitFor();
    return body;
  }
  const draft = ()=>save('save',form.locator('[data-je-draft]'));
  const submit = ()=>save('submit',form.locator('button[type=submit]'));
  async function confirm(where,action,value) {
    await click(where,action);
    const confirmation = dialog.locator('#acc-journals-'+action);
    if (value) await confirmation.locator(action==='tag'?'[name=tags]':'[name=reason]').fill(value);
    return save(action==='tag'?'organize':action,confirmation.locator('button[type=submit]'));
  }
  await page.setViewportSize({width:1440,height:900});
  await page.goto(origin+'/accounts/journal-entry?desk=professional&'+period,{waitUntil:'domcontentloaded'});
  await desk.waitFor();
  return {state,desk,dialog,form,field,row,pick,batch,status,click,close,create,save,draft,submit,confirm};
}

itemBrowserTest('قيد إقفال الفترة يحصر الحسابات في بنود النتيجة وحقوق الملكية ويحفظ نتيجة التشغيل',
  'journal-closing',async fixture=>{
    const {state,form,field,create,submit,row} = await journals(fixture,[
      {ref:'INCOME',type:'journal',note:'إيراد متنوع',lines:[{account:'111',debit:'25.17'},{account:'406',credit:'25.17'}]},
    ]);
    const before = await state();
    await create('CLOSE',{voucherType:'period_closing'});
    assert(await field('account0').locator('option[value="111"]').isDisabled());
    assert(await field('reference0').isDisabled());
    assert(await field('party0').isDisabled());
    assert(await form.locator('.je-bank').isHidden());
    await field('voucherType').selectOption('journal');
    assert(await field('reference0').isEnabled());
    assert(await field('account0').locator('option[value="111"]').isEnabled());
    await field('voucherType').selectOption('period_closing');
    await field('account0').selectOption('406');
    await field('debit0').fill('25.17');
    await field('account1').selectOption('301');
    await field('credit1').fill('25.17');
    await submit();
    assert.match(await row('CLOSE').innerText(),/قيد إقفال الفترة/);
    const after = await state();
    assert.equal(after.balances['406'],0);
    assert.equal(after.equity,before.equity);
    assert.equal(after.report.result,2517);
    assert.equal(after.journal.find(j=>j.ref==='CLOSE').periodClosing,true);
  });

itemBrowserTest('مسودة قيد بنكي غير متوازن ثم إكمال الفرق واعتماده وطباعته وإلغاؤه وتعديله',
  'journal-bank',async fixture=>{
    const {state,desk,dialog,form,field,row,status,click,close,create,draft,submit,confirm} = await journals(fixture);
    const before = await state();
    await create('BANK',{voucherType:'bank',referenceNo:'CH-105',referenceDate:date,
      account0:'119',debit0:'23.45',account1:'301'});
    assert(await field('referenceNo').evaluate(el=>el.required));
    assert(await field('referenceDate').evaluate(el=>el.required));
    assert.match(await form.locator('.acc-line-totals').innerText(),/23\.45/);
    await draft();
    const saved = await state();
    assert.deepEqual(saved.journalDrafts.map(r=>r.ref),['BANK']);
    assert.deepEqual(saved.balances,before.balances);
    await status.selectOption('draft');
    await fixture.page.reload({waitUntil:'domcontentloaded'});
    await click(row('BANK'),'draft');
    assert.equal(await field('referenceNo').inputValue(),'CH-105');
    assert.equal(await field('voucherType').inputValue(),'bank');
    assert.equal(Number(await field('debit0').inputValue()),23.45);
    await form.locator('[data-je-balance]').click();
    assert.equal(Number(await field('credit1').inputValue()),23.45);
    assert.match(await form.locator('.acc-line-totals .good').innerText(),/0\.00/);
    await form.locator('.je-preview summary').click();
    const preview = form.locator('.je-preview .je-document');
    assert.match(await preview.innerText(),/CH-105/);
    assert.match(await preview.locator('table').innerText(),/23\.45/);
    assert.equal((await state()).journalDrafts.length,1);
    const posted = await submit();
    assert.equal(posted.originalRef,'BANK');
    assert.equal(posted.version,saved.journalDrafts[0].version);
    const ledger = await state();
    assert.equal(ledger.balances['119'],2345);
    assert.equal(ledger.journalDrafts.length,0);
    assert.equal(ledger.journal.filter(r=>r.ref==='BANK').length,1);
    await desk.locator('[data-action=acc-journals-filter][data-value=bank_cash]').click();
    await click(row('BANK'),'print');
    const text = await dialog.locator('.acc-invoice').innerText();
    for (const expected of ['BANK','CH-105','23.45','119','301']) assert(text.includes(expected),text);
    await close();
    await click(row('BANK'),'open');
    await confirm(dialog,'cancel','تصحيح الحساب البنكي');
    const cancelled = await state();
    assert.deepEqual(cancelled.balances,before.balances);
    assert.equal(cancelled.cancelledJournals.find(r=>r.ref==='BANK').voidReason,'تصحيح الحساب البنكي');
    await status.selectOption('cancelled');
    await click(row('BANK'),'amend');
    assert.notEqual(await field('ref').inputValue(),'BANK');
    await field('ref').fill('BANK-NEW');
    await field('referenceNo').fill('CH-106');
    await field('referenceDate').fill(date);
    const amended = await submit();
    assert.equal(amended.event.amendedFrom,'BANK');
    assert.deepEqual((await state()).balances,ledger.balances);
    await row('BANK-NEW').waitFor();
    assert.equal(await row('BANK').locator('[data-action=acc-journals-amend]').count(),0);
  });

itemBrowserTest('اعتماد مجموعة قيود ووسمها ثم عكس أحدها وتصدير المحدد من الجوال',
  'journal-bulk',async fixture=>{
    const {page} = fixture;
    const {state,desk,dialog,field,row,pick,batch,status,click,create,save,draft,confirm} = await journals(fixture);
    const refs = ['DOC-1','DOC-2'];
    for (const ref of refs) {
      await create(ref,{account0:'519',debit0:'8.25',account1:'111',credit1:'8.25'});
      await draft();
    }
    await status.selectOption('draft');
    for (const ref of refs) await pick(ref).check();
    const approved = await confirm(batch,'submit');
    assert.deepEqual(approved.drafts.map(r=>r.originalRef).sort(),refs);
    assert.equal((await state()).balances['111'],48350);
    await status.selectOption('posted');
    for (const ref of refs) await pick(ref).check();
    await confirm(batch,'tag','مراجعة');
    assert.deepEqual((await state()).journalOrganization.filter(r=>r.tags==='مراجعة').map(r=>r.ref).sort(),refs);
    await row('DOC-1').locator('[data-action=acc-reverse]').click();
    await dialog.locator('[name=ref]').fill('UNDO');
    await dialog.locator('[name=note]').fill('عكس الأول');
    const reversal = await save('reverse',dialog.locator('button[type=submit]'));
    assert.equal(reversal.event.journalRef,'DOC-1');
    assert.equal((await state()).balances['111'],49175);
    await status.selectOption('reversed');
    await row('DOC-1').waitFor();
    assert.equal(await row('DOC-2').count(),0);
    assert.equal(await row('DOC-1').locator('[data-action=acc-reverse]').count(),0);
    await status.selectOption('');
    await click(row('DOC-2'),'copy');
    assert.notEqual(await field('ref').inputValue(),'DOC-2');
    assert.equal(await field('account0').inputValue(),'519');
    await field('ref').fill('COPY');
    await draft();
    await confirm(row('COPY'),'delete');
    assert.equal((await state()).journalDrafts.length,0);
    await page.setViewportSize({width:375,height:820});
    await desk.locator('[data-journal-filter=text]').fill('DOC-٢');
    await row('DOC-2').waitFor();
    assert.equal(await row('DOC-1').count(),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await pick('DOC-2').check();
    const [download] = await Promise.all([page.waitForEvent('download'),batch.locator('[data-action=acc-export]').click()]);
    const csv = await readFile(await download.path(),'utf8');
    assert(csv.includes('DOC-2') && csv.includes('8.25'));
    for (const other of ['DOC-1','UNDO','COPY']) assert(!csv.includes(other));
  });

itemBrowserTest('تعبئة القيد من قالب ثم تحويل بند بعملة ثلاثية المنازل ومراجعة دفتر الشركة',
  'journal-fx',async fixture=>{
    const {page} = fixture;
    const {state,dialog,form,field,row,click,create,submit} = await journals(fixture,[
      {type:'journal_template',name:'قالب التكلفة',ref:'TMP',
        lines:[{account:'519',debit:'5'},{account:'111',credit:'5'}]},
      {type:'fx_account',ref:'WALLET',currency:'KWD',precision:3,fxName:'دينار'},
      {type:'fx_rate',ref:'QUOTE',currency:'KWD',purpose:'market',fxRate:'12.5'},
    ]);
    await create('COST',{journalTemplate:'TMP'});
    assert.equal(await field('account0').inputValue(),'519');
    assert.equal(await field('account1').inputValue(),'111');
    assert.equal(Number(await field('credit1').inputValue()),5);
    await field('note').fill('تكلفة يومية');
    const extra = form.locator('details.je-line-info').first();
    if (!(await extra.evaluate(el=>el.open))) await extra.locator('summary').click();
    await field('remark0').fill('فروق القياس');
    await field('rateRef0').selectOption('QUOTE');
    assert.equal(await field('debit0').getAttribute('step'),'0.001');
    await field('debit0').fill('1.203');
    await field('credit1').fill('15.04');
    assert.match(await form.locator('.acc-line-totals .good').innerText(),/0\.00/);
    await page.setViewportSize({width:390,height:844});
    assert(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    const posted = await submit();
    assert.equal(posted.event.lines[0].rateRef,'QUOTE');
    const ledger = await state();
    assert.equal(ledger.balances['111'],48496);
    assert.equal(ledger.fx.accounts.find(w=>w.ref==='WALLET').units,0);
    assert.deepEqual(ledger.journal.find(j=>j.ref==='COST').lines.map(l=>[l.account,l.debit,l.credit]),
      [['519',1504,0],['111',0,1504]]);
    await click(row('COST'),'print');
    const text = await dialog.locator('.acc-invoice').innerText();
    for (const term of ['COST','1.203','KWD','15.04','فروق القياس']) assert(text.includes(term),text);
    assert.doesNotMatch(text,/NaN|undefined|Infinity/);
  });

itemBrowserTest('القيود الآلية وقيد قديم بحساب نقدي مكرر يحتفظ برقم البند عند التصفية والمطابقة',
  'journal-lines',async fixture=>{
    const {state,desk,dialog,row,status,click,close,save} = await journals(fixture,[
      {type:'finance_book',ref:'MAIN',name:'الدفتر الرئيسي'},
      {type:'finance_book',ref:'OTHER',name:'الدفتر الإضافي'},
      {type:'journal',ref:'J-DUP',date,note:'إيداعان',book:'MAIN',lines:[
        {account:'111',debit:'3.50'},{account:'301',credit:'8.25'},{account:'111',debit:'4.75',book:'OTHER'},
      ]},
      {type:'clearance',ref:'FIRST',date,cashAccount:'111',transactionRef:'J-DUP',lineNo:1},
    ]);
    await status.selectOption('automatic');
    await row('START').waitFor();
    assert.equal(await row('START').locator('[data-action=acc-reverse]').count(),0);
    assert.equal(await row('J-DUP').count(),0);
    await status.selectOption('partial');
    const book = desk.locator('[data-acc-filter=book]');
    await book.selectOption('OTHER');
    const scoped = await row('J-DUP').innerText();
    assert.match(scoped,/4\.75/);
    assert.doesNotMatch(scoped,/3\.50|8\.25/);
    await book.selectOption('');
    await click(row('J-DUP'),'open');
    assert.equal(await dialog.locator('[data-action=acc-journals-cancel]').count(),0);
    const match = dialog.locator('[data-action=acc-clear]');
    assert.equal(await match.count(),1);
    assert.deepEqual(JSON.parse(await match.getAttribute('data-value')),['111','J-DUP',3]);
    await match.click();
    assert.equal(await dialog.locator('[name=allocatedAmount]').inputValue(),'4.75');
    await close();
    await status.selectOption('');
    await desk.locator('[data-action=acc-journals-quick]').click();
    const quick = dialog.locator('#acc-journals-quick');
    for (const [name,value] of Object.entries({ref:'FAST',date,amount:'6.25',note:'إدخال مبسط'}))
      await quick.locator('[name="'+name+'"]').fill(value);
    await quick.locator('[name=debitAccount]').selectOption('519');
    await quick.locator('[name=creditAccount]').selectOption('111');
    await save('submit',quick.locator('button[type=submit]'));
    await row('FAST').waitFor();
    const after = await state();
    assert.equal(after.balances['111'],50200);
    assert.deepEqual(after.clearances.map(c=>c.lineNo),[1]);
    await click(row('FAST'),'open');
    await dialog.locator('a[href^="/accounts/general-ledger"][href*="voucher=FAST"]').click();
    const movements = desk.locator('tbody tr').filter({has:fixture.page.locator('[data-action=detail][data-value=FAST]')});
    await movements.first().waitFor();
    assert.equal(await movements.count(),2);
    const lines = await movements.allInnerTexts();
    for (const line of lines) assert.match(line,/6\.25/);
    assert(lines.some(line=>line.includes('111') && line.includes('502.00')));
    assert(lines.some(line=>line.includes('519')));
    assert.equal(await desk.locator('[data-action=detail][data-value="J-DUP"]').count(),0);
  });

itemBrowserTest('شطب المتبقي من فاتورة مبيعات ثم عكس القيد مع بقاء المقبوضات والمخزون دون تغيير',
  'journal-write-off',async fixture=>{
    const party = 'عميل المزرعة';
    const item = {item:'F01',location:'MAIN'};
    const sale = {...item,type:'sale',product:'item',party,date:'2025-02-03',qty:'1'};
    const {state,dialog,form,field,row,click,create,submit,save} = await journals(fixture,[
      {...item,type:'purchase',ref:'PI',party:'مورد الحبوب',qty:'2',price:'5'},
      {...sale,ref:'SI',price:'30'},
      {...sale,ref:'LARGE',price:'26'},
      {type:'receive',ref:'REC',invoice:'SI',amount:'5',cashAccount:'111',date:'2025-02-05'},
    ],[{code:'595',group:'expense',name:'ديون معدومة'}]);
    const invoice = (s,ref='SI')=>s.invoices.find(i=>i.ref===ref);
    const lines = (s,ref)=>s.journal.find(j=>j.ref===ref).lines.map(l=>[l.account,l.debit,l.credit]);
    const before = await state();
    assert.equal(invoice(before).balance,2500);
    await create('LOSS',{voucherType:'write_off'});
    await field('jeSide').selectOption('ar');
    await field('jeThreshold').fill('25');
    await form.locator('[data-je-outstanding]').click();
    await form.locator('[data-je-invoice=SI]').check();
    assert.equal(await form.locator('[data-je-invoice]').count(),1);
    assert.equal(await field('jeOffset').locator('option[value="111"]').count(),0);
    await field('jeOffset').selectOption('595');
    await form.locator('[data-je-apply]').click();
    assert.equal(await field('reference0').inputValue(),'SI');
    assert.equal(await field('party0').inputValue(),party);
    for (const key of ['account0','reference0','credit0','debit1']) assert(await field(key).evaluate(el=>el.readOnly));
    assert.equal(Number(await field('credit0').inputValue()),25);
    assert.equal(Number(await field('debit1').inputValue()),25);
    assert.match(await form.locator('.je-preview .acc-invoice').innerText(),/ديون معدومة/);
    const posted = await submit();
    assert.equal(posted.event.writeOffSide,'ar');
    const written = await state();
    const bill = invoice(written);
    assert.deepEqual([bill.balance,bill.paid,bill.writtenOff,bill.writeOffRef],[0,500,2500,'LOSS']);
    assert.equal(invoice(written,'LARGE').balance,2600);
    assert.equal(written.balances['111'],before.balances['111']);
    assert.deepEqual(written.inventory,before.inventory);
    assert.deepEqual(lines(written,'LOSS'),[['112',0,2500],['595',2500,0]]);
    await click(row('LOSS'),'open');
    const voucher = await dialog.locator('.acc-invoice').innerText();
    for (const term of ['SI',party,'25.00','ديون معدومة']) assert(voucher.includes(term),voucher);
    await dialog.locator('[data-action=acc-reverse]').click();
    await dialog.locator('[name=ref]').fill('RESTORE');
    await dialog.locator('[name=note]').fill('إعادة فتح الرصيد');
    await save('reverse',dialog.locator('button[type=submit]'));
    const restored = await state();
    assert.deepEqual(lines(restored,'RESTORE'),[['112',2500,0],['595',0,2500]]);
    assert.deepEqual(restored.balances,before.balances);
    assert.deepEqual([invoice(restored).balance,invoice(restored).paid],[2500,500]);
    assert(!invoice(restored).writeOffRef);
    assert.equal(await row('LOSS').locator('[data-action=acc-reverse]').count(),0);
  });

itemBrowserTest('شطب فاتورة شراء أجنبية بعد سداد جزئي يحفظ الباقي بعملة المورد وفروق التقريب الدفترية',
  'journal-fx-write-off',async fixture=>{
    const {state,dialog,form,field,row,click,create,draft,submit} = await journals(fixture,[
      {type:'fx_account',ref:'KWD',currency:'KWD',precision:'3',fxName:'دينار'},
      {type:'fx_rate',ref:'Q',currency:'KWD',purpose:'market',fxRate:'12.5'},
      {type:'purchase',ref:'PO',item:'F01',location:'MAIN',qty:'5',price:'1.203',
        party:'مورد الحبوب',invoiceRateRef:'Q',taxRate:'15'},
      {type:'fx_rate',ref:'P',date:'2025-02-04',currency:'KWD',purpose:'market',fxRate:'13'},
      {type:'pay',ref:'C',date:'2025-02-04',invoice:'PO',amount:'0.501',settlementRateRef:'P',cashAccount:'111'},
    ]);
    const before=await state();
    await create('LOSS-KWD',{voucherType:'write_off'});
    await field('jeSide').selectOption('ap');
    await field('jeThreshold').fill('80.20');
    await form.locator('[data-je-outstanding]').click();
    assert.equal(await form.locator('[data-je-invoice]').count(),0);
    await field('jeThreshold').fill('80.21');
    await form.locator('[data-je-outstanding]').click();
    assert.match(await form.locator('[data-je-options]').innerText(),/6\.416 KWD/);
    await form.locator('[data-je-invoice=PO]').check();
    await form.locator('[data-je-apply]').click();
    assert.equal(await field('invoiceAmount0').inputValue(),'6.416');
    assert(await field('invoiceAmount0').evaluate(el=>el.readOnly));
    assert.equal(await field('debit0').inputValue(),'80.21');
    assert.match(await form.locator('.je-preview .acc-invoice').innerText(),/6\.416 KWD/);
    await draft();
    await click(row('LOSS-KWD'),'draft');
    assert.equal(await field('invoiceAmount0').inputValue(),'6.416');
    assert.equal(await field('credit1').inputValue(),'80.21');
    const posted=await submit();
    assert.equal(posted.event.lines[0].invoiceAmount,'6.416');
    const after=await state();
    const bill=after.invoices.find(i=>i.ref==='PO');
    assert.deepEqual([bill.balance,bill.foreign.balance,bill.writtenOff,bill.foreign.writtenOff],[0,0,8021,6416]);
    assert.equal(after.balances['111'],before.balances['111']);
    assert.deepEqual(after.fx,before.fx);
    await click(row('LOSS-KWD'),'open');
    const voucher=await dialog.locator('.acc-invoice').innerText();
    for (const text of ['6.416 KWD','80.21','12.5']) assert(voucher.includes(text),voucher);
  });

itemBrowserTest('استقطاع تلقائي بفئة مؤرخة ثم معاينة الصافي وإصدار شهادة الاستقطاع للقيد',
  'journal-withholding',async fixture=>{
    const {state,dialog,form,field,row,click,create,draft,submit} = await journals(fixture,[
      {type:'tax_template',ref:'WT',appliesTo:'pay',name:'استقطاع الخدمات',percent:'5',journalThreshold:'100'},
    ]);
    await create('WHT',{account0:'519',debit0:'80',account1:'111',credit1:'80'});
    await form.locator('.je-withholding summary').click();
    await field('jeTaxSide').selectOption('supplier');
    await field('party').fill('مورد الخدمات');
    await field('jeTaxTemplate').selectOption('WT');
    assert.equal(Number(await field('jeTaxRate').inputValue()),5);
    const summary = form.locator('[data-je-tax-summary]');
    assert.match(await summary.innerText(),/80\.00/);
    await field('jeIgnoreThreshold').check();
    assert.match(await summary.innerText(),/76\.00/);
    await form.locator('.je-preview summary').click();
    const text = await form.locator('.je-preview .acc-invoice').innerText();
    for (const term of ['WH1','4.00','76.00']) assert(text.includes(term),text);
    await draft();
    await click(row('WHT'),'draft');
    assert(await field('jeIgnoreThreshold').isChecked());
    assert.equal(Number(await field('credit1').inputValue()),80);
    await submit();
    const posted = await state();
    assert.equal(posted.balances.WH1,-400);
    assert.equal(posted.balances['111'],42400);
    await click(row('WHT'),'open');
    await dialog.locator('[data-action=acc-collections-certificate]').click();
    const certificate = await dialog.locator('.acc-invoice').innerText();
    for (const term of ['شهادة استقطاع','مورد الخدمات','WHT','4.00','76.00'])
      assert(certificate.includes(term),certificate);
  });

itemBrowserTest('إعداد تكرار شهري وإيقافه وتفويض مزرعة أخرى ثم التحقق من الزوج المرحل',
  'journal-recipient',async fixture=>{
    const {page,origin}=fixture;
    const other=await page.context().browser().newContext();
    try {
      const post=async (url,data)=>{
        const response=await other.request.post(origin+'/api/'+url,{headers:{Origin:origin},data});
        assert(response.ok(),await response.text());
        return response.json();
      };
      await post('register',{tenant:'journal-sender',username:'owner',name:'Sender',farmName:'Other',
        email:'sender@example.test',password:'Temporary-owner-123'});
      await post('settings?mode=demo',{start:'2025-01-01',name:'المرسل'});
      const {state,desk,dialog,row,click,create,submit,save}=await journals(fixture);
      await create('RENT',{account0:'519',debit0:'15',account1:'111',credit1:'15'});
      await submit();
      await click(row('RENT'),'open');
      await click(dialog,'repeat');
      const repeat=dialog.locator('#acc-journals-repeat');
      await repeat.locator('[name=start]').fill('2098-01-31');
      await repeat.locator('[name=lastDay]').selectOption('yes');
      const command=await save('repeat',repeat.locator('[type=submit]'));
      assert.equal(command.output,'save');
      assert.equal((await state()).journalAutomation.repeats[0].next,'2098-01-31');
      const dashboard=async ()=>{
        await desk.locator('.si-menu').filter({has:page.locator('[data-action=acc-journals-automation]')}).locator('summary').click();
        await click(desk,'automation');
      };
      await dashboard();
      await click(dialog,'pause');
      await save('repeat',dialog.locator('#acc-journals-pause button[type=submit]'));
      assert.equal((await state()).journalAutomation.repeats[0].enabled,false);
      await dashboard();
      await click(dialog,'grant');
      const grant=dialog.locator('#acc-journals-grant');
      await grant.locator('[name=sender]').fill('journal-sender');
      await grant.locator('[name=expires]').fill('2099-01-01');
      await grant.locator('[name=debit]').selectOption('519');
      await grant.locator('[name=credit]').selectOption('301');
      await grant.locator('[name=limit]').fill('45');
      await save('grant',grant.locator('[type=submit]'));
      const sender=await other.newPage();
      sender.setDefaultTimeout(12000);
      await sender.goto(origin+'/accounts/journal-entry?desk=professional&'+period,{waitUntil:'domcontentloaded'});
      await sender.locator('.je-desk [data-action=acc-journal]').click();
      const editor=sender.locator('#acc-journal');
      const control=name=>editor.locator('[name="'+name+'"]');
      await control('ref').fill('REMOTE');
      await control('voucherType').selectOption('intercompany');
      await control('otherCompany').selectOption('journal-recipient');
      await control('account0').selectOption('111');
      await control('debit0').fill('10');
      await control('account1').selectOption('301');
      await control('credit1').fill('10');
      await control('note').fill('تسوية');
      await editor.locator('button[type=submit]').click();
      await sender.locator('[data-journal-ref=REMOTE]').waitFor();
      const received=await state();
      const [link]=received.journalAutomation.pairs;
      assert.equal(link.otherRef,'REMOTE');
      assert.equal(link.equivalent,1000);
      assert.equal(received.journal.find(j=>j.ref===link.ref).lines[0].account,'519');
    } finally { await other.close(); }
  });

itemBrowserTest('معاينة فرق مخزون المواد وترحيله مرة واحدة في الجرد الدوري',
  'journal-periodic',async fixture=>{
    const {page,post} = fixture;
    const {state,desk,form,field,create,submit} = await journals(fixture);
    const {accountingSettings} = await state();
    await post('accounting/settings?mode=demo',{...accountingSettings,periodicFrom:'2025-02-01'});
    await post('event?mode=demo',{event:{type:'purchase',ref:'FEED',date:'2025-02-02',
      item:'F01',location:'MAIN',qty:'3',price:'4.25',party:'مورد الأعلاف'}});
    await page.reload({waitUntil:'domcontentloaded'});
    await desk.waitFor();
    assert.equal((await state()).balances['121'],0);
    await create('STOCK',{voucherType:'periodic',stockAccount:'121',differenceAccount:'519'});
    const calculate = form.locator('[data-je-periodic]');
    assert.match(await form.locator('[data-je-stock]').innerText(),/12\.75/);
    await calculate.click();
    assert.equal(await field('account0').inputValue(),'121');
    assert.equal(await field('debit0').inputValue(),'12.75');
    assert.equal(await field('credit1').inputValue(),'12.75');
    assert.equal(await field('credit1').isEditable(),false);
    const preview = await form.locator('.je-preview .acc-invoice').innerText();
    for (const term of ['121','519','12.75']) assert(preview.includes(term),preview);
    const request = await submit();
    assert.equal(request.event.stockAccount,'121');
    assert.equal(request.event.differenceAccount,'519');
    const posted = await state();
    assert.equal(posted.balances['121'],1275);
    assert.equal(posted.balances['519'],0);
    assert.equal(posted.report.stockValue,1275);
    await create('STOCK2',{voucherType:'periodic'});
    assert(await calculate.isDisabled());
  });

itemBrowserTest('احتساب قيد استبعاد أصل حتى منتصف الشهر مع تجميد الإهلاك وإتاحة الإلغاء',
  'journal-disposal',async fixture=>{
    const {state,form,field,row,dialog,click,create,submit}=await journals(fixture,[
      {type:'asset',ref:'BUY',date:'2025-01-01',code:'A',category:'equipment',name:'مضخة',
        amount:'590',residual:'0',lifeMonths:'2',readyNow:'yes',party:'مورد المعدات',barn:'H01'},
    ]);
    await create('SCRAP',{date:'2025-02-15',voucherType:'asset_disposal',asset:'A',lossAccount:'519'});
    await form.locator('[data-je-disposal]').click();
    await form.locator('.je-preview[open]').waitFor();
    const preview=await form.locator('.je-preview .acc-invoice').innerText();
    for (const value of ['139','519','133','460','130','590']) assert(preview.includes(value),preview);
    assert.equal(await field('debit0').isEditable(),false);
    const {event}=await submit();
    assert.equal(event.assetVersion,'BUY');
    assert.equal((await state()).assets[0].disposed.ref,'SCRAP');
    await click(row('SCRAP'),'open');
    assert.equal(await dialog.locator('[data-action="acc-reverse"]').count(),0);
    assert(await dialog.locator('[data-action="acc-journals-cancel"]').isVisible());
  });
