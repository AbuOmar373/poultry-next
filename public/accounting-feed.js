import { bankMovements } from './accounting-books.js';
import { invoiceCutoff } from './accounting-parties.js';
import { fxCandidates, walletIndex } from './bank-fx.js';

export function menu(tr) {
  return [tr('الربط البنكي المباشر'), 'wallet', {
    'bank-feed': tr('مزامنة الحركات البنكية ومطابقتها'),
  }];
}

// A wallet reference can be identical to the code of a SAR cash ledger.
const sourceKey = c => c.fxAccount ? 'fx:' + c.fxAccount : c.cashAccount;
const filters = c => c.fxAccount ? {fxAccount:c.fxAccount} : {account:c.cashAccount};
const matches = (c,row) => c && sourceKey(c) === sourceKey(row) &&
  (!c.fxAccount || (row.currency === c.currency && row.precision === c.precision));

function activeConnections(state) {
  const accounts = new Set(state.chartOfAccounts.filter(a => a.cash && !a.isGroup).map(a => a.code));
  const wallets = new Map((state.fx?.accounts ?? []).map(a => [a.ref,a]));
  const result = [];
  for (const c of state.bankFeed?.connections ?? []) {
    if (c.sandbox !== (state.mode === 'demo')) continue;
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
  return (c.provider === 'lean' ? 'Lean KSA' : 'Plaid') + ' · ' +
    (c.sandbox ? tr('بيئة الاختبار') : tr('بيئة الإنتاج'));
}

function available(state, rows) {
  const wallets = rows.some(r => r.fxAccount) ? walletIndex(state) : null;
  const byAmount = new Map();
  for (const movement of rows.some(r => !r.fxAccount) ? bankMovements(state) : []) {
    if (movement.clearance) continue;
    const key = movement.account + ':' + (movement.debit - movement.credit);
    if (!byAmount.has(key)) byAmount.set(key, []);
    byAmount.get(key).push(movement);
  }
  return row => row.fxAccount ? wallets(row) :
    (byAmount.get(row.cashAccount + ':' + row.amount) || []).filter(m => m.date <= row.date);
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
    if (!s.enabled || matches(byId.get(s.connectionId),s)) continue;
    const name = [s.currency,s.fxAccount ?? s.cashAccount,environment(tr,s)].filter(Boolean).join(' · ');
    rows.push([E(name),pill(tr('الربط غير متاح'),'closed'),s.lastSuccess ? timestamp(s.lastSuccess) : '—',stop(s)]);
    byId.delete(s.connectionId);
  }
  for (const c of byId.values()) {
    const s = schedules.find(item=>item.connectionId===c.id && matches(c,item));
    let frequency = pill(tr('متوقف'),'neutral');
    let last = '—';
    if (s?.enabled) {
      frequency = '<bdi dir="ltr">' + E(s.time) + '</bdi> · ' + E(tr('عدد الأيام')) + ' ' + E(s.lookback);
      if (s.autoMatch) frequency += '<br>' + pill(tr('مطابقة تلقائية'),'active');
    }
    if (s?.lastSuccess) {
      last = timestamp(s.lastSuccess) + '<br><small>' + E(tr('الحركات الجديدة')) + ' ' + E(s.lastCount) +
        (s.lastRemaining !== undefined ? ' · ' + E(tr('الحركات المطابقة')) + ' ' + E(s.lastMatched) +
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
  const key = params.get('fxAccount') ? 'fx:' + params.get('fxAccount') : params.get('account');
  const selected = connections.find(c => sourceKey(c) === key);
  const shown = new Map((selected ? [selected] : connections).map(c => [sourceKey(c),c]));
  const hasWallet = [...shown.values()].some(c => c.fxAccount);
  const entries = (state.bankFeed?.rows ?? []).filter(row => row.date.startsWith(ctx.month + '-'));
  const rows = entries.filter(r => matches(shown.get(sourceKey(r)),r)).sort((a,b) => b.date.localeCompare(a.date));
  const heads = [tr('التاريخ'), tr('الحساب'), tr('البيان'), tr('قبض'), tr('دفع'), tr('مرجع المطابقة')];
  const clearances = new Map((state.fx?.movements ?? []).filter(m => m.clearance).map(m => [m.clearance.ref,m]));
  const clearedOn = r => clearances.get(r.clearanceRef)?.clearance.date ?? r.date;
  if (exporting) {
    if (hasWallet) heads.push(tr('رمز العملة'),tr('تاريخ المطابقة'));
    return csv(view,heads,rows.map(r => {
      const scale = r.fxAccount ? 10 ** r.precision : 100;
      return [r.date,shown.get(sourceKey(r)).label,r.description, Math.max(r.amount,0)/scale,
        Math.max(-r.amount,0)/scale,r.clearanceRef || '',
        ...(hasWallet ? [r.currency ?? 'SAR',r.clearanceRef ? clearedOn(r) : ''] : [])];
    }));
  }
  const setup = tr('الحسابات المرتبطة');
  const scheduled = schedulePanel(ctx,connections);
  const help = !connections.length || connections.some(c => c.fxAccount)
    ? tr('تظهر الحركات بعملة الحساب. تربط المطابقة حركة البنك بالسند المسجل دون إنشاء سند أو تحويل أموال.')
    : tr('تُقرأ الحركات النهائية بالريال السعودي فقط. لا يُنشئ الربط سندات ولا ينفّذ تحويلات.');
  if (!connections.length) {
    return panel(setup,help,
      '<div class="callout">' + E(tr('لا يوجد ربط صالح لهذا الوضع.')) + '</div><p>' +
      E(tr('فعّل صلاحية قراءة الحركات لدى مزوّد البنك، ثم اضبط ربط المزرعة والحساب النقدي على الخادم. لا تُدخل مفاتيح البنك هنا.')) +
      '</p><p class="caption">' + E(state.mode === 'demo' ? tr('يستخدم التدريب حسابات الاختبار فقط.') :
        tr('يتطلب التشغيل الفعلي حسابًا مفوّضًا في بيئة الإنتاج.')) + '</p>',
      link('bank-accounts',tr('الحسابات البنكية والصناديق'),{},'btn small') +
      link('currencies',tr('حسابات العملات الأجنبية')+' · CSV',{},'btn small') +
      link('bank-reconciliation',tr('استيراد كشف البنك'),{},'btn small')) + scheduled;
  }
  const closed = state.closedThrough || '';
  const accounts = table([tr('الحساب'),tr('مزوّد الربط'),tr('الحركات'),tr('قيد المطابقة'),''],
    connections.map(c => {
      const {from,to} = period(ctx,c);
      const code = sourceKey(c);
      const data = entries.filter(r => matches(c,r));
      const pending = data.filter(r => !r.clearanceRef);
      const auto = c.fxAccount && pending.some(r => r.date > closed && r.date <= to);
      const actions = from <= to ? '<div class="actions">' +
        btn(tr('مزامنة الحركات'),'acc-feed-sync',code,'small primary') +
        (auto ? btn(tr('مطابقة تلقائية'),'acc-feed-auto',code,'small') : '') + '</div>' : '—';
      return [link(view,c.label,filters(c)),E(environment(tr,c)),E(data.length),E(pending.length),actions];
    }));
  const candidates = available(state,rows);
  const list = table(heads, rows.map(r => {
    let action;
    if (r.clearanceRef) {
      const date = clearedOn(r);
      action = '<div class="actions">' + btn(r.clearanceRef,'detail',r.clearanceRef,'small ghost') +
        '<small>' + E(date) + '</small>' + (date > closed ?
          btn(tr('إلغاء المطابقة'),'void',r.clearanceRef,'small danger') : '') + '</div>';
    } else if (r.date <= closed) action = pill(tr('فترة مقفلة'),'closed');
    else if (candidates(r).length) action = btn(tr('مراجعة المطابقة'),'acc-feed-match',r.id,'small');
    else action = pill(tr('لا يوجد سند مطابق'),'neutral');
    return [E(r.date), E(shown.get(sourceKey(r)).label), E(r.description || '—'),
      r.amount > 0 ? amount(ctx,r) : '—', r.amount < 0 ? amount(ctx,r) : '—', action];
  }), {empty:tr('لا توجد حركات في الفترة'),hint:tr('زامن الحساب أو اختر شهرًا آخر.')});
  const tools = (selected?.fxAccount ? link('currency-ledger',tr('دفتر العملات'),filters(selected),'btn small') :
    link('bank-reconciliation',tr('التسوية البنكية'),selected ? filters(selected) : {},'btn small')) +
    link('bank-clearance-summary',tr('ملخص المطابقة البنكية'),{},'btn small');
  return panel(setup,help,accounts,tools) + scheduled + panel(selected ? selected.label : tr('حركات البنك المستوردة'),
    tr('قارن التاريخ والبيان قبل اعتماد السند. لا يتغير رصيد الحساب عند المطابقة.'),list,
    selected ? link(view,tr('جميع الحسابات'),{},'btn small') : '');
}

export function open(ctx, action, source) {
  const {state,tr,E,dialog,formHTML,tf,sf,df,nf,newRef} = ctx;
  if (action === 'acc-feed-schedule' || action === 'acc-feed-disable') {
    const attrs = 'data-bank-connection="' + E(source) + '"';
    const schedule = state.bankFeed.schedules?.find(s=>s.connectionId===source);
    if (action === 'acc-feed-disable') {
      if (!schedule?.enabled) return;
      const label = [schedule.currency,schedule.fxAccount ?? schedule.cashAccount,environment(tr,schedule)].filter(Boolean);
      const note = tr('يتوقف جلب الكشف اليومي لهذا الحساب وتبقى الحركات المستوردة والمطابقات السابقة محفوظة.');
      dialog(tr('إيقاف المزامنة اليومية'),label.join(' · '),
        formHTML(action,[],'<p class="callout">' + E(note) + '</p>',attrs));
      return;
    }
    const c = activeConnections(state).find(item=>item.id===source);
    if (!c || (schedule?.enabled && !matches(c,schedule))) return;
    const s = schedule && matches(c,schedule) ? schedule : null;
    const account = c.fxAccount ? tf('fxAccount',tr('حساب العملة'),c.fxAccount) :
      tf('cashAccount',tr('حساب نقدي'),c.cashAccount);
    const fields = [{...account,readOnly:true,full:true},
      {...tf('time',tr('وقت المزامنة بتوقيت الرياض'),s?.time ?? '06:00'),type:'time'},
      {...nf('lookback',tr('عدد الأيام'),s?.lookback ?? 7,'1',1),max:31}];
    let extra = '<p class="callout">' + E(tr('يُجلب الكشف يوميًا عن آخر 1 إلى 31 يومًا بما فيها يوم المزامنة، دون تكرار الحركات.')) + '</p>';
    if (c.fxAccount) {
      extra += '<label class="checkbox-row"><input type="checkbox" name="autoMatch"' +
        (s?.autoMatch ? ' checked' : '') + '> ' + E(tr('مطابقة الحركات تلقائيًا بعد المزامنة')) + '</label>' +
        '<p class="caption">' + E(tr('تُعتمد المطابقة تلقائيًا عند وجود سند واحد مؤهل. تبقى الحالات الملتبسة للمراجعة.')) + '</p>';
    }
    dialog(tr('جدولة المزامنة'),c.label + ' · ' + environment(tr,c),formHTML(action,fields,extra,attrs));
    return;
  }
  const sync = action === 'acc-feed-sync', auto = action === 'acc-feed-auto';
  const row = sync || auto ? null : state.bankFeed.rows.find(r => r.id === source && !r.clearanceRef);
  const c = activeConnections(state).find(item => row ? matches(item,row) : sourceKey(item) === source);
  if (!c || (auto && !c.fxAccount)) return;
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
    if (c.fxAccount && to > (state.closedThrough || '')) {
      if (sync) extra += '<label class="checkbox-row"><input type="checkbox" name="autoMatch" checked> ' +
        E(tr('مطابقة الحركات تلقائيًا بعد المزامنة')) + '</label>';
      extra += '<p class="caption">' + E(tr('تُعتمد المطابقة تلقائيًا عند وجود سند واحد مؤهل. تبقى الحالات الملتبسة للمراجعة.')) + '</p>';
    }
    dialog(auto ? tr('مطابقة تلقائية') : tr('مزامنة الحركات'),title,formHTML(action,fields,extra));
    return;
  }
  if (action !== 'acc-feed-match' || !row || row.date <= state.closedThrough || row.date < from || row.date > to) return;
  const candidates = row.fxAccount ? fxCandidates(state,row) : available(state,[row])(row);
  if (!candidates.length) return;
  fields.push(tf('ref',tr('مرجع المطابقة'),newRef('BANK')),
    {...sf('transactionRef',tr('مرجع الحركة'),candidates.map(m => [m.ref,m.date + ' · ' + m.ref + ' · ' + m.desc])), full:true});
  const summary = '<div class="callout">' + E(c.label) + ' · ' + E(row.date) + ' · ' +
    E(row.amount > 0 ? tr('قبض') : tr('دفع')) + ' ' + amount(ctx,row) + '<br>' + E(row.description || '—') + '</div>';
  dialog(tr('مراجعة المطابقة'),title,formHTML(action,fields,summary,'data-bank-row="' + E(row.id) + '"'));
}

export function payload(form,raw) {
  const {cashAccount,fxAccount,from,to,transactionRef,ref} = raw;
  const account = fxAccount ? {fxAccount} : {cashAccount};
  if (form.id === 'acc-feed-auto') return ['accounting/bank-auto',{fxAccount,from,to}];
  if (form.id === 'acc-feed-disable') return ['accounting/bank-schedule',{connectionId:form.dataset.bankConnection,enabled:false}];
  if (form.id === 'acc-feed-sync' || form.id === 'acc-feed-schedule') {
    const autoMatch = form.elements?.autoMatch?.checked ?? (raw.autoMatch === 'on' || raw.autoMatch === true);
    if (form.id === 'acc-feed-schedule') return ['accounting/bank-schedule',{...account,
      connectionId:form.dataset.bankConnection,enabled:true,time:raw.time,lookback:Number(raw.lookback),
      ...(fxAccount ? {autoMatch} : {})}];
    return ['accounting/bank-sync',{...account,from,to,...(fxAccount ? {autoMatch} : {})}];
  }
  return ['accounting/bank-match',{id:form.dataset.bankRow,...account,transactionRef,ref}];
}
