import { baseCurrency, moneyScale } from '../../../../public/base-currency.js';
import { invoiceCutoff } from '../parties/statements.js';
import { automaticBankAllocations, automaticMatches, bankCandidateIndex, cashIndex, walletIndex } from '../../../../public/bank-fx.js';
import { bankRemaining, lineLabel, openDistribution } from './distribution.js';
import { localAccounts, openLocalStatement, removeLocalRow, captureStatement } from './local-statement.js';
import { capture as captureDistribution } from './distribution.js';

export function capture(form) {
  return form.id === 'acc-feed-statement' ? captureStatement(form) : captureDistribution(form);
}

// A wallet reference can be identical to the code of a base-currency cash ledger.
const sourceKey = c => c.fxAccount ? 'fx:' + c.fxAccount : c.cashAccount;
const streamKey = c => (c.manual ? 'local:' : '') + sourceKey(c);
const filters = c => c.fxAccount ? {fxAccount:c.fxAccount} : {account:c.cashAccount};
const matches = (c,row) => c && streamKey(c) === streamKey(row) &&
  (!c.fxAccount || (row.currency === c.currency && row.precision === c.precision));
// Old schedules can outlive a base-currency change on unused books.
const scheduleMatches = (c,s) => matches(c,s) && baseCurrency(c) === baseCurrency(s);

function activeConnections(state) {
  const accounts = new Set(state.chartOfAccounts.filter(a => a.cash && !a.isGroup).map(a => a.code));
  const wallets = new Map((state.fx?.accounts ?? []).map(a => [a.ref,a]));
  const result = [];
  for (const c of state.bankFeed?.connections ?? []) {
    if (c.sandbox !== (state.mode === 'demo') || baseCurrency(c) !== baseCurrency(state)) continue;
    if (c.fxAccount) {
      const wallet = wallets.get(c.fxAccount);
      if (!wallet || wallet.currency !== c.currency || wallet.precision !== c.precision || c.cashAccount) continue;
      result.push({...c, label:[wallet.currency,wallet.fxName,wallet.ref].join(' · '), start:wallet.date});
    } else if (accounts.has(c.cashAccount)) {
      result.push({...c, label:c.cashAccount + ' · ' + state.accounts[c.cashAccount][0]});
    }
  }
  return result;
}

function environment(tr, c) {
  if (c.manual) return tr('كشف البنك المحلي');
  return (c.provider === 'lean' ? 'Lean KSA' : 'Plaid') + ' · ' +
    (c.sandbox ? tr('بيئة الاختبار') : tr('بيئة الإنتاج'));
}

function matchingOptions({tr,E},c,afterSync,settings) {
  const checkbox = (name,label,checked) => '<label class="checkbox-row"><input type="checkbox" name="'+name+'"' +
    (checked ? ' checked' : '') + '> ' + E(label) + '</label>';
  const exact = afterSync && c.fxAccount
    ? checkbox('autoMatch',tr('مطابقة الحركات تلقائيًا بعد المزامنة'),settings?.autoMatch) : '';
  const label = afterSync && !c.fxAccount ? tr('المطابقة التلقائية الكاملة والجزئية بعد المزامنة') :
    tr('المطابقة الجزئية التلقائية');
  return exact + checkbox('autoPartial',label,settings?.autoPartial) +
    '<p class="caption">' + E(tr('للمطابقة الجزئية التلقائية، يجب أن يذكر البيان مرجع سند أو رقم شيك بوضوح. تبقى الحالات الملتبسة للمراجعة.')) + '</p>';
}

function linkMatchingOptions(action) {
  const fields = globalThis.document?.getElementById(action)?.elements;
  if (!fields?.autoMatch || !fields.autoPartial) return;
  fields.autoPartial.onchange = () => { if (fields.autoPartial.checked) fields.autoMatch.checked = true; };
  fields.autoMatch.onchange = () => { if (!fields.autoMatch.checked) fields.autoPartial.checked = false; };
}

function available(state, rows) {
  const wallets = rows.some(r => r.fxAccount) ? walletIndex(state) : null;
  const cash = rows.some(r => !r.fxAccount) ? cashIndex(state) : null;
  return row => row.fxAccount ? wallets(row) : cash(row);
}

