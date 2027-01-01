import { budgetYear, fiscalPeriodAt } from '../../../../public/budget-period.js';
import { openInstallments } from '../../../../public/stock-payment-terms.js';
import { fiscalStart, fiscalEnd, fiscalMonthEnd } from '../../../../public/fiscal-year.js';
import { invoiceDocuments } from '../parties/invoice-documents.js';
import { invoiceCutoff, paymentAmounts } from '../parties/statements.js';

const flows = ['sales','purchases','received','paid'];
const zeroFlows = () => ({sales:0,purchases:0,received:0,paid:0});

// Unpaid invoices use the actual remaining book value, even for a foreign
// invoice. Future due dates and items due today occupy separate buckets.
function ageingAt(invoices,cutoff) {
  const ageing = {ar:Array(6).fill(0),ap:Array(6).fill(0)};
  const end = Date.parse(cutoff);
  for (const invoice of invoices) {
    if (!invoice.balance || invoice.date > cutoff) continue;
    for (const part of openInstallments(invoice)) {
      const age = (end-Date.parse(part.date))/86400000;
      const bucket = age<0 ? 0 : age<=30 ? 1 : age<=60 ? 2 : age<=90 ? 3 : age<=120 ? 4 : 5;
      ageing[invoice.side][bucket] += part.balance;
    }
  }
  return ageing;
}

function banks(state) {
  // A wallet's reference can be identical to a base-currency ledger code.
  const accounts = state.chartOfAccounts.filter(a=>a.cash && !a.isGroup)
    .map(a=>({code:a.code,name:a.name || state.accounts[a.code][0]}));
  for (const a of state.fx?.accounts ?? []) {
    accounts.push({code:'fx:'+a.ref,name:a.currency+' · '+a.fxName});
  }
  return accounts;
}

// Monthly plans already contain the allocation of each annual budget. Only
// include expenses for the accounts that have a target in that month.
function targets(state,byMonth) {
  const planned = new Map();
  for (const plan of state.budgets ?? []) {
    const row = byMonth.get(plan.code);
    if (!row) continue;
    const accounts = new Set();
    for (const {account,amount} of plan.lines) {
      if (state.accounts[account]?.[1] !== 'expense') continue;
      accounts.add(account);
      row.budget += amount;
    }
    if (accounts.size) planned.set(plan.code,accounts);
  }
  return planned;
}

function summarize(rows) {
  const totals = {...zeroFlows(),income:0,expense:0,result:0,budget:0,actual:0,variance:0};
  for (const key of Object.keys(totals)) {
    for (const row of rows) totals[key] += row[key];
  }
  return {...totals,bank:rows.at(-1)?.bank ?? 0};
}

// The server returns posted movements through the selected accounting month.
// Keep amounts in integer base-currency units; never sum foreign face values.
export function dashboardData(ctx) {
  const {state,month,params} = ctx;
  const cutoff = invoiceCutoff(ctx);
  const fy = fiscalPeriodAt(state,cutoff);
  const first = fiscalStart(fy)<state.start ? state.start : fiscalStart(fy);
  const lastMonth = cutoff.slice(0,7);
  // A plan belongs to the year containing the last day of its calendar
  // month. Some very short fiscal years own no monthly budget at all.
  const planYear = fiscalMonthEnd(fy.from)<=fiscalEnd(fy) ? budgetYear(state,fy.from) : null;
  const bankAccounts = banks(state);
  const selected = params?.get('account');
  const bankAccount = bankAccounts.find(a=>a.code===selected)?.code ??
    bankAccounts.find(a=>a.code==='111')?.code ?? bankAccounts[0]?.code;
  const history = state.history.filter(r=>r.month<=month).map(({month,income,expense,result})=>({
    month,...zeroFlows(),income,expense,result,budget:0,actual:0,variance:0,bank:0,
  }));
  const byMonth = new Map(history.map(row=>[row.month,row]));
  const planned = targets(state,byMonth);
  // Rebuild the fiscal series by posting day, without changing the trailing
  // charts or resetting bank balances at the fiscal boundary.
  const fiscalMonths=history.filter(r=>r.month>=fy.from && r.month<=lastMonth).map(({month})=>({
    month,first:month===first.slice(0,7)?first:month+'-01',last:month===lastMonth?cutoff:fiscalMonthEnd(month),
    ...zeroFlows(),income:0,expense:0,result:0,actual:0,variance:0,
    budget:month<=planYear?.to?byMonth.get(month).budget:0,
  }));
  const fiscal=new Map(fiscalMonths.map(row=>[row.month,row]));
  const days = new Map();
  function day(date) {
    if (!days.has(date)) days.set(date,{date,...zeroFlows(),bank:0});
    return days.get(date);
  }
  const start = history[0]?.month ?? month;
  for (const doc of invoiceDocuments(state,start,true)) {
    if (doc.date<=cutoff) day(doc.date)[doc.sale ? 'sales' : 'purchases'] += doc.net;
  }
  for (const {e,incoming,value} of paymentAmounts(state)) {
    if (e.date<=cutoff) day(e.date)[incoming ? 'received' : 'paid'] += value;
  }
  for (const entry of state.journal) {
    const key = entry.date.slice(0,7);
    const row = byMonth.get(key);
    if (!row) continue;
    const accounts = entry.periodClosing === true ? undefined : planned.get(key);
    const period = !entry.periodClosing && entry.date>=first && entry.date<=cutoff && fiscal.get(key);
    for (const line of entry.lines) {
      if (period) {
        const group=state.accounts[line.account]?.[1];
        if (group==='income') period.income+=line.credit-line.debit;
        if (group==='expense') period.expense+=line.debit-line.credit;
        if (key<=planYear?.to && accounts?.has(line.account)) period.actual+=line.debit-line.credit;
      }
      if (accounts?.has(line.account)) row.actual += line.debit-line.credit;
      if (line.account===bankAccount && entry.date<=cutoff) day(entry.date).bank += line.debit-line.credit;
    }
  }
  if (bankAccount?.startsWith('fx:')) {
    const wallet = bankAccount.slice(3);
    for (const m of state.fx.movements) {
      if (m.fxAccount===wallet && m.date<=cutoff) day(m.date).bank += m.bookChange;
    }
  }

  // Keep a sparse day series for date-range charts. Convert movements to
  // closing balances after aggregation so opening cash and quiet months carry.
  const daily = [...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
  let bank = 0;
  for (const row of daily) {
    const period = byMonth.get(row.date.slice(0,7));
    for (const field of flows) period[field] += row[field];
    const current=fiscal.get(period.month);
    if (current && row.date>=first) for (const field of flows) current[field]+=row[field];
    period.bank += row.bank;
    bank += row.bank;
    row.bank = bank;
  }
  bank = 0;
  for (const row of history) {
    row.variance = row.budget-row.actual;
    bank += row.bank;
    row.bank = bank;
  }
  for (const row of fiscalMonths) {
    row.bank=byMonth.get(row.month).bank;
    row.variance=row.budget-row.actual;
    row.result=row.income-row.expense;
  }
  return {
    fy,from:fy.from,to:lastMonth,first,cutoff,history,daily,months:history.slice(-13),fiscalMonths,
    budgetRange:planYear && !planYear.disabled ? {bvFrom:planYear.from,bvTo:planYear.to} : {},
    totals:summarize(fiscalMonths),previous:summarize(fiscalMonths.slice(0,-1)),
    ageing:ageingAt(state.invoices,cutoff),bankAccounts,bankAccount,
    hasBudget:fiscalMonths.some(row=>row.month<=planYear?.to && planned.has(row.month)),
  };
}
