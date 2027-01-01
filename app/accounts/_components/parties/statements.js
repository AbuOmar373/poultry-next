import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';
import { openInstallments, overdueAmount } from '../../../../public/stock-payment-terms.js';
import { fiscalPeriodAt } from '../../../../public/budget-period.js';
import { fiscalStart } from '../../../../public/fiscal-year.js';
import { invoiceDocuments, invoiceSide } from './invoice-documents.js';
import { matchedOrderReturns } from '../invoices/order-returns.js';
import { activePurchaseHolds } from './matching.js';
import { payableAdvanceSources } from './receivable-ledger.js';
export { invoiceSide };

// Amounts stay in base currency minor units until displayed or written to CSV.
const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
const totals = (rows, ...keys) => Object.fromEntries(keys.map((key) => [key, sum(rows, key)]));
const money = (title, key) => [title, key, 'money'];
const partyPage = (side) => side === 'ar' ? 'customers' : 'suppliers';
const agingPage = (side) => side === 'ar' ? 'receivables' : 'payables';

export function invoiceStatus(invoice) {
  if (!invoice.total) return 'free';
  if (invoice.writtenOff && !invoice.balance) return 'written_off';
  if (invoice.returned === invoice.total && !invoice.balance) return 'returned';
  if (!invoice.balance && !invoice.paid && invoice.adjusted < 0) return 'credited';
  if (!invoice.balance) return 'paid';
  return invoice.paid ? 'partial' : 'unpaid';
}

export function returnableLine(line) {
  return !!line.item && line.total + (line.adjusted ?? 0) > (line.returned ?? 0) &&
    Number(line.qty) > Number(line.returnedQty || 0);
}

export function invoiceLabels(tr) {
  return {
    paid: tr('مسددة'), partial: tr('مسددة جزئيًا'), unpaid: tr('غير مسددة'), overdue: tr('متأخرة'),
    written_off: tr('شُطب الرصيد المتبقي'),
    free: tr('مجانية'), returned: tr('مرتجعة بالكامل'), returns: tr('بها مرتجع'), credited: tr('إشعار دائن'),
  };
}

export function invoiceCutoff({ month, today }) {
  const [year, number] = month.split('-').map(Number);
  const end = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10);
  const current = today();
  return current < end ? current : end;
}

export const invoiceYearStart=(state,cutoff)=>fiscalStart(fiscalPeriodAt(state,cutoff));

export function partyDocuments({ state, view, TYPE }, cutoff) {
  const events = new Map(state.events.map((event) => [event.ref, event]));
  const records = new Map(state.records.map((record) => [record.ref, record]));
  let matched;
  const invoices = state.invoices.map((invoice) => {
    const event = events.get(invoice.ref);
    const direct=event.postedStockBilling?.direct;
    if (direct) matched ??= matchedOrderReturns(state,cutoff);
    const dueDate = invoice.dueDate || invoice.date;
    const days = invoice.balance ? Math.max(0, (Date.parse(cutoff) - Date.parse(invoice.nextDueDate || dueDate)) / 86400000) : 0;
    return {
      ...invoice, dueDate, days,
      key: invoice.partyKey || invoice.party,
      type: event.type,
      description: event.type === 'expense' ? event.category : TYPE[event.type],
      flock: event.flock || '',
      net: invoice.net ?? invoice.total,
      tax: invoice.tax ?? 0,
      returned: invoice.returned || 0,
      adjusted: invoice.adjusted ?? 0,
      writtenOff: invoice.writtenOff ?? 0,
      returnable: !invoice.writtenOff && (invoice.lines?.length ? invoice.lines.some(line=>returnableLine(line) &&
        (!direct || matched.get(invoice.ref)?.get(line.lineNo)?.length)) :
        returnableLine({ ...invoice, item:event.item, qty:event.qty })),
      overdue: overdueAmount(invoice,cutoff),
      status: invoiceStatus(invoice),
    };
  });
  const byRef = new Map(invoices.map((invoice) => [invoice.ref, invoice]));
  // A no-charge sale or delivery moves stock but creates no party posting.
  if (view === 'sales-invoices' || view === 'purchase-invoices') {
    const type = view === 'sales-invoices' ? 'sale' : 'purchase';
    for (const event of state.events) {
      if (event.type !== type || byRef.has(event.ref) || records.get(event.ref)?.value !== 0) continue;
      invoices.push({
        key: 'free-' + event.ref, ref: event.ref, date: event.date, party: event.party,
        side: type === 'sale' ? 'ar' : 'ap', type, description: TYPE[type], dueDate: '',
        net: 0, tax: 0, total: 0, returned: 0, adjusted: 0, writtenOff: 0, paid: 0, balance: 0, overdue: 0, days: 0, status: 'free',
      });
    }
  }
  return { events, records, invoices, byRef };
}

