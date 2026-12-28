import {ledgerDate,ledgerSelections} from './ledger-filters.js';

export const receivableFlags=['group','terms','future','delivery','sales','remarks','currency','revalue','voucher','advances','glBalance'];
export const receivableViews=['receivables','receivables-summary'];
export const payableViews=['payables','payables-summary'];
export const ageingViews=[...receivableViews,...payableViews];
export const ageingSide=view=>payableViews.includes(view)?'ap':'ar';
export const defaultAges=[30,60,90,120];

// Keep both comma conventions and Arabic digits usable on a phone.
export function ageingRanges(value) {
  const text=(value || '').trim().replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)&15));
  if (!text) return defaultAges;
  const parts=text.split(/[,،]/).map(s=>s.trim());
  if (parts.length>12 || parts.some(s=>!/^\d{1,5}$/.test(s))) return;
  const limits=parts.map(Number);
  if (limits.some((n,i)=>i>0 && n<=limits[i-1])) return;
  return limits;
}

export function receivableSelections(raw) {
  if (!raw || raw.length>9000) return {};
  try {
    const obj=JSON.parse(raw);
    if (!obj || typeof obj!=='object' || Array.isArray(obj)) return {};
    const ledger={},fields={};
    for (const [key,values] of Object.entries(obj)) {
      if (['party','customerGroup','supplierGroup','territory','salesPerson','salesPartner','termRef'].includes(key)) {
        if (!Array.isArray(values) || !values.length || values.length>100 ||
          values.some(v=>typeof v!=='string' || v.length>160 || /[\u0000-\u001f]/.test(v))) return {};
        fields[key]=[...new Set(values)];
      } else if (['center','project'].includes(key) || key.startsWith('dimension-')) ledger[key]=values;
      else return {};
    }
    const checked=ledgerSelections(JSON.stringify(ledger));
    if (Object.keys(checked).length!==Object.keys(ledger).length) return {};
    return {...fields,...checked};
  } catch {return {};}
}

export function receivableParams(input,params,side='ar') {
  const payable=side==='ap';
  const get=key=>input.get(side+key);
  const set=(key,value)=>params.set(side+key,value);
  if (ledgerDate(get('Date'))) set('Date',get('Date'));
  if (['due','posting'].includes(get('Basis')) || payable && get('Basis')==='bill') set('Basis',get('Basis'));
  if (['report','today'].includes(get('On'))) set('On',get('On'));
  if (['customer','supplier','other'].includes(get('Type'))) set('Type',get('Type'));
  const ranges=ageingRanges(get('Ranges'));
  if (ranges && get('Ranges')) set('Ranges',ranges.join(','));
  const flags=new Set(get('Flags')?.split(','));
  const selected=receivableFlags.filter(key=>flags.has(key) && !(payable && key==='sales'));
  if (payable && flags.has('employees')) selected.push('employees');
  if (selected.length) set('Flags',selected.join(','));
  const lists=receivableSelections(get('Multi'));
  for (const key of payable?['customerGroup','territory','salesPerson','salesPartner']:['supplierGroup']) delete lists[key];
  if (Object.keys(lists).length) set('Multi',JSON.stringify(lists));
}
