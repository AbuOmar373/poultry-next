import { code, date, fail, scale, txt } from './engine.mjs';
import { normalizeCompanyAccounts } from './company-accounts.mjs';
import { validateValuationMethod } from './stock-valuation.mjs';
import { companyAccounts } from '../public/company-accounts.js';
import { postingCenter } from '../public/center-options.js';
import { abbreviation, companyFlags, companyWarehouses, countries } from '../public/company-settings.js';
import { baseCurrency, baseCurrencies, currencyLocked, currencyPrecision } from '../public/base-currency.js';

const invalid=()=>fail('تعريف غير صالح');
const text=(value,length=160)=>txt(value,'الشركة',length,true);
const keys=(values,fields)=>{
  if (!values || typeof values!=='object' || Array.isArray(values) ||
      Object.keys(values).some(k=>!fields.includes(k))) invalid();
};
const oneOf=(value,list)=>list.includes(value)?value:invalid();
const bool=value=>typeof value==='boolean'?value:invalid();
const profile=data=>data.professional?.find(row=>row.kind==='company');
const extraFields={domain:100,description:1500,registrationDetails:2000,defaultHolidayList:120,
  defaultLetterHead:500,defaultLetterHeadReport:500,defaultBuyingTerms:500,defaultSellingTerms:500,
  defaultSalesContact:160,seriesForDepreciationEntry:24};
const dates=['dateOfEstablishment','dateOfIncorporation','dateOfCommencement'];
const centerKeys=['depreciationCostCenter','roundOffCostCenter'];
const accountFields=companyAccounts.map(([key])=>key);
const roles=['','owner','accountant'];

function phone(value) {
  const n=text(value,30);
  if (n && !/^\+?[0-9٠-٩][0-9٠-٩ ()-]{4,28}$/.test(n)) fail('راجع رقم الهاتف.');
  return n;
}
function contact(values) {
  const email=text(values.email,254);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail('راجع البريد الإلكتروني.');
  return {email,phone:phone(values.phone),address:text(values.address,300)};
}
function location(value,data,center=false) {
  if (!value) return '';
  const found=center?data.events?.some(e=>postingCenter(e) && e.ref===value):
    data.locations?.some(x=>x.code===value && !x.disabled && !x.isGroup);
  if (!found) fail('التعريف غير متاح بتاريخ المستند.');
  return value;
}
function day(value) {
  if (!value) return '';
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value<'1000-01-01' ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value) fail('راجع {label}',{label:'التاريخ'});
  return value;
}

