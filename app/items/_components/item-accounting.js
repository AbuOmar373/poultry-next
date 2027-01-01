import { centerLabel, postingCenter, postingCenterOptions } from '../../../public/center-options.js';
import { accountLabel } from '../../accounts/_components/ledger/account-scope.js';
import { restrictedAccounts } from '../../../public/account-types.js';
import { baseCurrency } from '../../../public/base-currency.js';
import { showDialog } from '../../../public/dialog-focus.js';
import { itemAccountAllowed, itemCenterFields } from '../../../public/item-accounting.js';
import { priceListKey, stockPriceLists } from '../../../public/stock-pricing.js';
import { STOCK } from '../../../public/periodic-inventory.js';

function defaultEditor(row, company, state, { tr, E, I, field }) {
  const accounts = state.chartOfAccounts ?? [];
  const blocked = restrictedAccounts(accounts);
  const centers = postingCenterOptions(state);
  const shared = name => `<div data-default-slot="${name}"></div>`;
  function override(name, label) {
    const options = itemCenterFields.includes(name)
      ? centers
      : accounts.filter(r => !blocked.has(r.code) && itemAccountAllowed(name, r)).map(r => [r.code, accountLabel(r)]);
    if (!itemCenterFields.includes(name) && row[name] && !options.some(([key]) => key === row[name])) options.push([row[name], row[name] + ' · ' + tr('معطّل')]);
    return field({ name, label, options, value:row[name], required:false, emptyLabel:'—' });
  }
  const pair = (name, label, control = override(name, label), enabledBy = '') =>
    `<div class="item-default-pair" ${enabledBy ? `data-deferred="${enabledBy}"` : ''}>
      <div class="item-inherited">
        <div><span>${E(label)}</span> <small data-source></small></div>
        <bdi data-inherited="${name}">—</bdi>
      </div>
      ${control}
    </div>`;
  const onlyOverride = content => `<div class="item-default-pair item-override-only">${content}</div>`;
  const group = (title, ...fields) => `<section class="item-default-group">
      <h3>${E(title)}</h3>${fields.join('')}</section>`;
  return `<dialog class="dialog" id="item-default-editor" aria-labelledby="item-default-title">
    <div class="dialog-head">
      <h2 id="item-default-title">${tr('تحرير الصف')} <bdi>#1</bdi></h2>
      <div class="actions">
        <button type="button" class="btn small danger" id="item-delete-default">${tr('حذف الصف')}</button>
        <button type="button" class="btn icon-only ghost" id="item-close-default" aria-label="${tr('إغلاق')}" autofocus>${I('close')}</button>
      </div>
    </div>
    <div class="dialog-body">
      <p class="caption">${tr('تظهر القيم الموروثة من مجموعة الصنف وإعدادات الشركة. املأ فقط الحقول التي تريد تخصيصها لهذا الصنف.')}</p>
      <div class="item-default-company">${tr('الشركة')} <span class="required-mark">*</span><bdi>${E(company)}</bdi></div>
      <div class="item-default-pair item-default-columns">
        <strong>${tr('الافتراضي الموروث')}</strong><strong>${tr('تجاوز الصنف')}</strong>
      </div>
      ${pair('defaultLocation', tr('المستودع'), shared('defaultLocation'))}
      ${pair('priceList', tr('قائمة الأسعار'), shared('priceList'))}
      ${pair('discountAccount', tr('حساب الخصم'))}
      ${pair('inventoryAccount', tr('حساب المخزون'))}
      ${onlyOverride(`<div class="item-inherited">${tr('عملة حساب المخزون')}<bdi id="item-inventory-currency"></bdi></div>`)}
      ${group(tr('المشتريات الافتراضية'),
        pair('buyingCostCenter', tr('مركز تكلفة المشتريات')),
        pair('supplier', tr('المورد'), shared('supplier')),
        pair('expenseAccount', tr('حساب النفقات')),
        pair('provisionalAccount', tr('حساب مؤقت (خدمة)')),
        pair('purchaseExpenseAccount', tr('حساب مصروفات الشراء')),
        pair('purchaseExpenseContraAccount', tr('حساب مقابل لمصروفات الشراء')),
        pair('expenseIncludedInValuation', tr('حساب المصروفات المضافة إلى المخزون')),
        pair('expenseIncludedInValuationContra', tr('حساب مقابل المصروفات المضافة إلى المخزون')),
        pair('purchasePriceVarianceAccount', tr('حساب انحراف سعر الشراء')),
        pair('manufacturingVarianceAccount', tr('حساب انحراف التصنيع')))}
      ${group(tr('القيم الافتراضية للمبيعات'),
        pair('sellingCostCenter', tr('مركز تكلفة المبيعات')), pair('incomeAccount', tr('حساب الدخل')))}
      ${group(tr('تكلفة البضاعة المباعة'), pair('costOfGoodsSoldAccount', tr('حساب تكلفة البضاعة المباعة')))}
      ${group(tr('إعدادات المحاسبة المؤجلة'),
        pair('deferredExpenseAccount', tr('حساب المصروفات المؤجلة'), undefined, 'enableDeferredExpense'),
        pair('deferredRevenueAccount', tr('حساب الإيرادات المؤجلة'), undefined, 'enableDeferredRevenue'))}
      <div class="form-foot"><button type="button" class="btn primary" id="item-default-done">${tr('تم')}</button></div>
    </div>
  </dialog>`;
}

