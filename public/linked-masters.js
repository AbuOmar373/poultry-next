import { isExpenseItem } from './expense-items.js';

// Only offer masters that can be selected immediately. In particular,
// a flock, outstanding invoice or asset needs its own accounting event.
export function linkedMasterKind(control) {
  if (control.id === 'calculator-item') return 'item';
  const form = control.form?.id;
  if (control.id === 'item-variantOf' || (form === 'item-form' && control.name === 'variantOf')) return 'template';
  if (control.name === 'defaultLocation' && (form === 'group-form' || form === 'item-form')) return 'location';
  if (form === 'linked-asset-form' && control.name === 'barn') return 'barn';
  if ((form === 'acc-lines-sale' || form === 'acc-lines-purchase') && /^item_[1-9]\d*$/.test(control.name)) return 'item';
  if ((form === 'acc-ptax-item-tax' || form === 'acc-ptax-tax-rule') && control.name === 'item') return 'item';
  if (form === 'acc-costitem' && control.name === 'serviceItem') return 'item';
  if (form !== 'event-form') return;
  if (control.name === 'cashAccount' && ['pay', 'receive'].includes(control.form.dataset?.type)) return 'account';
  if (control.name === 'assetItem' && ['asset', 'open_asset'].includes(control.form.dataset?.type)) return 'item';
  if (control.name === 'item' || control.name === 'barn') return control.name;
  if (control.name === 'location' || control.name === 'to') return 'location';
}

function label(kind, control, record) {
  if (kind === 'account') return (record.number || record.code) + ' · ' + record.name;
  if (kind === 'location') return record.name;
  if (control.id === 'calculator-item') return record.name + ' · ' + record.code;
  const showUnit = kind === 'item' && control.form?.id === 'event-form';
  return record.code + ' · ' + record.name + (showUnit ? ' (' + record.unit + ')' : '');
}

export function createLinkedMasters({ tr, entryLanguage, E, dialog, formHTML, tf, sf, itemDesk, farm, onBarnAdded }) {
  function open(kind, control, query = '') {
    if (!kind || linkedMasterKind(control) !== kind || !control.isConnected || control.matches(':disabled')) return;
    const overlay = document.createElement('dialog');
    overlay.id = 'linked-master-overlay';
    overlay.className = 'dialog';
    overlay.addEventListener('close', () => overlay.remove(), { once: true });
    document.getElementById('dialog').after(overlay);
    if (kind === 'item' || kind === 'template') {
      itemDesk.quick(overlay, query.trim(), kind === 'template', control);
    } else if (kind === 'account') {
      const fields = [
        { ...tf('name', tr('اسم الحساب'), query.trim()), id: 'linked-name', full: true },
        { ...sf('accountType', tr('نوع الحساب'), [['Bank', tr('حساب بنكي')], ['Cash', tr('صندوق نقدي')]]),
          id: 'linked-account-type' },
        { ...tf('number', tr('رقم الحساب'), '', false, tr('اتركه فارغًا للترقيم التلقائي.')),
          id: 'linked-number', maxLength: 50 },
      ];
      dialog(tr('إضافة حساب بنك أو صندوق'),
        control.form.dataset.type === 'receive' ? tr('يبدأ الحساب برصيد صفر.') :
          tr('يبدأ الحساب برصيد صفر. أضف رصيدًا قبل السداد منه.'),
        formHTML('linked-master-form', fields, '<input type="hidden" name="group" value="asset">', 'data-kind="account"'),
        overlay);
    } else {
      const firstBarn = kind === 'barn' && !farm().barns.length;
      const fields = [
        { ...tf('code', tr('الرمز'), firstBarn ? 'H01' : '', true, tr('استخدم رمزًا ثابتًا لا يعاد استخدامه.')),
          id: 'linked-code', maxLength: 50 },
        { ...tf('name', tr('الاسم'), query.trim()), id: 'linked-name' },
      ];
      dialog(
        kind === 'barn' ? tr('تعريف حظيرة') : tr('تعريف مستودع / صومعة'),
        entryLanguage(),
        formHTML('linked-master-form', fields, '', `class="item-quick" data-kind="${E(kind)}"`),
        overlay,
      );
    }
    overlay.querySelector('form').linkedControl = control;
  }

  function saved(form, record) {
    const control = form.linkedControl;
    const kind = form.dataset.kind;
    const data = farm();
    if (!data || !control?.isConnected || !form.isConnected) return;
    const key = { item: 'items', barn: 'barns', location: 'locations', account: 'chartOfAccounts' }[kind];
    data[key] = [...data[key], record];
    if (kind === 'account') {
      data.accounts[record.code] = [record.name, record.group];
      data.balances[record.code] = 0;
    }
    // All invoice lines or both ends of a transfer see the new record. Only the initiating
    // control changes selection. Reuse normal handlers for defaults and rates.
    const targetKind = kind === 'item' && record.hasVariants ? 'template' : kind;
    form.closest('dialog').close();
    if (linkedMasterKind(control) !== targetKind) return;
    if (control.name === 'serviceItem' && !isExpenseItem(record, data.start)) return;
    for (const field of control.form?.querySelectorAll('select') ?? [control]) {
      if (linkedMasterKind(field) === targetKind)
        field.add(new Option(label(targetKind, field, record), record.code));
    }
    control.value = record.code;
    if (kind === 'barn') onBarnAdded?.(control.form, record);
    control.dispatchEvent(new Event('input', { bubbles: true }));
    if (control.isConnected) {
      control.dispatchEvent(new Event('change', { bubbles: true }));
      control.focus({ preventScroll: true });
    }
  }
  return { open, saved };
}
