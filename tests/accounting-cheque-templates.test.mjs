import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, tenant, day, due, period, statePath } from './fixtures/bank-wallet.mjs';
import { standardCheque } from '../public/cheque-layout.js';

const endpoint = 'accounting/cheque-template?mode=demo';
const layout = { name:'Bank A', note:'Original', width:175, height:80, dateLeft:10, dateTop:10,
  payeeLeft:65, payeeTop:26, amountLeft:10, amountTop:27 };
const edit = { ...layout, note:'Revised', paper:'A4', offsetTop:50, dateLeft:12.5 };

test('قوالب الشيكات تحفظ النسخ وتنشر تنسيق سند الصرف دون تغيير دفتر الأستاذ أو المطبوعات السابقة', async t => {
  const { api, owner, other, worker, state, add, undo, configure, post } = await setup(t);
  configure();
  const credentials = { username:'finance', password:'Temporary-finance-123' };
  await api(owner, 'users', { ...credentials, role:'accountant', name:'محاسب' }, 201);
  const accountant = await api('', 'login', { tenant, ...credentials });
  await add('capital', 'OPEN', { amount:'1000' });
  await add('bank_profile', 'BANK', { cashAccount:'111', name:'Bank', accountType:'Current', accountTail:'0017' });
  await add('open_due', 'AP', { date:period.from, direction:'ap', party:'Supplier', amount:'50' });
  for (const n of [1,2,3,4]) await add('pay', 'P'+n, { invoice:'AP', amount:'2', cashAccount:'111' });
  await add('cheque_template', 'T', { ...layout, hasPrintFormat:true, printFormatCreation:'forged', format:{ id:'forged' } });
  const issue = n => add('cheque_issue', 'C'+n, { paymentRef:'P'+n, templateRef:'T', payee:'Supplier',
    chequeNo:String(n), chequeDate:due, printTemplate:{ ...layout, name:'forged' } });
  const save = (version, template=edit) => ({ action:'save', ref:'T', version, template });
  const publish = version => ({ action:'publish', ref:'T', version });
  const original = await state();
  const initial = { ref:'T', date:day, ...layout };
  assert.deepEqual(original.chequeTemplates, [{ ref:'T', version:0, dirty:true, template:initial }]);
  await issue(1);

  await t.test('تقييد الصلاحيات والمزرعة والوضع والمرجع وإهمال بيانات المعاينة', async () => {
    assert.equal((await api(worker, statePath)).chequeTemplates, undefined);
    await api(worker, endpoint, save(0), 403);
    await api(accountant, endpoint, publish(0), 403);
    await api(other, endpoint, save(0), 400);
    await post(endpoint.replace('demo','live'), publish(0), 400);
    for (const body of [save('0'), save(0, { ...edit, ref:'T2' }), save(0, { ...edit, date:due }),
      save(0, { ...edit, dateLeft:9999 }), { ...publish(0), ref:'BANK' }, { ...publish(0), template:edit },
      { ...publish(0), format:{ id:'forged' } }, { ...publish(0), action:'replace' }])
      await post(endpoint, body, 400);
    const draft = await api(accountant, endpoint, save(0, { ...edit, html:'<script>', scannedCheque:'scan-data',
      accountNumber:'private-data', format:{ id:'forged' } }), 201);
    assert.deepEqual(draft, { ref:'T', version:1, dirty:true, template:{ ...initial, ...edit } });
    await post(endpoint, save(0), 409);
    await post(endpoint, publish(0), 409);
    assert.deepEqual((await state()).chequeTemplates, [draft]);
    await issue(2);
  });

  await t.test('يحفظ النشر هوية التنسيق وتاريخ إنشائه ويجمّد التنسيق عند إصدار كل شيك', async () => {
    const first = await post(endpoint, publish(1));
    assert.equal(first.dirty, false);
    assert.equal(first.version, 2);
    assert.ok(first.format.id);
    assert.ok(Date.parse(first.format.creation));
    assert.equal(first.format.creation, first.format.modified);
    assert.deepEqual(first.format.template, { ...initial, ...edit });
    const next = { ...edit, name:'Bank B', dateLeft:15 };
    const draft = await post(endpoint, save(2, next));
    assert.ok(draft.dirty);
    assert.deepEqual(draft.format, first.format);
    await issue(3);
    const updated = await post(endpoint, publish(3));
    assert.equal(updated.format.id, first.format.id);
    assert.equal(updated.format.creation, first.format.creation);
    assert.ok(updated.format.modified >= first.format.modified);
    assert.deepEqual(updated.format.template, { ...initial, ...next });
    assert.equal(updated.dirty, false);
    assert.equal((await issue(3)).alreadySaved, true);
    await issue(4);
    await undo('T', 400);
    const current = await state();
    assert.deepEqual(current.journal, original.journal);
    assert.deepEqual(current.banking.templates, original.banking.templates);
    assert.deepEqual(current.banking.cheques.map(cheque => cheque.printTemplate),
      [undefined, first.format.template, first.format.template, updated.format.template]);
    assert.deepEqual(current.chequeTemplates, [updated]);
    const backup = await api(owner, 'backup?mode=demo');
    const row = backup.bankReview.find(row => row.kind === 'chequeTemplate' && row.code === 'T');
    assert.deepEqual(JSON.parse(row.payload).format, updated.format);
    assert.doesNotMatch(JSON.stringify(backup), /forged|scan-data|private-data|<script>/);
    assert.ok(backup.audit.some(row => row.actor === 'finance' && row.detail.includes('chequeTemplate · save')));
    assert.ok(backup.audit.some(row => row.actor === 'owner' && row.detail.includes('chequeTemplate · publish')));
  });

  await t.test('يرفض تعارض أسماء التنسيقات ويستبعد القوالب الملغاة من النشر', async () => {
    await add('cheque_template', 'OTHER', { ...layout, name:'bank   B' });
    const command = { ...publish(0), ref:'OTHER' };
    await post(endpoint, command, 400);
    const compact = { ...standardCheque, name:'Bank A', note:'Compact' };
    await post(endpoint, { ...save(0, compact), ref:'OTHER' });
    const created = await post(endpoint, { ...command, version:1 });
    assert.deepEqual(created.format.template, { ref:'OTHER', date:day, ...compact });
    assert.notEqual(created.format.id, (await state()).chequeTemplates.find(row => row.ref === 'T').format.id);
    await undo('OTHER');
    assert.deepEqual((await state()).chequeTemplates.map(row => row.ref), ['T']);
    await post(endpoint, { ...command, version:2 }, 400);
    await post(endpoint, { ...save(2), ref:'OTHER' }, 400);
    await add('cheque_template', 'NEW', layout);
    const replacement = await post(endpoint, { ...command, ref:'NEW' });
    assert.notEqual(replacement.format.id, created.format.id);
    assert.equal(replacement.version, 1);
  });
});