export function partyDirectory(rows, separateSides = false, saved) {
  // Identical translations can represent different counterparties. Retain a
  // stable identity across languages and distinguish collisions by reference.
  const first = new Map();
  for (const row of rows) {
    const key = row.partyKey || row.key || row.party;
    const id = separateSides ? row.side + ':' + key : key;
    if (!first.has(id)) first.set(id, { key, party: row.party, ref: row.ref, side: row.side });
  }
  const counts = new Map();
  // A default supplier or tax condition may predate its first invoice.
  // Don't relink an untouched name to somebody else's translated label.
  if (saved && ![...first.values()].some(row => row.key === saved.key)) counts.set(saved.name, 1);
  for (const { party } of first.values()) counts.set(party, (counts.get(party) || 0) + 1);
  return [...first.values()].map(({ key, party, ref, side }) => {
    let name = party;
    if (counts.get(party) > 1) {
      // Another party can already have the literal name "Name · Ref".
      const label = party + ' · ' + ref;
      name = label;
      for (let n = 2; counts.has(name); n++) name = label + ' (' + n + ')';
      counts.set(name, 1);
    }
    return { key, party, ref, side, name };
  });
}

export function invoiceParties(state, side, saved) {
  const rows = [...(state.invoices ?? []), ...(state.collections?.advances ?? [])];
  const both = side === 'both';
  const parties = partyDirectory(both ? rows : rows.filter(row => row.side === side), both, saved);
  return parties.sort((a, b) => a.name.localeCompare(b.name));
}

function partySummary(invoices, advances) {
  const parties = new Map();
  function group(row) {
    if (!parties.has(row.key)) parties.set(row.key, {
      key: row.key, party: row.party, side: row.side, count: 0, total: 0, returned: 0,
      adjusted: 0, writtenOff: 0, paid: 0, balance: 0, overdue: 0, next: '', credit:0,
    });
    return parties.get(row.key);
  }
  for (const row of invoices) {
    const party = group(row);
    party.count++;
    for (const key of ['total', 'returned', 'adjusted', 'writtenOff', 'paid', 'balance', 'overdue']) party[key] += row[key];
    const next = row.nextDueDate || row.dueDate;
    if (row.balance && (!party.next || next < party.next)) party.next = next;
  }
  for (const a of advances) group(a).credit += a.balance;
  for (const party of parties.values()) party.netDue = party.balance - party.credit;
  return [...parties.values()].sort((a, b) => b.overdue - a.overdue || b.balance - a.balance);
}

// A later asset correction changes the original supplier invoice's total.
// Read the actual AP postings so earlier running balances remain unchanged.
function movements(state, events, invoices, advances) {
  const byRef = new Map(invoices.map((invoice) => [invoice.ref, invoice]));
  const deposits = new Map(advances.map(a => [a.ref, a]));
  const source = new Map((state.collections?.allocations ?? []).map(row => [row.ref, row.source]));
  for (const row of state.collections?.unlinks ?? [])
    source.set(row.ref, row.advance ?? row.ref);
  const assets = new Map(invoices.filter((invoice) => invoice.type === 'asset')
    .map((invoice) => [events.get(invoice.ref).code, invoice]));
  const rows = [];
  for (const entry of state.journal) {
    const event = events.get(entry.ref);
    if (!event) continue;
    // The journal can settle several parties. Each control line maps to
    // its own invoice. Keep both postings visible after a later reversal.
    const writeOff = (event.type==='reverse_journal' ? events.get(event.journalRef) : event)?.postedWriteOff;
    if (writeOff) {
      for (const [index,ref] of writeOff.refs.entries()) {
        const bill = byRef.get(ref);
        const line = entry.lines[index];
        if (!bill || line?.account!==bill.account) continue;
        rows.push({ref:entry.ref,date:entry.date,invoice:ref,type:event.type,key:bill.key,
          party:bill.party,side:bill.side,account:line.account,debit:line.debit,credit:line.credit});
      }
      continue;
    }
    const invoice = event.type === 'asset_edit' ? assets.get(event.asset) : byRef.get(event.invoice || event.ref);
    const advance = deposits.get(source.get(entry.ref) ?? entry.ref);
    if (!invoice && !advance) continue;
    for (const line of entry.lines) {
      const party = line.account === invoice?.account ? invoice :
        advance && line.account === (advance.advanceAccount || (advance.side === 'ar' ? 'AD2' : 'AD1')) ? advance : null;
      if (!party) continue;
      rows.push({
        ref: entry.ref, date: entry.date, invoice: invoice?.ref, type: event.type,
        key: party.key, party: party.party, side: party.side, account: line.account,
        debit: line.debit, credit: line.credit,
      });
    }
  }
  return rows;
}