export function company(id,input,data) {
  if (id!=='company') invalid();
  keys(input,['name','abbr','registration','taxId','address','email','phone','fax','website','currency','country',
    ...Object.keys(extraFields),...dates,...accountFields,...centerKeys,...companyFlags,...companyWarehouses,
    'defaultBranch','valuationMethod','creditLimit','monthlySalesTarget','frozenThrough','frozenRole',
    'autoErrFrequency','reconciliationTakesEffectOn']);
  const prior=profile(data) ?? {};
  const values={...prior,...input};
  const current=baseCurrency(data);
  const currency=input.currency===undefined?current:input.currency;
  if (!baseCurrencies.includes(currency)) fail('اختر عملة أساسية مدعومة بمنزلتين أو ثلاث منازل عشرية.');
  if (currency!==current && currencyLocked(data))
    fail('لا يمكن تغيير العملة الأساسية مع وجود حركات أو مبالغ مسجلة أو تقارير مؤرشفة.');
  const name=txt(values.name,'الاسم');
  const abbr=txt(values.abbr || abbreviation(name),'اختصار الشركة',12);
  if (prior.abbr && prior.abbr!==abbr) fail('لا يمكن تغيير اختصار الشركة بعد حفظه.');
  const website=text(values.website,254);
  if (website) {
    let url;
    try { url=new URL(website); } catch { invalid(); }
    if (!['http:','https:'].includes(url.protocol) || url.username || url.password) invalid();
  }
  const result={name,abbr,currency,reportingCurrency:currency,country:oneOf(values.country ?? 'SA',countries),
    taxId:text(values.taxId,32),registration:text(values.registration,50),website,fax:phone(values.fax),
    ...contact(values),...normalizeCompanyAccounts(values,data),
    frozenThrough:values.frozenThrough?date(values.frozenThrough):'',frozenRole:oneOf(values.frozenRole ?? '',roles),
    valuationMethod:validateValuationMethod(values.valuationMethod,data),
    autoErrFrequency:oneOf(values.autoErrFrequency ?? 'Monthly',['Daily','Weekly','Monthly']),
    reconciliationTakesEffectOn:oneOf(values.reconciliationTakesEffectOn ?? 'Oldest Of Invoice Or Advance',
      ['Advance Payment Date','Oldest Of Invoice Or Advance','Reconciliation Date']),
    branches:prior.branches ?? [],defaultBranch:text(values.defaultBranch,50)};
  if (result.defaultBranch && !result.branches.some(b=>b.code===result.defaultBranch && !b.disabled)) invalid();
  for (const [key,len] of Object.entries(extraFields)) result[key]=text(values[key],len);
  if (result.seriesForDepreciationEntry && !/^[\p{L}\p{N}_.-]{1,24}$/u.test(result.seriesForDepreciationEntry)) invalid();
  for (const key of dates) result[key]=day(values[key]);
  if (result.dateOfCommencement && (!result.dateOfIncorporation || result.dateOfCommencement<result.dateOfIncorporation))
    fail('يجب أن يكون بدء النشاط في تاريخ التأسيس القانوني أو بعده.');
  for (const key of ['monthlySalesTarget','creditLimit']) {
    result[key]=input[key]===undefined ? prior[key] ?? 0 :
      scale(input[key]===''?0:input[key],currencyPrecision(currency),'المبلغ');
  }
  for (const key of companyFlags) result[key]=bool(values[key]===undefined ? key==='enablePerpetualInventory' : values[key]);
  if (!result.enableStockDeliveredButNotBilled) result.disableSdbnbInSr=false;
  if (!result.autoExchangeRateRevaluation) result.submitErrJv=false;
  for (const key of centerKeys) result[key]=location(values[key],data,true);
  for (const key of companyWarehouses) result[key]=location(values[key],data);
  return result;
}

// A branch is a posting location within one legal company. The profile
// version serializes branch changes with edits to the main address.
export function changeBranch(input,prior,data) {
  if (!prior) invalid();
  keys(input,['action','original','code','name','address','phone','email','center','warehouse','disabled','primary']);
  const branch={code:code(input.code),name:txt(input.name,'الاسم'),...contact(input),
    center:location(input.center,data,true),warehouse:location(input.warehouse,data),
    disabled:bool(input.disabled ?? false)};
  const branches=[...(prior.branches ?? [])];
  const i=branches.findIndex(b=>b.code===branch.code);
  if (input.original ? input.original!==branch.code || i<0 : i>=0 || branches.length>=200)
    fail('راجع رمز الفرع وبياناته.');
  if (branches.some((b,j)=>j!==i && (b.name===branch.name || b.code.toUpperCase()===branch.code.toUpperCase())))
    fail('راجع رمز الفرع وبياناته.');
  if (i>=0) branches[i]=branch; else branches.push(branch);
  const primary=bool(input.primary ?? false);
  if (primary && branch.disabled) fail('راجع رمز الفرع وبياناته.');
  const defaultBranch=primary ? branch.code : prior.defaultBranch===branch.code ? '' : prior.defaultBranch;
  return {...prior,branches,defaultBranch};
}

export function companyDefaults(raw,data) {
  if (!['sale','purchase'].includes(raw.type.trim())) return raw;
  const row=profile(data);
  if (!row && !raw.branch) return raw;
  const choice=raw.branch || row?.defaultBranch;
  if (!choice) return raw;
  const branch=row?.branches?.find(b=>b.code===choice && !b.disabled);
  if (!branch) fail('راجع رمز الفرع وبياناته.');
  const result={...raw,branch:choice};
  if (!raw.center && branch.center) {
    if (!data.events.some(e=>postingCenter(e) && e.ref===branch.center && e.date<=raw.date))
      fail('التعريف غير متاح بتاريخ المستند.');
    result.center=branch.center;
  }
  if (branch.warehouse) {
    const needsLocation=line=>line?.item && !line.location && (!line.product || line.product==='item');
    if (Array.isArray(raw.lines)) result.lines=raw.lines.map(line=>
      needsLocation(line)?{...line,location:branch.warehouse}:line);
    else if (needsLocation(raw)) result.location=branch.warehouse;
  }
  return result;
}
