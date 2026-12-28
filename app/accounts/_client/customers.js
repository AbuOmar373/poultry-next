import {ledgerDate} from '../../../public/ledger-filters.js';
import {customerSelections,statementItems} from '../../../public/customer-filters.js';
import {ageingRanges} from '../../../public/receivable-filters.js';

export async function submitCustomers(ui,open,form) {
  const {model,i18n:{tr}}=ui;
  const warn=text=>{form.querySelector('[role=alert]').textContent=text;};
  const data=new FormData(form);
  const payable=model.accountingPath.split('?')[0]==='/accounts/suppliers';
  const changeType=payable && form.dataset?.type && form.dataset.type!==data.get('csType');
  const params=new URLSearchParams();
  if (new URLSearchParams(model.accountingPath.split('?')[1]).get('desk')==='professional')
    params.set('desk','professional');
  const from=data.get('glFrom'),to=data.get('glTo');
  if (!ledgerDate(from) || !ledgerDate(to) || from>to || from<model.state.start || model.mode==='live' && to>ui.format.today())
    return warn(tr('اختر فترة صحيحة ضمن تواريخ الدفتر.'));
  const mode=data.get('csMode');
  for (const key of ['glFrom','glTo','csMode','book','account']) if (data.get(key)) params.set(key,data.get(key));
  if (payable && data.get('csType')) params.set('csType',data.get('csType'));
  if (changeType) params.delete('account');
  if (mode==='ledger') {
    params.set('groupBy',data.get('groupBy'));
    params.set('glCurrency',data.get('glCurrency'));
  }
  if (mode!=='summary') {
    const ranges=ageingRanges(data.get('arRanges'));
    if (!ranges) return warn(tr('أدخل حدودًا متزايدة للأعمار وافصل بينها بفواصل.'));
    params.set('arRanges',ranges.join(','));
    params.set('arBasis',data.get('arBasis'));
  }
  const flags=data.getAll('csFlags');
  if (flags.includes('net') && mode==='ledger' && data.get('groupBy')!=='consolidated')
    return warn(tr('اختر التجميع حسب السند الموحّد لعرض صافي الذمم.'));
  if (flags.length) params.set('csFlags',flags.join(','));
  const lists={};
  for (const list of form.querySelectorAll('[data-tb-multi]')) {
    const key=list.dataset.tbMulti;
    if (changeType && ['party','supplierGroup','termRef'].includes(key)) continue;
    const values=data.getAll(key);
    if (key==='party' && values.length===1) params.set('party',values[0]);
    else if (values.length) lists[key]=values;
  }
  if (Object.keys(lists).length) {
    const json=JSON.stringify(lists);
    if (!Object.keys(customerSelections(json,payable)).length) return warn(tr('قلّل عدد الاختيارات ثم أعد المحاولة.'));
    params.set('csMulti',json);
  }
  let end=to.slice(0,7);
  if (mode===statementItems(payable) && flags.includes('future') && model.state.lastPostingMonth>end) end=model.state.lastPostingMonth;
  if (end>model.month) {
    const before=model.month;
    model.month=end;
    try {await ui.workspace.refresh();}
    catch (error) {model.month=before;throw error;}
  }
  return open((payable?'/accounts/suppliers?':'/accounts/customers?')+params,false);
}