export function itemAccounting(item, state, ui) {
  const { tr, E, I, field, check, section } = ui;
  const company = state.professional?.find(r => r.kind === 'company')?.name || state.name;
  const row = item.itemDefaults?.[0] ?? {};
  const present = row.company || item.defaultLocation || item.supplier;
  const prices = new Map();
  for (const list of [...state.items.map(r => r.itemDefaults?.[0]?.priceList),
    ...stockPriceLists(state,'sale'), ...stockPriceLists(state,'purchase')])
    if (list) prices.set(priceListKey(list),list);
  const grid = `<div class="item-defaults">
    <input type="hidden" name="itemDefaultCompany" value="${present ? 'company' : ''}">
    <div id="item-default-columns" class="actions" hidden>
      <strong>${tr('الأعمدة الظاهرة')}</strong>
      <label class="item-check"><input type="checkbox" data-column="warehouse" checked>${tr('المستودعات')}</label>
      <label class="item-check"><input type="checkbox" data-column="prices" checked>${tr('قائمة الأسعار')}</label>
    </div>
    <div class="table-wrap">
      <table class="compact" aria-label="${tr('البند الافتراضي')}">
        <thead><tr>
          <th><input type="checkbox" data-select-default aria-label="${tr('تحديد الكل')}"></th>
          <th>#</th><th>${tr('الشركة')} <span class="required-mark">*</span></th>
          <th>${tr('المستودعات')}</th><th>${tr('قائمة الأسعار')}</th>
          <th><button type="button" id="item-grid-settings" class="btn ghost icon-only"
            aria-label="${tr('الأعمدة الظاهرة')}" aria-expanded="false" aria-controls="item-default-columns">${I('settings')}</button></th>
        </tr></thead>
        <tbody>
          <tr id="item-defaults-empty"><td colspan="6">${I('box')}${tr('لا توجد صفوف')}</td></tr>
          <tr id="item-default-row">
            <td><input type="checkbox" data-select-default aria-label="${tr('تحديد الصف')}"></td>
            <td>1</td><td><bdi>${E(company)}</bdi></td>
            <td>${field({ name:'defaultLocation', label:tr('المستودع'), value:item.defaultLocation, required:false,
              emptyLabel:'—', options:state.locations.map(r => [r.code, r.name]) })}</td>
            <td>${field({ name:'priceList', label:tr('قائمة الأسعار'), value:row.priceList,
              required:false, list:prices.size ? 'item-price-lists' : undefined })}</td>
            <td><button type="button" class="btn ghost icon-only" id="item-edit-default"
              aria-label="${tr('تحرير الصف')}" aria-haspopup="dialog">${I('edit')}</button></td>
          </tr>
        </tbody>
      </table>
    </div>
    <datalist id="item-price-lists">${[...prices.values()].map(p => `<option value="${E(p)}"></option>`).join('')}</datalist>
    <button type="button" class="btn small" id="item-add-default">${I('plus')}${tr('إضافة صف')}</button>
    <button type="button" class="btn small danger" id="item-remove-default" hidden>${tr('حذف الصف')}</button>
    ${defaultEditor(row, company, state, ui)}
  </div>`;
  const deferral = (flag, label, hint, months, title) => `<div class="item-stack">
    ${check(item, flag, label, false, hint)}
    <div data-deferred="${flag}">${field({ name:months, label:title, type:'number', min:0, step:1,
      required:false, value:item[months] ?? 0 })}</div>
  </div>`;
  return section(tr('البند الافتراضي'), grid) + section(tr('المحاسبة المؤجلة'),
    deferral('enableDeferredExpense', tr('تمكين المصروفات المؤجلة'),
      tr('يُوزّع مصروف الصنف على عدة أشهر، مثل تأمين مدفوع مقدمًا أو ترخيص برنامج سنوي.'),
      'deferredExpenseMonths', tr('عدد الأشهر (المصروفات)')),
    deferral('enableDeferredRevenue', tr('تمكين الإيرادات المؤجلة'),
      tr('يُعترف بإيراد الصنف على مدى عدة أشهر، مثل اشتراك سنوي مدفوع مقدمًا.'),
      'deferredRevenueMonths', tr('عدد الأشهر (الإيرادات)')),
    `<p class="field full caption">${tr('تُحفظ الحسابات ومدد التأجيل مع الصنف. لا تتغير قيود الفواتير ولا يُنشأ جدول تأجيل تلقائيًا.')}</p>`);
}

