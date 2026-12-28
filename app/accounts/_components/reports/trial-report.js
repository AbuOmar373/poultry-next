import {statementBooks} from './statement-books.js';
import {ledgerPostings} from './gl-report.js';
import {trialTree} from './trial-tree.js';
import {trialEnd,trialYears} from '../../../../public/trial-filters.js';
import {dimensionDefinitions,dimensionKey} from '../../../../public/accounting-dimensions.js';
import {ledgerDate} from '../../../../public/ledger-filters.js';
import {baseCurrency} from '../../../../public/base-currency.js';

const min=(a,b)=>a<b?a:b;
const max=(a,b)=>a>b?a:b;

function period(ctx,from,interactive) {
  const {state,params,tr}=ctx;
  const start=state.start || state.history[0].month+'-01';
  const ceiling=state.mode==='live' && ctx.today ? ctx.today() : '2099-12-31';
  const limit=min(ceiling,trialEnd(state.month));
  const years=trialYears(state).map(y=>({...y,first:max(start,y.from+'-01'),last:min(ceiling,trialEnd(y.to))}))
    .filter(y=>y.first<=y.last);
  const month=params.get('tbYear') || params.get('tbFrom')?.slice(0,7) || state.month;
  const year=years.find(y=>y.from<=month && y.to>=month) ?? years.at(-1);
  let error='';
  if (!year || params.has('tbYear') && year.from!==params.get('tbYear'))
    error=tr('اختر سنة مالية متاحة للمزرعة.');
  const defaultFirst=interactive && !params.has('from') ? year?.first : max(start,from+'-01');
  const first=params.get('tbFrom') || defaultFirst;
  const last=params.get('tbTo') || (year ? min(limit,year.last) : limit);
  if (!error && (!ledgerDate(first) || !ledgerDate(last) || first>last || last>limit || first<start ||
      interactive && (first<year.first || last>year.last))) error=tr('اختر فترة ضمن السنة المالية وتواريخ الدفتر.');
  return {years,year,first,last,ceiling,start,error};
}

// Build the very same parameters used by each ledger link. Posting dates,
// line allocations and currency rounding must not change on drill-down.
export function trialBalance(ctx,from) {
  const {state,tr,params}=ctx;
  const flags=new Set((params.get('tbFlags') || '').split(',').filter(Boolean));
  const interactive=ctx.trialDetails || [...params.keys()].some(key=>key.startsWith('tb'));
  const dates=period(ctx,from,interactive);
  const {first,last}=dates;
  const gl={from:first.slice(0,7),glFrom:first,glTo:last};
  for (const key of ['center','book',...dimensionDefinitions(state).map(d=>dimensionKey(d.code))])
    if (params.has(key)) gl[key]=params.get(key);
  const selected=params.get('tbMulti');
  if (selected) gl.glMulti=selected;
  const currency=params.get('tbCurrency') || baseCurrency(state);
  const options=['noPriorClosing','noCurrentClosing','unclosed'].filter(key=>flags.has(key));
  if (interactive) options.push('trialBasis');
  if (currency!==baseCurrency(state)) options.push('closingRate');
  const books=statementBooks(state,gl,flags,interactive);
  const {hasBooks}=books;
  options.push(...books.options);
  gl.glFlags=options.join(',');
  gl.glCurrency=currency;
  const {postings,...details}=ledgerPostings({...ctx,params:new URLSearchParams(gl)},gl.from);
  const report={...details,...dates,gl,flags,hasBooks,error:dates.error || details.error};
  if (report.error) return report;
  const amounts=new Map();
  for (const line of postings) {
    const key=line.account;
    if (!amounts.has(key)) amounts.set(key,[0,0,0,0]);
    const values=amounts.get(key);
    const i=line.opening?0:2;
    values[i]+=line.debit;
    values[i+1]+=line.credit;
    if (!Number.isSafeInteger(values[i]) || !Number.isSafeInteger(values[i+1]))
      return {...report,error:tr('تجاوز مجموع الأرصدة دقة الحساب.')};
  }
  try {
    const tree=trialTree(state,amounts,{tr,flat:flags.has('flat') || !interactive,
      zeros:flags.has('zeros'),gross:flags.has('gross')});
    return {...report,...tree};
  } catch (error) {
    if (error instanceof RangeError) return {...report,error:error.message};
    throw error;
  }
}
