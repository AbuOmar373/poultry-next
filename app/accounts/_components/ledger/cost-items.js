import { COST_SOURCE_GROUPS } from '../../../../public/cost-items.js';
import { isExpenseItem } from '../../../../public/expense-items.js';
import { accountLabel } from './account-scope.js';

function labels(tr) {
  return {
    groups: {
      flock: tr('القطيع'), materials: tr('المواد المخزنية'), wages: tr('الأجور'),
      services: tr('الخدمات'), depreciation: tr('إهلاك الأصول'), flockLoad: tr('تحميل تهيئة القطيع'),
    },
    sources: {
      receipt: tr('استلام قطيع'), consumption: tr('استهلاك فعلي'), wages: tr('استحقاق الأجور'),
      service: tr('خدمة مورد'), depreciation: tr('إهلاك آلي'), flockLoad: tr('تحميل آلي للقطيع المنتج'),
    },
  };
}

export function liabilityLabel(state, source) {
  const code = source === 'wages' ? '212' : source === 'service' ? '211' : null;
  if (!code) return '';
  const row = state.chartOfAccounts?.find(a => a.code === code);
  return row ? accountLabel(row) : code + ' · ' + state.accounts[code][0];
}

export function render(ctx, exporting) {
  const { state, tr, E, panel, table, btn, eventBtn, csv, pill, refText } = ctx;
  const { groups, sources } = labels(tr);
  const headers = [tr('الرمز'), tr('الاسم'), tr('مجموعة التكلفة'), tr('مصدر التكلفة'), tr('الحالة')];
  const rows = state.costItems.map(item => [
    item.code, item.name, groups[item.group], sources[item.source], item.active ? tr('نشط') : tr('معطل'),
  ]);
  if (exporting) return csv('cost-items', headers, rows);
  return panel(tr('دليل بنود التكلفة'), tr('تعريف البند لا ينشئ قيدًا أو مستحقًا. يبقى البند المعطل في المستندات السابقة.'),
    table([...headers, ''], rows.map(([code, name, group, source, status], i) => [
      refText(code), E(name), E(group), E(source), pill(status, state.costItems[i].active ? 'closed' : 'neutral'),
      btn(tr('تعديل'), 'acc-costitem', code, 'small', 'edit'),
    ])),
    btn(tr('إضافة بند تكلفة'), 'acc-costitem', '', 'primary', 'plus') + eventBtn('expense', tr('استحقاق مصروف')));
}

export function open(ctx, action, code) {
  const { state, tr, E, sf, tf, nf, dialog, formHTML, field } = ctx;
  const item = state.costItems.find(row => row.code === code);
  if (code && !item) return;
  const { groups, sources } = labels(tr);
  const choices = (item ? [item.source] : ['service', 'wages']).map(source => [source, sources[source]]);
  const fields = [
    tf('name', tr('الاسم'), item?.name),
    sf('active', tr('الحالة'), [['yes', tr('نشط')], ['no', tr('معطل')]], item?.active === false ? 'no' : 'yes'),
    { ...sf('source', tr('مصدر التكلفة'), choices, item?.source ?? 'service'), disabled: !!item },
    { ...sf('costGroup', tr('مجموعة التكلفة'), Object.entries(groups)), disabled: true },
  ];
  const services = state.items.filter(row => row.code === item?.serviceItem || isExpenseItem(row, state.start))
    .map(row => [row.code, row.code + ' · ' + row.name]);
  const advanced = [
    { ...nf('sortOrder', tr('ترتيب العرض'), item?.sortOrder ?? 500, '1'), max: 9999 },
    sf('serviceItem', tr('صنف خدمة مرتبط'), services, item?.serviceItem, false),
  ];
  const options = `<details class="acc-options"><summary>${E(tr('إعدادات متقدمة'))}</summary>
    <div class="form-grid">${advanced.map(field).join('')}</div>
    <p class="callout"><strong>${E(tr('الربط المحاسبي'))}</strong> <span data-cost-account></span></p></details>`;
  const attrs = item ? `data-original="${E(item.code)}" data-version="${E(item.version)}"` : '';
  dialog(item ? tr('تعديل بند التكلفة') : tr('إضافة بند تكلفة'), code || tr('يُولّد الرمز تلقائيًا عند الحفظ.'),
    formHTML(action, fields, options, attrs));
  const form = document.getElementById(action);
  function update() {
    const { source, costGroup, serviceItem } = form.elements;
    costGroup.value = COST_SOURCE_GROUPS[source.value] ?? '';
    serviceItem.closest('.field').hidden = serviceItem.disabled = source.value !== 'service';
    const liability = liabilityLabel(state, source.value);
    form.querySelector('[data-cost-account]').textContent = liability
      ? liability + ' · ' + tr('تُحمّل التكلفة على التربية أو الإنتاج أو الإدارة بحسب الحركة وتاريخها.')
      : tr('يحدّد محرك التكلفة الحسابات تلقائيًا من المصدر.');
  }
  form.addEventListener('change', update);
  form.addEventListener('draft-restored', update);
  form.addEventListener('invalid', ({ target }) => {
    const section = target.closest('details');
    if (section) section.open = true;
  }, true);
  update();
}

export function payload(form, raw) {
  const { original, version } = form.dataset;
  const source = form.elements.source.value;
  const value = {
    name: raw.name, active: raw.active === 'yes', source, group: COST_SOURCE_GROUPS[source],
    sortOrder: Number(raw.sortOrder),
    ...(source === 'service' && raw.serviceItem && { serviceItem: raw.serviceItem }),
    ...(original && { version: Number(version) }),
  };
  return ['master', { kind: 'costItem', originalCode: original, value }];
}