function period(ctx, c) {
  const from = [ctx.month + '-01',ctx.state.start,c.start ?? ''].sort().at(-1);
  return {from,to:invoiceCutoff(ctx)};
}

function amount(ctx, row) {
  const n = Math.abs(row.amount);
  return row.fxAccount ? '<bdi class="num" dir="ltr">' +
    ctx.E(ctx.F(n / 10 ** row.precision,row.precision)) + ' ' + ctx.E(row.currency) + '</bdi>' : ctx.M(n);
}

// Preview the current statement only. The request sends the policy and
// dates, never client-selected matches. The server plans again under lock.
function attachPreview(ctx,c,form) {
  if (!form) return;
  const {state,tr,E} = ctx;
  const preview = form.querySelector('[data-auto-preview]');
  const rows = state.bankFeed.rows.filter(r=>matches(c,r) && bankRemaining(r));
  function update() {
    const {from,to,autoPartial} = form.elements;
    if (!from.validity.valid || !to.validity.valid || from.value>to.value) {
      preview.replaceChildren();
      return;
    }
    const periodRows = rows.filter(r=>r.date>=from.value && r.date<=to.value);
    const plan = autoPartial?.checked ? automaticBankAllocations(state,periodRows) : automaticMatches(state,periodRows);
    const left = new Map();
    const details = plan.map(({row,movement,allocatedAmount=Math.abs(row.amount)})=>{
      left.set(row,(left.get(row) ?? bankRemaining(row))-allocatedAmount);
      return '<li>'+E(row.date)+' · '+E(row.description || row.id.slice(-8))+' · <strong>'+
        E(lineLabel(tr,movement.ref,movement.lineNo))+'</strong> · '+ amount(ctx,{...row,amount:allocatedAmount})+'</li>';
    });
    const matched = [...left.values()].filter(n=>n===0).length;
    preview.innerHTML = '<div class="acc-line-totals"><strong>'+E(tr('معاينة المطابقة'))+'</strong>'+
      '<span>'+E(tr('الحركات المطابقة'))+' · '+matched+'</span><span>'+E(tr('مطابقة جزئية'))+' · '+
      (left.size-matched)+'</span><span>'+E(tr('قيد المطابقة'))+' · '+(periodRows.length-matched)+'</span></div>'+
      (details.length ? '<details><summary>'+E(tr('تفاصيل المطابقة'))+' ('+details.length+')</summary><ol>'+
        details.join('')+'</ol></details>' : '') +
      '<p class="caption">'+E(tr('هذه معاينة للحركات المعروضة. يعيد النظام فحص الأرصدة المتاحة عند الاعتماد.'))+'</p>';
  }
  form.addEventListener('change',update);
  form.addEventListener('draft-restored',update);
  update();
}