// Resolve labels when the row is opened. Keep inherited values separate from
// the editable fields so a change of group doesn't overwrite the draft.
function showInherited(editor, state, groupCode, tr) {
  const groups = new Map(state.itemGroups.map(g => [g.code, g]));
  const group = groups.get(groupCode);
  const accounts = new Map((state.chartOfAccounts ?? []).map(a => [a.code, accountLabel(a)]));
  const centerRef = state.professional?.find(r => r.kind === 'dimension' && r.code === 'center' && !r.disabled)?.defaultRef;
  const center = state.setup?.find(r => postingCenter(r) && r.ref === centerRef);
  const profile = state.professional?.find(r=>r.kind==='company') ?? {};
  const values = {
    inventoryAccount: accounts.get(profile.defaultInventoryAccount || STOCK[group?.stockGroup]),
    incomeAccount: accounts.get(profile.defaultIncomeAccount || '405'),
    costOfGoodsSoldAccount: accounts.get('518'),
    discountAccount: accounts.get(profile.defaultDiscountAccount),
    expenseAccount: accounts.get(profile.defaultExpenseAccount),
    provisionalAccount: profile.enableProvisionalAccountingForNonStockItems && accounts.get(profile.defaultProvisionalAccount),
    purchaseExpenseAccount: accounts.get(profile.purchaseExpenseAccount),
    purchaseExpenseContraAccount: accounts.get(profile.purchaseExpenseContraAccount),
    expenseIncludedInValuation: accounts.get(profile.expensesAddedToStockAccount),
    expenseIncludedInValuationContra: accounts.get(profile.expensesAddedToStockContraAccount),
    purchasePriceVarianceAccount: accounts.get(profile.defaultPurchasePriceVarianceAccount),
    manufacturingVarianceAccount: accounts.get(profile.defaultManufacturingVarianceAccount),
    deferredExpenseAccount: accounts.get(profile.defaultDeferredExpenseAccount || 'AC1'),
    deferredRevenueAccount: accounts.get(profile.defaultDeferredRevenueAccount || 'AC2'),
    buyingCostCenter: center && centerLabel(center),
    sellingCostCenter: center && centerLabel(center),
  };
  for (let current = group; current; current = groups.get(current.parent)) {
    values.supplier ||= current.supplier;
    values.defaultLocation ||= state.locations.find(r => r.code === current.defaultLocation)?.name;
  }
  const groupLocation=values.defaultLocation;
  values.defaultLocation ||= state.locations.find(r=>r.code===profile.defaultWarehouse)?.name;
  for (const cell of editor.querySelectorAll('[data-inherited]')) {
    const name = cell.dataset.inherited;
    const fromGroup = name==='inventoryAccount' && !profile.defaultInventoryAccount ||
      name==='defaultLocation' && groupLocation || name==='supplier';
    cell.textContent = values[name] || '—';
    cell.parentElement.querySelector('[data-source]').textContent = values[name]
      ? '(' + (fromGroup ? tr('مجموعة الصنف') : tr('الشركة')) + ')' : '';
  }
}

