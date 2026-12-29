import {ledgerDate} from '../../../public/ledger-filters.js';
import {farmRoute} from '../../../public/farm-routes.js';

export async function submitBankFilters(ui,open,form,raw) {
  const {model,i18n:{tr}}=ui;
  const {bfFrom:from,bfTo:to,bankAccount,...fields}=raw;
  const warn=()=>{form.querySelector('[role=alert]').textContent=tr('راجع الحساب والفترة وفلاتر الحركات البنكية.');};
  if (!ledgerDate(from) || !ledgerDate(to) || from>to || from<model.state.start || model.mode==='live' && to>ui.format.today() ||
    raw.bfMin && raw.bfMax && Number(raw.bfMin)>Number(raw.bfMax)) return warn();
  const previous=model.accountingPath;
  const query=new URLSearchParams(previous.split('?')[1]);
  const params=new URLSearchParams({bfFrom:from,bfTo:to});
  if (query.get('desk')==='professional') params.set('desk','professional');
  if (bankAccount?.startsWith('fx:')) params.set('fxAccount',bankAccount.slice(3));
  else if (bankAccount) params.set('account',bankAccount);
  for (const [key,value] of Object.entries(fields)) if (value) params.set(key,value);
  const reconcile=form.id==='acc-br-filters';
  const summary=form.id==='acc-bc-filters';
  if (summary && !bankAccount) return warn();
  if (reconcile && !fields.brBasis) {
    params.delete('brFrom');
    params.delete('brTo');
  }
  if (reconcile && fields.brBasis && (!ledgerDate(fields.brFrom) || !ledgerDate(fields.brTo) ||
      fields.brFrom>fields.brTo)) return warn();
  const page=summary?'bank-clearance-summary':reconcile?'bank-reconciliation':'bank-feed';
  const route=farmRoute('/accounts/'+page+'?'+params);
  if (route.params.has('bfInvalid')) return warn();
  const month=model.month;
  if (reconcile || summary || month<to.slice(0,7) || from<(model.state.bankFeed?.from || month+'-01')) {
    model.accountingPath=route.url;
    if (month<to.slice(0,7)) model.month=to.slice(0,7);
    try {await ui.workspace.refresh();}
    catch (err) {model.month=month;model.accountingPath=previous;throw err;}
  }
  return open(route.url,false);
}

const selection='.bf-desk input[data-bf-check]:checked';
export const bankSelected=root=>Array.from(root.querySelectorAll(selection),el=>el.value);
const lastSelected=new WeakMap();
export function bankSelection(root,event) {
  if (!event.target.matches?.('[data-bf-check],[data-bf-all]')) return;
  const desk=event.target.closest('.bf-desk');
  if (!desk) return;
  const last=lastSelected.get(desk);
  const boxes=Array.from(desk.querySelectorAll('input[data-bf-check]'));
  const all=desk.querySelector('[data-bf-all]');
  if (event.target===all) {
    for (const box of boxes) box.checked=all.checked;
    lastSelected.delete(desk);
  } else if (last && event.shiftKey) {
    const a=boxes.indexOf(last),b=boxes.indexOf(event.target);
    if (a>=0 && b>=0) for (const checkbox of boxes.slice(Math.min(a,b),Math.max(a,b)+1))
      checkbox.checked=event.target.checked;
  }
  if (event.target!==all) lastSelected.set(desk,event.target);
  const checked=bankSelected(root);
  if (all) {
    all.checked=checked.length===boxes.length;
    all.indeterminate=checked.length>0 && !all.checked;
  }
  const group=root.querySelector('.bf-selection');
  if (!group) return;
  group.hidden=!checked.length;
  group.querySelector('[data-bf-count]').textContent=String(checked.length);
  const first=desk.querySelector(selection);
  const transfer=group.querySelector('[data-action=acc-feed-transfer]');
  if (transfer) transfer.hidden=first?.dataset.transfer!=='1';
}

export function bankShortcut(root,event) {
  if (event.defaultPrevented || event.repeat || !(event.ctrlKey || event.metaKey)) return;
  const desk=root.querySelector('.bf-desk');
  if (!desk) return;
  const key=event.code;
  const dialog=root.querySelector('dialog[open]');
  if (dialog) {
    const form=dialog.querySelector('form[id^="acc-feed-"]');
    if (form && key==='KeyS' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      if (!form.querySelector('[type=submit]')?.disabled) form.requestSubmit();
    }
    return;
  }
  if (event.target.closest?.('input:not([type=checkbox]),select,textarea,[contenteditable]')) return;
  let control;
  if (key==='KeyZ') control=desk.querySelector('.bf-nav a[href*="bfView=history"]');
  else if (key==='KeyG' && event.shiftKey) control=desk.querySelector('[data-action=acc-feed-rule-preferences]');
  else {
    const kind=({KeyB:'entry',KeyI:'transfer',KeyP:'payment',KeyR:event.altKey?'apply':''})[key];
    if (!kind) return;
    const selected=desk.querySelectorAll(selection);
    const group=selected.length?kind==='apply'?(selected.length===1 && selected[0].closest('tr')):
      desk.querySelector('.bf-selection'):desk.querySelector('[data-bf-focus]');
    control=group?.querySelector?.('[data-action="acc-feed-'+kind+'"]:not([hidden])');
  }
  if (control) {event.preventDefault();control.click();}
}
