import { budgetYears } from './budget-document.js';
import { dimensionDefinitions, dimensionKey, dimensionPrefix, validDimensionCode } from './accounting-dimensions.js';
import { varianceRange } from './variance-range.js';

export const variancePeriods=['monthly','quarterly','half-yearly','yearly'];
export const varianceSection='budget-variance';

function readList(raw) {
  if (!raw) return [];
  if (raw.length>6000) return;
  try {
    const items=JSON.parse(raw);
    if (Array.isArray(items) && items.length<=100 &&
        items.every(item=>typeof item==='string' && item.trim() && item.length<=160 && !/[\p{Cc}]/u.test(item)))
      return [...new Set(items)];
  } catch { /* An invalid filter must not fall back to the full ledger. */ }
}

export function varianceParams(input,params) {
  params.set('desk','professional');
  const invalid=()=>params.set('bvInvalid','1');
  if (input.has('bvInvalid')) invalid();
  for (const key of ['bvFrom','bvTo','bvPeriod','bvAgainst','bvCumulative','bvTargets'])
    if (input.getAll(key).length>1) invalid();
  for (const key of ['bvFrom','bvTo']) {
    if (!input.has(key)) continue;
    if (/^20\d\d-(0[1-9]|1[0-2])$/.test(input.get(key))) params.set(key,input.get(key));
    else invalid();
  }
  const period=input.get('bvPeriod'),against=input.get('bvAgainst');
  if (period && variancePeriods.includes(period)) params.set('bvPeriod',period);
  else if (period) invalid();
  if (against==='center' || against==='project' ||
      (against?.startsWith(dimensionPrefix) && validDimensionCode(against.slice(dimensionPrefix.length))))
    params.set('bvAgainst',against);
  else if (against) invalid();
  if (input.get('bvCumulative')==='1' && period && period!=='yearly') params.set('bvCumulative','1');
  const targets=readList(input.get('bvTargets'));
  if (!targets) invalid();
  else if (targets.length) params.set('bvTargets',JSON.stringify(targets));
}

export function varianceFilters({state,month,params,tr}) {
  const years=budgetYears(state,month);
  const range=varianceRange(state,month,params);
  const current=years.find(year=>year.to>=month) ?? years.at(-1);
  const from=range?.from ?? current?.from, to=range?.to ?? current?.to;
  const period=params.get('bvPeriod') || 'yearly';
  const key=params.get('bvAgainst') || 'center';
  const documents=(state.professional ?? []).filter(r=>r.kind==='budget-document' && !r.deleted && r.status==='submitted');
  const dimensions=dimensionDefinitions(state).filter(d=>!d.deleted &&
    (!d.disabled || documents.some(doc=>doc.against==='dimension' && doc.dimension===d.code)));
  const scopes=new Map([['center',tr('مركز التكلفة')],['project',tr('المشروع')],
    ...dimensions.map(d=>[dimensionKey(d.code),d.name])]);
  const selected=dimensions.find(d=>dimensionKey(d.code)===key);
  const against=selected?'dimension':key;
  const source=state.budgetVariance && state.budgetVariance.from===from && state.budgetVariance.to===to ? {...state,...state.budgetVariance} : state;
  const entries=new Map();
  if (key==='center') {
    for (const row of source.setup ?? []) if (row.type==='cost_center' && !row.voided)
      entries.set(row.ref,row.ref+' · '+row.name);
  } else if (selected) {
    for (const row of selected.options) entries.set(row.code,row.code+' · '+row.name);
  } else if (key==='project') {
    for (const row of source.journal ?? []) {
      if (row.project) entries.set(row.project,row.project);
      for (const line of row.lines) if (line.project) entries.set(line.project,line.project);
    }
  }
  for (const row of documents)
    if (row.against===against && (against!=='dimension' || row.dimension===selected?.code) && !entries.has(row.target))
      entries.set(row.target,row.target);
  const targets=readList(params.get('bvTargets'));
  const error=!range?tr('اختر سنوات مالية نشطة ومرتّبة من بداية السنة الأولى حتى نهاية الأخيرة.'):
    params.has('bvInvalid') || !scopes.has(key) || !variancePeriods.includes(period) ||
    !targets || targets.some(id=>!entries.has(id)) ? tr('راجع فلاتر انحراف الميزانية واختر قيمًا متاحة للبعد.'):'';
  const options={against,dimension:selected?.code,period,targets:targets || [],
    years:years.filter(y=>y.from>=from && y.to<=to),
    cumulative:period!=='yearly' && params.get('bvCumulative')==='1'};
  return {options,source,years,from,to,entries,scopes,key,error};
}