function schedulePanel(ctx,connections) {
  const {state,tr,E,panel,table,btn,pill} = ctx;
  const schedules = state.bankFeed?.schedules ?? [];
  const byId = new Map(connections.map(c=>[c.id,c]));
  const rows = [];
  const stamp = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Riyadh',year:'numeric',
    month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const timestamp = value => '<bdi dir="ltr">' + E(stamp.format(new Date(value))) + '</bdi>';
  const stop = s => btn(tr('إيقاف'),'acc-feed-disable',s.connectionId,'small danger');
  for (const s of schedules) {
    if (!s.enabled || scheduleMatches(byId.get(s.connectionId),s)) continue;
    const name = [s.currency ?? baseCurrency(s),s.fxAccount ?? s.cashAccount,environment(tr,s)].filter(Boolean).join(' · ');
    rows.push([E(name),pill(tr('الربط غير متاح'),'closed'),s.lastSuccess ? timestamp(s.lastSuccess) : '—',stop(s)]);
    byId.delete(s.connectionId);
  }
  for (const c of byId.values()) {
    const s = schedules.find(item=>item.connectionId===c.id && scheduleMatches(c,item));
    let frequency = pill(tr('متوقف'),'neutral');
    let last = '—';
    if (s?.enabled) {
      frequency = '<bdi dir="ltr">' + E(s.time) + '</bdi> · ' + E(tr('عدد الأيام')) + ' ' + E(s.lookback);
      if (s.autoPartial) frequency += '<br>' + pill(tr('المطابقة الجزئية التلقائية'),'active');
      else if (s.autoMatch) frequency += '<br>' + pill(tr('مطابقة تلقائية'),'active');
    }
    if (s?.lastSuccess) {
      last = timestamp(s.lastSuccess) + '<br><small>' + E(tr('الحركات الجديدة')) + ' ' + E(s.lastCount) +
        (s.lastRemaining !== undefined ? ' · ' + E(tr('الحركات المطابقة')) + ' ' + E(s.lastMatched) +
          (s.lastPartial !== undefined ? ' · ' + E(tr('مطابقة جزئية')) + ' ' + E(s.lastPartial) : '') +
          ' · ' + E(tr('قيد المطابقة')) + ' ' + E(s.lastRemaining) : '') + '</small>';
    }
    if (s?.failed && s.enabled) last += '<br>' + pill(tr('تعذّرت المزامنة'),'closed') +
      '<br><small>' + E(tr('إعادة المحاولة')) + ' ' + timestamp(s.retryAt) + '</small>';
    const configure = btn(s?.enabled ? tr('تعديل') : tr('جدولة المزامنة'),'acc-feed-schedule',c.id,'small');
    rows.push([E(c.label),frequency,last,'<div class="actions">' + configure + (s?.enabled ? stop(s) : '') + '</div>']);
  }
  if (!rows.length) return '';
  return panel(tr('المزامنة البنكية اليومية'),tr('المواعيد بتوقيت الرياض. تُستثنى الفترات المقفلة من المزامنة المجدولة.'),
    table([tr('الحساب'),tr('وقت المزامنة'),tr('آخر مزامنة ناجحة'), ''],rows));
}

