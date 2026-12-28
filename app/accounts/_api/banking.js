import { minorUnits } from '../../../public/invoice-currency.js';
import { ruleRequest } from './bank-rules.js';

export function bankRequest(form, raw) {
  if (form.id.startsWith('acc-feed-rule-')) return ruleRequest(form,raw);
  const { cashAccount, fxAccount, from, to, transactionRef, ref } = raw;
  const account = fxAccount ? { fxAccount } : { cashAccount };
  if (form.id === 'acc-feed-statement' || form.id === 'acc-feed-remove') {
    const { currency, removeId } = form.dataset;
    const precision = Number(form.dataset.precision);
    const target = raw.account.startsWith('fx:') ? {fxAccount:raw.account.slice(3)} : {cashAccount:raw.account};
    const values = {...target,currency,precision};
    if (removeId) Object.assign(values,{removeId,reason:raw.reason});
    else values.rows = Array.from(form.querySelectorAll('[data-statement-row]'), line => {
      const i = line.dataset.statementRow;
      const amount = minorUnits(raw['amount'+i],precision);
      return {reference:raw['reference'+i].trim(),date:raw['date'+i],
        ...(raw['memo'+i]?.trim() && {memo:raw['memo'+i].trim()}),
        amount:raw['direction'+i]==='payment' ? -amount : amount};
    });
    return ['accounting/bank-statement',values];
  }
  if (form.id === 'acc-feed-allocate') {
    const digits = Number(form.dataset.precision);
    const allocations = Array.from(form.querySelectorAll('[data-bank-part]'), part => {
      const {bankPart:i,ref} = part.dataset;
      const [transactionRef,lineNo] = JSON.parse(raw['voucher'+i]);
      return {id:raw['bankRow'+i],ref,transactionRef,...(lineNo !== undefined && {lineNo}),
        allocatedAmount:minorUnits(raw['portion'+i],digits)};
    });
    return ['accounting/bank-match', { ...account, ...(form.dataset.manual==='1' && {manual:true}), allocations }];
  }
  const checked = name => form.elements?.[name]?.checked ?? (raw[name] === 'on' || raw[name] === true);
  const partial = checked('autoPartial') ? {autoPartial:true} : {};
  if (form.id === 'acc-feed-auto') return ['accounting/bank-auto',
    {...account,from,to,...(raw.referenceFrom && {referenceFrom:raw.referenceFrom,referenceTo:raw.referenceTo}),
      ...(form.dataset?.reconcile==='1' && {reconciliation:true}),
      ...(form.dataset?.manual==='1' && {manual:true}),...partial}];
  if (form.id === 'acc-feed-disable') {
    return ['accounting/bank-schedule', { connectionId: form.dataset.bankConnection, enabled: false }];
  }
  if (form.id === 'acc-feed-sync' || form.id === 'acc-feed-schedule') {
    const options = fxAccount ? {autoMatch:checked('autoMatch'),...partial} : partial;
    if (form.id === 'acc-feed-schedule') {
      return ['accounting/bank-schedule', {
        ...account,
        connectionId: form.dataset.bankConnection,
        enabled: true,
        time: raw.time,
        lookback: Number(raw.lookback),
        ...options,
      }];
    }
    return ['accounting/bank-sync', { ...account, from, to, ...options }];
  }
  const [source,lineNo] = form.dataset.bankLines === '1' ? JSON.parse(transactionRef) : [transactionRef];
  return ['accounting/bank-match', {
    id: form.dataset.bankRow, ...account, transactionRef: source, ref, ...(lineNo !== undefined && { lineNo }),
  }];
}

export function currencyRequest(form, raw, type) {
  if (form.id === 'acc-fx-sync') return ['accounting/rate-sync', { date: raw.date }];
  if (form.id === 'acc-fx-schedule') {
    const enabled = form.elements?.enabled?.checked ?? (raw.enabled === 'on' || raw.enabled === true);
    return ['accounting/rate-settings', { enabled }];
  }
  const event = { ...raw, type };
  if (form.dataset.fxAccount) event.fxAccount = form.dataset.fxAccount;
  return ['event', { event }];
}