function partyTrial(state, entries, inPeriod) {
  // A single party can be both a supplier and a customer. Wages payable
  // and supplier liabilities must also agree with their own control accounts.
  const balances = new Map();
  for (const entry of entries) {
    const { account, key, party, side, debit, credit } = entry;
    const id = account + ':' + key;
    if (!balances.has(id)) balances.set(id, {
      account, key, party, side, accountName: account + ' · ' + state.accounts[account][0],
      opening: 0, debit: 0, credit: 0,
    });
    const row = balances.get(id);
    if (entry.type === 'open_due' || !inPeriod(entry)) row.opening += debit - credit;
    else {
      row.debit += debit;
      row.credit += credit;
    }
  }
  const rows = [];
  for (const row of balances.values()) {
    if (!row.opening && !row.debit && !row.credit) continue;
    const closing = row.opening + row.debit - row.credit;
    rows.push({
      ...row, openingDebit: Math.max(row.opening, 0), openingCredit: Math.max(-row.opening, 0),
      closingDebit: Math.max(closing, 0), closingCredit: Math.max(-closing, 0),
    });
  }
  return rows.sort((a, b) => a.account.localeCompare(b.account) || a.party.localeCompare(b.party));
}

// A refund reverses the direction of cash, but keeps the original party.
// A wage allocation may also identify an older advance as an employee's.
export function paymentPartyTypes(state,cutoff) {
  const advance=payableAdvanceSources(state,cutoff);
  return (doc,side=doc?.side)=>{
    if (side==='ar') return 'customer';
    if (side!=='ap') return '';
    const employee=doc?.employee || doc?.account==='212' ||
      (!doc?.account && doc?.ref && advance({account:'AD1',ref:doc.ref})?.employee);
    return employee?'other':'supplier';
  };
}

export const paymentPartyLabels=tr=>({customer:tr('العميل'),supplier:tr('المورد'),other:tr('موظف أو طرف آخر')});

// The dashboard and the vouchers register must use the same bank-side value.
// Allocation and unlink only reclassify amounts. Count the original voucher
// once, net of withholding, and reverse the direction on an advance refund.
export function* paymentAmounts(state, {
  records = new Map(state.records.map(row => [row.ref,row])),
  byRef = new Map(state.invoices.map(row => [row.ref,row])),
  advances = state.collections?.advances ?? [],
} = {}) {
  const settlements = new Map((state.fx?.settlements ?? []).map(row => [row.ref,row]));
  const transfers = new Map((state.fx?.movements ?? []).map(row => [row.ref,row]));
  const withheld = new Map((state.collections?.withheld ?? []).map(row => [row.ref,row.tax]));
  const deposits = new Map(advances.map(row => [row.ref,row]));
  const refunds = new Map((state.collections?.allocations ?? []).filter(row => !row.invoice).map(row => [row.ref,row]));
  for (const e of state.events) {
    if (!['receive', 'pay', 'advance', 'refund_advance'].includes(e.type) || !records.has(e.ref)) continue;
    const refund = refunds.get(e.ref);
    const advance = deposits.get(refund?.source ?? e.ref);
    const doc = advance ?? byRef.get(e.invoice);
    if (!doc) continue;
    const incoming = refund ? doc.side === 'ap' : doc.side === 'ar';
    const fx = settlements.get(e.ref);
    const movement = transfers.get(e.ref);
    const tax = fx?.tax ?? withheld.get(e.ref) ?? 0;
    const gross = e.postedAllocation?.value ?? fx?.value ?? movement?.equivalent ?? refund?.applied ?? refund?.value ??
      advance?.total ?? records.get(e.ref).value;
    yield {e,doc,advance,refund,incoming,fx,movement,tax,gross,value:gross-tax};
  }
}

