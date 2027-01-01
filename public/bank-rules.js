import { postingCenter } from './center-options.js';
import {currencyPrecision} from './base-currency.js';
import {minorUnits} from './invoice-currency.js';
import {descriptionPattern,formulaAmount} from './bank-rule-expressions.js';
import {normalizeSearch} from './search-text.js';

export const rulePreferences=Object.freeze({transferDays:3,automatic:true,partyMatching:false,fuzzy:false});
export const ruleAccount=a=>!a.isGroup && !a.disabled && !a.frozen && a.manual && !a.cash;
export const transferAccount=a=>!a.isGroup && !a.disabled && !a.frozen && a.cash;
export const ruleCenter=postingCenter;
export const ruleLimit=100;
export const checkLimit=8;
export const lineLimit=18;
const units=n=>minorUnits(n,3);
const valid=(value,size)=>typeof value==='string' && value.length<=size && !/[\p{Cc}\uFFFD]/u.test(value);
const empty=(value='')=>value==='';
export function validRule(rule) {
  if (!valid(rule?.name,80) || !rule.name.trim() || !valid(rule.description ?? '',240) ||
      !['any','deposit','withdrawal'].includes(rule.direction) ||
      !['journal','payment','transfer'].includes(rule.kind)) return false;
  const {min='',max='',checks,lines}=rule;
  if (![min,max].every(n=>valid(n,16) && (!n || units(n)!=null)) ||
      min && max && units(min)>units(max)) return false;
  if (!Array.isArray(checks) || !checks.length || checks.length>checkLimit ||
      !checks.every(c=>valid(c?.value,120) && c.value.trim() &&
        (c.check==='regex'?descriptionPattern(c.value):['starts','ends','contains'].includes(c.check) && normalizeSearch(c.value)))) return false;
  if (rule.kind==='payment') return !lines && empty(rule.account) && valid(rule.partyRef,80) && !!rule.partyRef;
  if (!empty(rule.partyRef)) return false;
  if (!lines) return valid(rule.account,80) && !!rule.account;
  if (rule.kind!=='journal' || !empty(rule.account) || !Array.isArray(lines) || lines.length<2 || lines.length>lineLimit) return false;
  return lines.every((line,i)=>{
    if (!valid(line?.account,80) || !line.account || !valid(line.remark ?? '',160) || !valid(line.center ?? '',80) ||
        !valid(line.debit,120) || !valid(line.credit,120)) return false;
    if (i===lines.length-1) return !line.debit && !line.credit;
    if (!!line.debit===!!line.credit) return false;
    return formulaAmount(line.debit || line.credit,100,2)!=null;
  });
}

export function validTargets(rule,state) {
  if (rule.kind==='payment')
    return (state.invoices ?? []).some(i=>i.ref===rule.partyRef && i.party && ['ap','ar'].includes(i.side) &&
      (rule.direction==='any' || (rule.direction==='deposit')===(i.side==='ar')));
  const accounts=new Set((state.chartOfAccounts ?? []).filter(rule.kind==='journal'?ruleAccount:transferAccount).map(a=>a.code));
  if (!rule.lines) return accounts.has(rule.account);
  const centers=new Set((state.setup ?? []).filter(ruleCenter).map(c=>c.ref));
  return rule.lines.every(line=>accounts.has(line.account) && (!line.center || centers.has(line.center)));
}

// Match the face amount, including after a partial reconciliation. The entry
// proposed below is always limited to the outstanding bank-side amount.
export function compileRule(rule,state) {
  const tests=rule.checks.map(({check,value})=>{
    if (check==='regex') return descriptionPattern(value);
    const pattern=normalizeSearch(value);
    return text=>{
      const normalized=normalizeSearch(text);
      return check==='starts'?normalized.startsWith(pattern):check==='ends'?
        normalized.endsWith(pattern):normalized.includes(pattern);
    };
  });
  const low=rule.min?BigInt(units(rule.min)):0n;
  const high=rule.max?BigInt(units(rule.max)):null;
  const party=rule.kind==='payment' && state.invoices?.find(bill=>bill.ref===rule.partyRef);
  return row=>{
    if (!row.amount || row.clearanceRef || row.remainingAmount===0 ||
        rule.direction==='deposit' && row.amount<0 || rule.direction==='withdrawal' && row.amount>0 ||
        party && (row.amount>0)!==(party.side==='ar') ||
        rule.kind==='transfer' && row.cashAccount===rule.account ||
        rule.kind==='journal' && row.fxAccount) return false;
    const digits=row.precision ?? currencyPrecision(state);
    const amount=BigInt(Math.abs(row.amount))*10n**BigInt(3-digits);
    if (amount<low || high!=null && amount>high) return false;
    return tests.some(test=>test && (test(row.description ?? '') || row.memo && test(row.memo)));
  };
}

export function splitBankRule(lines,row,state) {
  const digits=row.precision ?? currencyPrecision(state);
  const total=row.remainingAmount ?? Math.abs(row.amount);
  if (!total) return null;
  let balance=row.amount<0?total:-total;
  const result=[];
  const decimal=n=>{
    const s=String(n).padStart(digits+1,'0');
    return digits?s.slice(0,-digits)+'.'+s.slice(-digits):s;
  };
  for (const [i,line] of lines.entries()) {
    const last=i===lines.length-1;
    const value=last?Math.abs(balance):formulaAmount(line.debit || line.credit,total,digits);
    if (value===null || !value && last) return null;
    if (!value) continue;
    const debit=last?balance>0:!!line.debit;
    balance+=debit?-value:value;
    if (!Number.isSafeInteger(balance)) return null;
    result.push({account:line.account,debit:debit?decimal(value):'',credit:debit?'':decimal(value),
      ...(line.center && {center:line.center}),...(line.remark && {remark:line.remark})});
  }
  return balance===0?result:null;
}