export function render(ctx, exporting) {
  const { tr, state, view, params, E, panel, table, csv, btn, link, pill } = ctx;
  const connections = activeConnections(state);
  const local = localAccounts(ctx);
  const key = params.get('fxAccount') ? 'fx:' + params.get('fxAccount') : params.get('account');
  const sources = [...connections,...local];
  const selected = sources.find(c => sourceKey(c) === key);
  const shown = new Map(sources.filter(c=>!selected || sourceKey(c)===key).map(c => [streamKey(c),c]));
  const entries = (state.bankFeed?.rows ?? []).filter(row => row.date.startsWith(ctx.month + '-'));
  const rows = entries.filter(r => matches(shown.get(streamKey(r)),r)).sort((a,b) => b.date.localeCompare(a.date));
  const hasWallet = rows.some(r => r.fxAccount) || connections.some(c => c.fxAccount && shown.has(streamKey(c)));
  const heads = [tr('التاريخ'), tr('الحساب'), tr('البيان'), tr('قبض'), tr('دفع'), tr('مرجع المطابقة')];
  const clearances = new Map((state.fx?.movements ?? []).filter(m => m.clearance).map(m => [m.clearance.ref,m]));
  const cash = new Map((state.clearances ?? []).map(c => [c.ref,c]));
  const clearedOn = r => clearances.get(r.clearanceRef)?.clearance.date ?? r.date;
  if (exporting) {
    const distributed = rows.some(r => r.allocations?.length);
    const numbered = distributed || rows.some(r => cash.get(r.clearanceRef)?.lineNo);
    if (numbered) heads.push(tr('مرجع الحركة'),tr('رقم البند'));
    if (hasWallet) heads.push(tr('رمز العملة'),tr('تاريخ المطابقة'));
    if (distributed) heads.push(tr('معرّف الحركة البنكية'),tr('مبلغ المطابقة'),tr('متبقي الحركة'));
    return csv(view,heads,rows.flatMap(r => {
      const scale = r.fxAccount ? 10 ** r.precision : moneyScale(state);
      const parts = r.allocations?.length ? r.allocations : [null];
      // One row per allocation, with bank totals only on the first row.
      return parts.map((part,i) => {
        const ref = part?.ref ?? r.clearanceRef;
        const match = part ?? cash.get(ref);
        return [r.date,shown.get(streamKey(r)).label,r.description,
          i ? '' : Math.max(r.amount,0)/scale, i ? '' : Math.max(-r.amount,0)/scale,ref || '',
          ...(numbered ? [match?.transactionRef ?? clearances.get(ref)?.ref ?? '',match?.lineNo ?? ''] : []),
          ...(hasWallet ? [r.currency ?? baseCurrency(state),ref ? part?.date ?? clearedOn(r) : ''] : []),
          ...(distributed ? [r.id,(part?.allocatedAmount ?? (ref ? Math.abs(r.amount) : 0))/scale,
            i ? '' : bankRemaining(r)/scale] : [])];
      });
    }));
  }
  const setup = connections.length ? tr('الحسابات المرتبطة') : tr('كشف البنك المحلي');
  const scheduled = schedulePanel(ctx,connections);
  const help = !connections.length || hasWallet || baseCurrency(state) !== 'SAR'
    ? tr('تظهر الحركات بعملة الحساب. تربط المطابقة حركة البنك بالسند المسجل دون إنشاء سند أو تحويل أموال.')
    : tr('تُقرأ الحركات النهائية بالريال السعودي فقط. لا يُنشئ الربط سندات ولا ينفّذ تحويلات.');
  const closed = state.closedThrough || '';
  const create = local.length && ctx.month && invoiceCutoff(ctx) > closed && invoiceCutoff(ctx) >= ctx.month+'-01'
    ? btn(tr('إضافة حركات كشف البنك'),'acc-feed-statement',selected ? key : '','small primary','plus') : '';
  if (!connections.length && !entries.length) {
    return panel(setup,help,
      '<div class="callout">' + E(tr('لا يوجد ربط صالح لهذا الوضع.')) + '</div><p>' +
      E(tr('فعّل صلاحية قراءة الحركات لدى مزوّد البنك، ثم اضبط ربط المزرعة والحساب النقدي على الخادم. لا تُدخل مفاتيح البنك هنا.')) +
      '</p><p class="caption">' + E(state.mode === 'demo' ? tr('يستخدم التدريب حسابات الاختبار فقط.') :
        tr('يتطلب التشغيل الفعلي حسابًا مفوّضًا في بيئة الإنتاج.')) + '</p>',
      create + link('bank-accounts',tr('الحسابات البنكية والصناديق'),{},'btn small') +
      link('currencies',tr('حسابات العملات الأجنبية')+' · CSV',{},'btn small') +
      link('bank-reconciliation',tr('استيراد كشف البنك'),{},'btn small')) + scheduled;
  }
  const streams = sources.filter(c=>!c.manual || entries.some(r=>matches(c,r)));
  const accounts = !streams.length ? '' : table([tr('الحساب'),tr('المصدر'),tr('الحركات'),tr('قيد المطابقة'),''],
    streams.map(c => {
      const {from,to} = period(ctx,c);
      const code = streamKey(c);
      const data = entries.filter(r => matches(c,r));
      const pending = data.filter(r => bankRemaining(r));
      const auto = pending.some(r => r.date > closed && r.date >= from && r.date <= to);
      const actions = from <= to && (!c.manual || auto) ? '<div class="actions">' +
        (c.manual ? '' : btn(tr('مزامنة الحركات'),'acc-feed-sync',code,'small primary')) +
        (auto ? btn(tr('مطابقة تلقائية'),'acc-feed-auto',code,'small') : '') + '</div>' : '—';
      return [link(view,c.label,filters(c)),E(environment(tr,c)),E(data.length),E(pending.length),actions];
    }));
  const candidates = available(state,rows);
  const partial = bankCandidateIndex(state);
  const list = table(heads, rows.map(r => {
    let action = '';
    if (r.allocations?.length) {
      const left = bankRemaining(r);
      action = (left ? pill(tr('مطابقة جزئية'),'open') : pill(tr('تمت المطابقة'),'closed')) +
        ' · ' + E(tr('متبقي الحركة')) + ' ' + amount(ctx,{...r,amount:left}) +
        r.allocations.map(p => '<div class="actions">' + btn(p.ref,'detail',p.ref,'small ghost') +
          '<small>' + E(lineLabel(tr,p.transactionRef,p.lineNo)) + ' · ' + amount(ctx,{...r,amount:p.allocatedAmount}) + '</small>' +
          (p.date > closed ? btn(tr('إلغاء المطابقة'),'void',p.ref,'small danger') : '') + '</div>').join('');
    } else if (r.clearanceRef) {
      const date = clearedOn(r);
      const match = cash.get(r.clearanceRef);
      action = '<div class="actions">' + btn(r.clearanceRef,'detail',r.clearanceRef,'small ghost') +
        (match?.lineNo ? '<small>' + E(lineLabel(tr,match.transactionRef,match.lineNo)) + '</small>' : '') +
        '<small>' + E(date) + '</small>' + (date > closed ?
          btn(tr('إلغاء المطابقة'),'void',r.clearanceRef,'small danger') : '') + '</div>';
    }
    if (bankRemaining(r)) {
      if (r.date <= closed) action += pill(tr('فترة مقفلة'),'closed');
      else if (partial(r).length) {
        action += '<div class="actions">' +
          (!r.manual && candidates(r).length ? btn(tr('مراجعة المطابقة'),'acc-feed-match',r.id,'small') : '') +
          btn(tr('توزيع المطابقة'),'acc-feed-allocate',r.id,'small') + '</div>';
      } else action += pill(tr('لا يوجد سند مطابق'),'neutral');
    }
    if (r.manual && r.date > closed && !r.allocatedAmount && !r.clearanceRef)
      action += btn(tr('إزالة'),'acc-feed-remove',r.id,'small danger');
    return [E(r.date), E(shown.get(streamKey(r)).label), E(r.description || '—'),
      r.amount > 0 ? amount(ctx,r) : '—', r.amount < 0 ? amount(ctx,r) : '—', action];
  }), {empty:tr('لا توجد حركات في الفترة'),hint:tr('زامن الحساب أو اختر شهرًا آخر.')});
  const tools = (selected?.fxAccount ? link('currency-ledger',tr('دفتر العملات'),filters(selected),'btn small') :
    link('bank-reconciliation',tr('التسوية البنكية'),selected ? filters(selected) : {},'btn small')) +
    link('bank-clearance-summary',tr('ملخص المطابقة البنكية'),{},'btn small');
  return panel(setup,help,accounts,create+tools) + scheduled + panel(selected ? selected.label : tr('حركات البنك المستوردة'),
    tr('قارن التاريخ والبيان قبل اعتماد السند. لا يتغير رصيد الحساب عند المطابقة.'),list,
    selected ? link(view,tr('جميع الحسابات'),{},'btn small') : '');
}