export function mountItemAccounting(form, { farm, tr, markDirty, confirmAction }) {
  // The workspace may call mounted again after restoring translated drafts.
  if (form.syncItemDefaults) return form.syncItemDefaults();
  const get = id => form.querySelector('#item-' + id);
  const inputs = form.elements;
  const editor = get('default-editor');
  const selected = form.querySelectorAll('[data-select-default]');
  const company = inputs.itemDefaultCompany;

  function sync() {
    const present = !!company.value;
    get('default-row').hidden = !present;
    get('defaults-empty').hidden = present;
    get('add-default').hidden = present;
    for (const input of selected) {
      input.disabled = !present;
      if (!present) input.checked = false;
    }
    get('remove-default').hidden = !selected[0].checked;
    for (const block of form.querySelectorAll('[data-deferred]')) {
      block.hidden = !inputs[block.dataset.deferred].checked;
      block.querySelector('input, select').disabled = block.hidden || inputs.isFixedAsset.checked;
    }
    get('inventory-currency').textContent = inputs.inventoryAccount.value ? baseCurrency(farm()) : '—';
  }
  form.syncItemDefaults = sync;
  sync();

  get('grid-settings').onclick = event => {
    const columns = get('default-columns');
    columns.hidden = !columns.hidden;
    event.currentTarget.setAttribute('aria-expanded', String(!columns.hidden));
  };
  get('add-default').onclick = () => {
    company.value = 'company';
    sync();
    markDirty(form);
    get('edit-default').focus();
  };
  for (const input of selected) input.onchange = () => {
    for (const other of selected) other.checked = input.checked;
    sync();
  };
  form.addEventListener('input', ({ target }) => {
    if (target.name === 'supplier' && target.value && !inputs.isFixedAsset.checked) company.value = 'company';
    if (['supplier', 'inventoryAccount', 'enableDeferredRevenue', 'enableDeferredExpense', 'isFixedAsset'].includes(target.name)) sync();
  });

  // Move the actual fields so quick warehouse creation and the supplier's
  // party reference work identically in the grid, purchasing tab and dialog.
  const places = new Map();
  function open() {
    if (editor.open || !company.value) return;
    showInherited(editor, farm(), inputs.group.value, tr);
    for (const slot of editor.querySelectorAll('[data-default-slot]')) {
      const control = inputs[slot.dataset.defaultSlot].closest('.field');
      const marker = document.createComment(slot.dataset.defaultSlot);
      places.set(control, marker);
      control.before(marker);
      slot.append(control);
    }
    showDialog(editor);
    editor.scrollTop = 0;
  }
  editor.onclose = () => {
    for (const [control, marker] of places) marker.replaceWith(control);
    places.clear();
  };
  editor.reopen = () => {
    const next = document.getElementById('item-form');
    if (next) next.reopenItemDefault = true;
  };
  get('edit-default').onclick = open;
  get('close-default').onclick = get('default-done').onclick = () => editor.close();
  editor.onkeydown = event => {
    if (event.key === 'Enter' && event.target.matches('input') && !event.defaultPrevented && !event.isComposing) {
      event.preventDefault();
      editor.close();
    }
  };
  get('remove-default').onclick = get('delete-default').onclick = async () => {
    if (!await confirmAction(tr('حذف الإعدادات الافتراضية لهذا الصنف، بما فيها المستودع والمورد؟'))) return;
    if (editor.open) editor.close();
    for (const input of form.querySelectorAll('.item-defaults select, .item-defaults input:not([type=checkbox])'))
      input.value = '';
    inputs.supplier.value = '';
    sync();
    markDirty(form);
    get('add-default').focus();
  };
}
