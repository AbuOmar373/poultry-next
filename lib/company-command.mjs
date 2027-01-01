import { date, fail, scale } from './engine.mjs';
import { changeBranch, company } from './company.mjs';
import { companyLinks } from '../public/company-settings.js';

const invalid=()=>fail('تعريف غير صالح');

// Route related writes through the original validators. The same tenant
// transaction persists the master, dependent records and their audit entries.
function taxes(data,values,save) {
  if (Object.keys(values).some(k=>!['action','date','rate'].includes(k))) invalid();
  const effective=date(values.date);
  if (effective<data.start) fail('راجع {label}',{label:'التاريخ'});
  const units=scale(values.rate,4,'الضريبة',true,1000000);
  const rate=String(units/10000);
  const rows=['213','113'].map(account=>({account,rate}));
  const list=[];
  for (const [side,kind] of ['sales-tax-template','purchase-tax-template','item-tax-template'].entries()) {
    const code='VAT-'+['S','P','I'][side]+'-'+units;
    const name='VAT '+rate+'%';
    if (data.professional.some(r=>r.kind===kind && r.code===code) ||
        data.events.some(e=>e.type==='tax_template' && e.ref===code)) fail('قوالب هذه النسبة موجودة بالفعل.');
    const fields=side===2 ? {name,rows} : {name,date:effective,
      isDefault:!data.professional.some(r=>r.kind===kind && !r.deleted && r.isDefault),
      rows:[{...rows[side],chargeType:'On Net Total',description:name}]};
    list.push(save({kind,code,version:0,values:fields},data).record);
  }
  return list;
}

export function companyCommand({code,values},data,previous,save) {
  if (code!=='company') invalid();
  const version=(previous?.version ?? 0)+1;
  if (values.action==='saveBranch') return {record:{...changeBranch(values,previous,data),version}};
  if (values.action==='createTaxes') {
    if (!previous) invalid();
    return {record:{...previous,version},related:taxes(data,values,save)};
  }

  const {costCenter,defaultFinanceBook,saleTerm,purchaseTerm,exceptionRole,versions,periodicFrom,...fields}=values;
  const normalized=company(code,fields,data);
  const related=[];
  const links=companyLinks(data);
  const lookup=(kind,code=kind)=>data.professional.find(row=>row.kind===kind && row.code===code);
  const stale=key=>versions?.[key]!==links.versions[key];
  for (const [key,ref,oldRef] of [['center',costCenter,links.costCenter],['book',defaultFinanceBook,links.defaultFinanceBook]]) {
    if (ref===undefined) continue;
    if (stale(key)) return null;
    if (ref===oldRef) continue;
    const old=lookup('dimension',key);
    const values={name:old?.name || (key==='center'?'مركز التكلفة':'الدفتر المالي'),
      defaultRef:ref,required:old?.required ?? false,disabled:ref?false:old?.disabled ?? false};
    related.push(save({kind:'dimension',code:key,version:links.versions[key],values},data).record);
  }
  if (saleTerm!==undefined || purchaseTerm!==undefined) {
    if (stale('policy')) return null;
    const old=lookup('policy');
    const values={saleTerm:saleTerm??links.saleTerm,purchaseTerm:purchaseTerm??links.purchaseTerm,
      paymentMode:old?.paymentMode,staleDays:old?.staleDays,enforceFreshRates:old?.enforceFreshRates,showBalances:old?.showBalances};
    if (values.saleTerm!==links.saleTerm || values.purchaseTerm!==links.purchaseTerm)
      related.push(save({kind:'policy',code:'policy',version:links.versions.policy,values},data).record);
  }
  if (exceptionRole!==undefined) {
    if (stale('budget')) return null;
    if (!['','owner','accountant'].includes(exceptionRole)) invalid();
    if (exceptionRole!==links.exceptionRole)
      related.push({kind:'budget-policy',code:'budget-policy',version:links.versions.budget+1,exceptionRole});
  }
  let inventory;
  if ('enablePerpetualInventory' in fields || periodicFrom!==undefined) {
    if (stale('settings')) return null;
    const start=normalized.enablePerpetualInventory?'':date(periodicFrom);
    if ((data.accountingSettings?.periodicFrom || '')!==start)
      inventory={...data.accountingSettings,periodicFrom:start};
  }
  return {record:{...normalized,kind:'company',code,version},related,inventory};
}