export function open(ctx, action, source) {
  const {state,tr,E,dialog,formHTML,tf,sf,df,nf,newRef} = ctx;
  if (action === 'acc-feed-statement') return openLocalStatement(ctx,source);
  if (action === 'acc-feed-schedule' || action === 'acc-feed-disable') {
    const attrs = 'data-bank-connection="' + E(source) + '"';
    const schedule = state.bankFeed.schedules?.find(s=>s.connectionId===source);
    if (action === 'acc-feed-disable') {
      if (!schedule?.enabled) return;
      const label = [schedule.currency ?? baseCurrency(schedule),schedule.fxAccount ?? schedule.cashAccount,environment(tr,schedule)].filter(Boolean);
      const note = tr('يتوقف جلب الكشف اليومي لهذا الحساب وتبقى الحركات المستوردة والمطابقات السابقة محفوظة.');
      dialog(tr('إيقاف المزامنة اليومية'),label.join(' · '),
        formHTML(action,[],'<p class="callout">' + E(note) + '</p>',attrs));
      return;
    }
    const c = activeConnections(state).find(item=>item.id===source);
    if (!c || (schedule?.enabled && !scheduleMatches(c,schedule))) return;
    const s = schedule && scheduleMatches(c,schedule) ? schedule : null;
    const account = c.fxAccount ? tf('fxAccount',tr('حساب العملة'),c.fxAccount) :
      tf('cashAccount',tr('حساب نقدي'),c.cashAccount);
    const fields = [{...account,readOnly:true,full:true},
      {...tf('time',tr('وقت المزامنة بتوقيت الرياض'),s?.time ?? '06:00'),type:'time'},
      {...nf('lookback',tr('عدد الأيام'),s?.lookback ?? 7,'1',1),max:31}];
    let extra = '<p class="callout">' + E(tr('يُجلب الكشف يوميًا عن آخر 1 إلى 31 يومًا بما فيها يوم المزامنة، دون تكرار الحركات.')) + '</p>';
    extra += matchingOptions(ctx,c,true,s);
    dialog(tr('جدولة المزامنة'),c.label + ' · ' + environment(tr,c),formHTML(action,fields,extra,attrs));
    linkMatchingOptions(action);
    return;
  }
  const sync = action === 'acc-feed-sync', auto = action === 'acc-feed-auto';
  const row = sync || auto ? null : state.bankFeed.rows.find(r => r.id === source && !r.clearanceRef);
  const manual = row?.manual || (auto && source?.startsWith('local:'));
  const c = (manual ? localAccounts(ctx) : activeConnections(state))
    .find(item => row ? matches(item,row) : streamKey(item) === source);
  if (!c) return;
  const title = environment(tr,c);
  const field = c.fxAccount ? tf('fxAccount',tr('حساب العملة'),c.fxAccount) :
    tf('cashAccount',tr('حساب نقدي'),c.cashAccount);
  const fields = [{...field,readOnly:true}];
  const {from,to} = period(ctx,c);
  if (sync || auto) {
    if (from > to || (auto && to <= state.closedThrough)) return;
    fields.push({...df('from',tr('من تاريخ'),from), min:from, max:to},
      {...df('to',tr('إلى تاريخ'),to), min:from, max:to});
    const note = auto ? tr('تُراجع الحركات المستوردة للفترة المحددة دون الاتصال بالبنك.') :
      tr('يُطلب آخر كشف متاح لدى المزوّد ضمن الفترة المحددة. أعد المزامنة بعد تحديث البنك.');
    let extra = '<p class="callout">' + E(c.label) + ' · ' + E(note) + '</p>';
    if (to > (state.closedThrough || '')) extra += matchingOptions(ctx,c,sync,{autoMatch:true});
    if (auto) extra += '<div data-auto-preview aria-live="polite"></div>';
    dialog(auto ? tr('مطابقة تلقائية') : tr('مزامنة الحركات'),title,
      formHTML(action,fields,extra,c.manual ? 'data-manual="1"' : ''));
    if (auto) attachPreview(ctx,c,globalThis.document?.getElementById(action));
    else linkMatchingOptions(action);
    return;
  }
  if (!row || row.date <= state.closedThrough || row.date < from || row.date > to) return;
  if (action === 'acc-feed-remove' && row.manual && !row.allocatedAmount) return removeLocalRow(ctx,c,row);
  if (action === 'acc-feed-allocate') {
    const partial = bankCandidateIndex(state);
    if (!partial(row).length) return;
    const rows = state.bankFeed.rows.filter(r => matches(c,r) && r.date >= from && r.date <= to &&
      Math.sign(r.amount) === Math.sign(row.amount) && partial(r).length);
    return openDistribution(ctx,c,row,rows,partial);
  }
  if (action !== 'acc-feed-match' || row.manual) return;
  const candidates = available(state,[row])(row);
  if (!candidates.length) return;
  // Encode every option in a mixed list so a user reference cannot collide
  // with the serialized identity of a different journal line.
  const numbered = candidates.some(m => m.lineNo);
  const options = candidates.map(m => [
    numbered ? JSON.stringify(m.lineNo ? [m.ref,m.lineNo] : [m.ref]) : m.ref,
    [m.date,lineLabel(tr,m.ref,m.lineNo),m.book,m.desc].filter(Boolean).join(' · '),
  ]);
  fields.push(tf('ref',tr('مرجع المطابقة'),newRef('BANK')),
    {...sf('transactionRef',tr('مرجع الحركة'),options), full:true});
  const summary = '<div class="callout">' + E(c.label) + ' · ' + E(row.date) + ' · ' +
    E(row.amount > 0 ? tr('قبض') : tr('دفع')) + ' ' + amount(ctx,row) + '<br>' + E(row.description || '—') + '</div>';
  const attrs = 'data-bank-row="' + E(row.id) + '"' + (numbered ? ' data-bank-lines="1"' : '');
  dialog(tr('مراجعة المطابقة'),title,formHTML(action,fields,summary,attrs));
}

export { bankRequest as payload } from '../../_api/banking.js';

export { feedMenu as menu } from '../extension-menus.js';