function partyReport(ctx) {
  const { state, month, view, tr, TYPE, params, F, E, refText, link, btn, eventBtn, pill, monthName } = ctx;
  const cutoff = invoiceCutoff(ctx);
  const { events, records, invoices, byRef } = partyDocuments(ctx, cutoff);
  const payments = view === 'payments';
  const trial = view === 'party-trial-balance';
  const directory = view === 'customers' || view === 'suppliers';
  const aging = view === 'receivables' || view === 'payables';
  const expenses = view === 'expenses';
  const ar = ['customers', 'receivables', 'sales-invoices'].includes(view);
  const side = ar ? 'ar' : 'ap';
  const party = params.get('party') || '';
  const summary = directory && !party;
  const hasPeriod = !aging && !summary;
  const annual = payments || view === 'sales-invoices' || view === 'purchase-invoices';
  const requested = params.get('period');
  const period = requested === 'year' && annual ? 'year' :
    requested === 'all' || (!requested && directory) ? 'all' : 'month';
  const from = period === 'year' ? invoiceYearStart(state,cutoff) : month+'-01';
  const inPeriod = (row) => period === 'all' || (period === 'year'
    ? row.date >= from && row.date <= cutoff : row.date.slice(0,7) === month);
  const selectedSide = params.get('side') || '';
  const statuses = invoiceLabels(tr);
  const options = aging ? ['overdue', 'partial', 'unpaid'] : ['paid', 'partial', 'unpaid', 'overdue'];
  if (view === 'purchase-invoices' || view === 'sales-invoices') options.push('returned', 'credited', 'free', 'written_off');
  const status = options.includes(params.get('status')) ? params.get('status') : '';
  function applies(row) {
    if (payments || trial) return true;
    if (row.side !== side) return false;
    if (directory || aging) return true;
    if (expenses) return row.type === 'expense';
    return invoiceSide(row.type) === side;
  }
  const scope = invoices.filter(applies);
  const deposits = (state.collections?.advances ?? []).filter(a =>
    payments || trial || (directory && a.side === side)).map(a => ({...a,key:a.key ?? a.party}));
  const names = new Map(partyDirectory([...scope, ...deposits]).map(({ key, name }) => [key, name]));
  for (const row of scope) row.party = names.get(row.key);
  for (const row of deposits) row.party = names.get(row.key);
  const selected = scope.filter((row) => !party || row.key === party);
  const advances = deposits.filter(a => (!party || a.key === party) && (!trial || !selectedSide || a.side === selectedSide));
  const partyTitle = ar ? tr('العميل') : tr('الطرف');
  const filters = [];
  if (hasPeriod) filters.push(['period', tr('الفترة'), period, [
    ['month', monthName(month)], ...(annual ? [['year', tr('السنة المالية')]] : []),
    ['all', tr('من البداية حتى {date}', { date: cutoff })],
  ]]);
  const choices = [...names].sort((a, b) => a[1].localeCompare(b[1]));
  if (party && !names.has(party)) choices.unshift([party, tr('الطرف غير موجود في الفترة')]);
  filters.push(['party', partyTitle, party, [['', tr('جميع الأطراف')], ...choices]]);
  if (payments) filters.push(['partyType',tr('نوع الطرف'),params.get('partyType') || '',
    [['',tr('الكل')],...Object.entries(paymentPartyLabels(tr))]]);
  if (payments || trial) filters.push(['side', tr('نوع الحركة'), selectedSide, [
    ['', tr('جميع الحركات')], ['ar', trial ? tr('العملاء') : tr('قبض')],
    ['ap', trial ? tr('الموردون والأجور') : tr('سداد')],
  ]]);
  else if (!directory) filters.push(['status', tr('الحالة'), status, [
    ['', tr('جميع الحالات')], ...options.map((key) => [key, statuses[key === 'returned' ? 'returns' : key]]),
  ]]);

  const detail = (ref) => btn(ref, 'detail', ref, 'small ghost');
  const holds = activePurchaseHolds(state,cutoff);
  const settlement = (_, row) => row.balance && holds.has(row.ref) ? tr('معلّقة') : row.balance
    ? btn(ar ? tr('قبض') : tr('سداد'), 'settle', row.ref, 'small', 'wallet') : '';
  function invoiceActions(_, row) {
    const print = row.total && invoiceSide(row.type) ? btn(tr('طباعة الفاتورة'), 'acc-invoice', row.ref, 'small') : '';
    const credit = row.returnable ? btn(tr('مرتجع'), row.lines?.length ? 'acc-lines-return' : 'acc-return', row.ref, 'small') : '';
    const note = row.total && !row.writtenOff && ['sale','purchase'].includes(row.type)
      ? btn(tr('إشعار دائن أو مدين'), 'acc-lines-note', row.ref, 'small') : '';
    return `<div class="actions">${settlement(_, row)}${credit}${note}${print}</div>`;
  }
  const partyLink = (name, row) => row.status === 'free' ? E(name) :
    link(partyPage(row.side), name, { party: row.key, ...(trial ? {period} : {}),
      ...(row.account==='212' || row.employee ? {csType:'other'} : {}) });
  const date = [tr('التاريخ'), 'date', refText];
  const invoice = [tr('الفاتورة'), 'ref', detail];
  const partyColumn = [partyTitle, 'party', partyLink];
  const due = [tr('تاريخ الاستحقاق'), 'dueDate', refText];
  const amounts = [money(tr('الإجمالي'), 'total'), ...expenses ? [] : [money(tr('المرتجعات'), 'returned')],
    ...(selected.some(row => row.adjusted) ? [money(tr('صافي الإشعارات'), 'adjusted')] : []),
    ...(selected.some(row => row.writtenOff) ? [money(tr('المبلغ المشطوب'), 'writtenOff')] : []),
    money(tr('المسدد'), 'paid'), money(tr('الباقي'), 'balance')];
  const title = tr('الأرصدة حتى {date}', { date: cutoff });
  const metric = (name, amount, icon, color = '') => [name, F(amount / moneyScale(state), currencyPrecision(state)), tr('ريال'), icon, color];
  const report = { filters, title };
  if (trial) {
    const entries = movements(state, events, selected.filter((row) => !selectedSide || selectedSide === row.side), advances);
    const rows = partyTrial(state, entries, inPeriod);
    const total = totals(rows, 'openingDebit', 'openingCredit', 'debit', 'credit', 'closingDebit', 'closingCredit');
    return {
      ...report, subtitle: tr('تظهر أرصدة كل طرف حسب الحساب، وتدخل الذمم الافتتاحية في أول المدة.'),
      columns: [partyColumn, [tr('الحساب'), 'accountName', (name, row) => link('general-ledger', name, {
        account: row.account, from: period === 'all' ? state.start.slice(0, 7) : month,
      })], money(tr('أول المدة مدين'), 'openingDebit'), money(tr('أول المدة دائن'), 'openingCredit'),
      money(tr('مدين'), 'debit'), money(tr('دائن'), 'credit'),
      money(tr('آخر المدة مدين'), 'closingDebit'), money(tr('آخر المدة دائن'), 'closingCredit')],
      metrics: [metric(tr('مدين'), total.debit, 'cash'), metric(tr('دائن'), total.credit, 'wallet'),
        metric(tr('آخر المدة مدين'), total.closingDebit, 'sale'), metric(tr('آخر المدة دائن'), total.closingCredit, 'chart')],
      rows, total,
    };
  }
  if (payments) {
    const rows = [];
    const partyType=paymentPartyTypes(state,cutoff);
    const wallets = new Map((state.fx?.accounts ?? []).map(row => [row.ref, row]));
    const detached = new Set(state.collections?.detached);
    const reclassified = new Map((state.collections?.unlinks ?? []).map(r=>[r.source,r.advance]));
    const rates = new Map((state.fx?.rates ?? []).map(row => [row.ref,row.fxRate]));
    for (const payment of paymentAmounts(state,{records,byRef,advances})) {
      const {e,doc,advance,refund,incoming,fx,movement,tax,gross,value} = payment;
      if (!inPeriod(e) || (party && doc.key !== party)) continue;
      if (params.get('partyType') && params.get('partyType')!==partyType(doc)) continue;
      if (selectedSide && selectedSide !== (incoming ? 'ar' : 'ap')) continue;
      const fxAccount = e.fxAccount || fx?.fxAccount || movement?.fxAccount;
      const wallet = wallets.get(fxAccount);
      const account = fxAccount || e.cashAccount || '111';
      const paymentPrecision = fx?.paymentPrecision ?? wallet?.precision ?? currencyPrecision(state);
      const paymentRateRef = fx?.paymentRateRef ?? movement?.rateRef;
      const unit = 10 ** paymentPrecision;
      const units = movement ? Math.abs(movement.units) / 1000 : value / unit;
      rows.push({
        date: e.date, ref: e.ref, invoice: detached.has(e.ref) ? tr('فُك الارتباط') : e.invoice,
        installmentNo:e.installmentNo, discount:e.postedAllocation?.baseDiscount ?? fx?.baseDiscount ?? 0,
        operation: TYPE[e.type], advance: advance?.ref ?? reclassified.get(e.ref), advanceRealized:refund?.realized,
        detached: detached.has(e.ref), party: doc.party, key: doc.key, side: doc.side, employee:partyType(doc)==='other',
        account, fxAccount, accountName: fxAccount
          ? [account, wallet?.fxName, wallet?.currency].filter(Boolean).join(' · ')
          : account + ' · ' + state.accounts[account][0],
        currency: fx?.currency, foreignAmount: fx && fx.amount / 10 ** fx.precision,
        precision: fx?.precision, fxRate: fx?.fxRate, realized: detached.has(e.ref) ? 0 : fx?.realized,
        paymentCurrency: fx?.paymentCurrency ?? wallet?.currency ?? baseCurrency(state), paymentPrecision,
        paymentFxRate: fx?.paymentFxRate ?? rates.get(paymentRateRef) ?? '1', paymentRateRef,
        paymentAmount: advance ? units : (fx?.paymentAmount ?? gross) / unit,
        paymentTax: (fx?.paymentTax ?? tax) / unit, paymentNet: advance ? units : (fx?.paymentNet ?? value) / unit,
        walletRealized: fx?.walletRealized ?? movement?.realized,
        walletRevaluation: fx?.walletRevaluation ?? movement?.revaluation,
        received: incoming ? value : 0, sent: incoming ? 0 : value, tax, note: e.note,
      });
    }
    rows.sort((a, b) => b.date.localeCompare(a.date));
    const total = totals(rows, 'received', 'sent', 'tax');
    const hasWallet = rows.some(row => row.fxAccount);
    const hasAdvances = rows.some(row => row.advance);
    const paymentValue = (value, row) => E(F(value, row.paymentPrecision));
    const foreignColumns = rows.some(row => row.currency) ? [
      [hasWallet ? tr('عملة الفاتورة') : tr('رمز العملة'), 'currency'],
      [hasWallet ? tr('المبلغ بعملة الفاتورة') : tr('المبلغ بالعملة الأجنبية'), 'foreignAmount', (value, row) => E(F(value, row.precision))],
      [tr('سعر الصرف'), 'fxRate'], money(hasWallet ? tr('فرق صرف الفاتورة') : tr('فرق محقق'), 'realized'),
    ] : [];
    if (hasWallet) foreignColumns.push(
      [tr('عملة السداد'), 'paymentCurrency'], [tr('سعر صرف حساب السداد'), 'paymentFxRate',
        (value,row) => row.paymentRateRef ? btn(value, 'detail', row.paymentRateRef, 'small ghost') : E(value)],
      [tr('إجمالي السداد'), 'paymentAmount', paymentValue],
      [tr('الاستقطاع بعملة السداد'), 'paymentTax', paymentValue],
      [tr('صافي السداد'), 'paymentNet', paymentValue],
      money(tr('فرق صرف الحساب'), 'walletRealized'),
      money(tr('تغير الفرق غير المحقق'), 'walletRevaluation'));
    if (hasAdvances && hasWallet)
      foreignColumns.push(money(tr('فرق صرف الدفعة المقدمة'), 'advanceRealized'));
    if (rows.some(row=>row.installmentNo)) foreignColumns.push([tr('القسط'),'installmentNo']);
    if (rows.some(row=>row.discount)) foreignColumns.push(money(tr('خصم السداد المبكر'),'discount'));
    for (const [,key,format] of foreignColumns)
      if (format === 'money') total[key] = rows.reduce((sum,row) => sum + (row[key] || 0),0);
    return {
      ...report, title: tr('سندات القبض والصرف'), subtitle: tr('تظهر كل حركة قبض أو صرف مرة واحدة، حتى عند فك الارتباط أو إعادة المطابقة.'),
      actions: eventBtn('receive', tr('قبض'), 'primary') + eventBtn('pay', tr('سداد')),
      metrics: [
        metric(tr('المقبوضات'), total.received, 'wallet'), metric(tr('المدفوعات'), total.sent, 'cash'),
        metric(tr('صافي المقبوضات'), total.received - total.sent, 'chart'),
        [tr('عدد السندات'), F(rows.length), period === 'month' ? monthName(month) : cutoff, 'sale'],
      ],
      columns: [date, [tr('المرجع'), 'ref', detail], partyColumn,
        ...(hasAdvances ? [[tr('العملية'),'operation'],[tr('مرجع الدفعة المقدمة'),'advance',detail]] : []),
        [tr('الفاتورة'), 'invoice',
        (ref, row) => row.detached ? pill(ref, 'neutral') : detail(ref)],
        [tr('الحساب'), 'accountName', (name, row) => row.fxAccount
          ? link('currency-ledger', name, { fxAccount: row.fxAccount }) : link('general-ledger', name, {
          account: row.account, from: row.date.slice(0, 7),
        })], money(tr('قبض'), 'received'), money(tr('دفع'), 'sent'), money(tr('الاستقطاع'), 'tax'),
        ...foreignColumns, [tr('ملاحظة'), 'note']],
      rows, total,
    };
  }

  const collect = ar ? eventBtn('receive', tr('قبض'), 'primary') : eventBtn('pay', tr('سداد'), 'primary');
  if (directory && party) {
    const rows = [];
    let balance = 0, opening = 0;
    for (const row of movements(state, events, selected, advances)) {
      balance += ar ? row.debit - row.credit : row.credit - row.debit;
      if (row.type === 'open_due' || !inPeriod(row)) opening = balance;
      else rows.push({ ...row, type: TYPE[row.type], accountName:state.accounts[row.account][0], balance });
    }
    const total = { ...totals(rows, 'debit', 'credit'), balance };
    if (opening || (period === 'month' && (selected.length || advances.length))) {
      const date = period === 'month' && month + '-01' > state.start ? month + '-01' : state.start;
      rows.unshift({ date, party: names.get(party), type: tr('رصيد افتتاحي'), balance: opening });
    }
    return {
      ...report, title: names.get(party) || tr('الطرف غير موجود في الفترة'),
      subtitle: ar ? tr('كشف حساب عميل · الرصيد مدين') : tr('كشف حساب مورد أو مستحق · الرصيد دائن'),
      actions: collect + link(agingPage(side), tr('الفواتير المفتوحة'), { party }, 'btn') +
        link('payments', tr('سندات القبض والصرف'), { party, side, period }, 'btn'),
      metrics: [
        metric(tr('رصيد افتتاحي'), opening, 'calendar'), metric(tr('مدين'), total.debit, 'wallet'),
        metric(tr('دائن'), total.credit, 'cash'), metric(tr('الرصيد الختامي'), balance, 'chart'),
      ],
      columns: [date, [tr('نوع الحركة'), 'type'], [tr('المرجع'), 'ref', detail], [tr('الفاتورة'), 'invoice', detail],
        ...(advances.length ? [[tr('الحساب'),'accountName']] : []),
        money(tr('مدين'), 'debit'), money(tr('دائن'), 'credit'), money(tr('الرصيد'), 'balance'),
        ['', 'action', (_, row) => row.invoice === row.ref && row.ref ? settlement(null, byRef.get(row.ref)) : '']],
      rows, total, exportOnly: [[partyTitle, 'party']],
    };
  }

  const matchesStatus = (row) => {
    if (status === 'returned') return row.returned > 0;
    return !status || (status === 'overdue' ? row.days > 0 : status === row.status);
  };
  const rows = selected.filter(row => summary || ((aging ? row.balance : inPeriod(row)) && matchesStatus(row)));
  const total = totals(rows, 'total', 'returned', 'adjusted', 'writtenOff', 'paid', 'balance', 'overdue');
  report.metrics = [
    metric(tr('الإجمالي'), total.total, 'sale'), metric(tr('المسدد'), total.paid, 'cash'),
    metric(tr('الباقي'), total.balance, 'wallet'),
    metric(tr('المبلغ المتأخر'), total.overdue, 'clock', total.overdue ? 'bad' : ''),
  ];
  if (summary) {
    total.credit = sum(advances, 'balance');
    total.netDue = total.balance - total.credit;
    return {
      ...report, subtitle: tr('اختر اسم الطرف لعرض كشف الحساب.'),
      actions: collect + eventBtn('open_due', tr('ذمة افتتاحية')),
      columns: [partyColumn, [tr('عدد الفواتير'), 'count'], ...amounts,
        ...(advances.length ? [money(tr('الدفعات غير المطبقة'),'credit'),money(tr('صافي المستحق'),'netDue')] : []),
        money(tr('المبلغ المتأخر'), 'overdue'),
        [tr('أقدم استحقاق مفتوح'), 'next', refText],
        ['', 'action', (_, row) => row.balance
          ? link(agingPage(side), tr('الفواتير المفتوحة'), { party: row.key }, 'btn small') : '']],
      rows: partySummary(rows, advances), total: { ...total, count: rows.length },
    };
  }
  if (aging) {
    const ranges = [
      [0, tr('غير متأخر')], [30, tr('١–٣٠ يومًا')], [60, tr('٣١–٦٠ يومًا')],
      [90, tr('٦١–٩٠ يومًا')], [120, tr('٩١–١٢٠ يومًا')], [Infinity, tr('أكثر من ١٢٠ يومًا')],
    ];
    const buckets = ranges.map(() => 0);
    for (const row of rows) {
      const labels = new Set();
      for (const part of openInstallments(row)) {
        const age = (Date.parse(cutoff) - Date.parse(part.date)) / 86400000;
        const bucket = ranges.findIndex(([limit]) => age <= limit);
        labels.add(ranges[bucket][1]);
        buckets[bucket] += part.balance;
      }
      row.range = [...labels].join(' · ');
      row.dueDate = row.nextDueDate || row.dueDate;
    }
    rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    return {
      ...report, subtitle: tr('يُحسب التأخير من تاريخ الاستحقاق، أو من تاريخ الفاتورة عند غيابه.'),
      actions: collect + eventBtn('open_due', tr('ذمة افتتاحية')),
      buckets: ranges.map(([, label], index) => [label, buckets[index]]),
      columns: [invoice, partyColumn, [tr('العملية'), 'description'], date, due, [tr('أيام التأخير'), 'days'],
        [tr('العمر'), 'range'], ...amounts, ['', 'action', settlement]],
      rows, total,
    };
  }
  if (period === 'year') {
    // A credit dated in this fiscal year can reduce the dashboard total
    // even when its original invoice belongs to an earlier year. Filter by
    // the original document's party/status but use the credit's own date.
    const refs = new Set(selected.filter(matchesStatus).map(row=>row.ref));
    const net = invoiceDocuments(state,from.slice(0,7),true)
      .filter(row=>row.sale === ar && inPeriod(row) && refs.has(row.event.ref))
      .reduce((value,row)=>value+row.net,0);
    report.metrics = [
      metric(ar ? tr('صافي المبيعات') : tr('صافي المشتريات'), net, 'chart'),
      ...report.metrics.slice(0,3),
    ];
  }
  for (const row of rows) {
    if (row.lines?.length) row.description += ' · ' + tr('عدد البنود') + ' ' + F(row.lines.length, 0);
    row.statusText = [statuses[row.status], row.returned && row.status !== 'returned' && statuses.returns,
      row.days && statuses.overdue].filter(Boolean).join(' · ');
    if (row.foreign) {
      const f = row.foreign;
      row.foreignTotal = f.currency + ' ' + F(f.total / 10 ** f.precision, f.precision);
      row.foreignBalance = f.currency + ' ' + F(f.balance / 10 ** f.precision, f.precision);
    }
  }
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const extra = expenses
    ? [[tr('القطيع'), 'flock']]
    : [money(tr('قبل الضريبة'), 'net'), money(tr('الضريبة'), 'tax')];
  if (rows.some(r => r.foreign))
    extra.unshift([tr('الإجمالي بعملة الفاتورة'),'foreignTotal'], [tr('الباقي بعملة الفاتورة'),'foreignBalance']);
  const newInvoice = expenses ? eventBtn('expense', tr('مصروف مستحق'), 'primary')
    : ar ? eventBtn('sale', tr('فاتورة بيع'), 'primary') : eventBtn('purchase', tr('شراء مواد'), 'primary');
  return {
    ...report, title: expenses ? tr('المصروفات المستحقة') : ar ? tr('فواتير المبيعات') : tr('فواتير المشتريات'),
    subtitle: period === 'year' ? title + ' · ' +
      tr('يُحسب الصافي قبل الضريبة، وتُدرج المرتجعات والإشعارات بتاريخ تسجيلها.') : title,
    actions: newInvoice + (expenses ? link('cost-items', tr('بنود التكلفة'), {}, 'btn') : btn(tr('فاتورة متعددة البنود'), ar ? 'acc-lines-sale' : 'acc-lines-purchase') +
      link('invoice-notes', tr('الإشعارات الدائنة والمدينة'), { side }, 'btn')) +
      link(agingPage(side), tr('الفواتير المفتوحة'), party && !party.startsWith('free-') ? { party } : {}, 'btn'),
    columns: [invoice, partyColumn, [expenses ? tr('البند') : tr('العملية'), 'description'], date, due,
      ...extra, ...amounts, [tr('الحالة'), 'statusText', (text, row) =>
        pill(text, row.days ? 'open' : row.status === 'paid' ? 'closed' : 'neutral')], ['', 'action', invoiceActions]],
    rows, total: { ...total, ...totals(rows, 'net', 'tax') },
  };
}

export function partyView(ctx) {
  const { E, tr, M, panel, metrics, table } = ctx;
  const report = partyReport(ctx);
  const { title, subtitle, actions, filters, columns, rows, total, buckets } = report;
  const controls = filters.map(([key, label, current, choices]) =>
    `<label class="caption" for="acc-${key}">${E(label)}</label><select class="select-top" id="acc-${key}" data-acc-filter="${key}">${choices
      .map(([value, name]) => `<option value="${E(value)}"${value === current ? ' selected' : ''}>${E(name)}</option>`)
      .join('')}</select>`,
  ).join('');
  const cell = (row, [, key, render]) => {
    const value = row[key];
    if (key !== 'action' && (value == null || value === '')) return '—';
    if (render === 'money') return M(value);
    return render ? render(value, row) : E(value);
  };
  const grid = table(
    columns.map(([label]) => label),
    rows.map((row) => columns.map((column) => cell(row, column))),
    {
      total: columns.map((column, i) => !i ? E(tr('الإجمالي')) : column[1] in total ? cell(total, column) : ''),
      empty: tr('لا توجد حركات مطابقة'), hint: tr('راجع الفترة والفلاتر المحددة.'),
    },
  );
  const ages = buckets ? table(buckets.map(([label]) => label), [buckets.map(([, amount]) => M(amount))]) : '';
  return metrics(report.metrics) + panel(title, subtitle,
    `<div class="actions">${controls}</div><div class="separator"></div>` +
    (ages ? ages + '<div class="separator"></div>' : '') + grid, actions);
}

export function partyExport(ctx) {
  const { rows, columns, exportOnly = [] } = partyReport(ctx);
  const exported = [...exportOnly, ...columns.filter(([, key]) => key !== 'action')];
  return ctx.csv(ctx.view, exported.map(([title]) => title), rows.map((row) =>
    exported.map(([, key, format]) => format === 'money' && row[key] != null ? row[key] / moneyScale(ctx.state) : row[key])));
}
