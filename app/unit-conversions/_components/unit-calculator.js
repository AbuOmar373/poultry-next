import { calculatorUnits, calculatorTargets, calculateConversion } from './unit-calculator-math.js';
import { focusDialogField } from '../../../public/dialog-focus.js';
import { formulaText } from '../../../public/conversion-formulas.js';
import { normalizeNumber } from '../../../public/conversion-factors.js';
import { findUnit } from '../../units/_components/units.js';

// Draft labels can be new units (e.g. a feed bag). Give them local identifiers
// only for this preview, without adding them to the farm or other items.
function withDraftUnits(data, draft) {
  const units = [...data.units];
  for (const name of [draft.unit, ...draft.uoms.map((row) => row.unit)]) {
    if (name && !findUnit(data, name)) units.push({ name, code: '@draft-' + units.length, enabled: true });
  }
  return { ...data, units };
}

export function createUnitCalculator({ tr, E, I, field, dialog, farm, preset, canCreate }) {
  const compare = (a, b) => a.name.localeCompare(b.name, document.documentElement.lang, { numeric: true });
  function options(select, units, preferred, group = false) {
    const sorted = [...units].sort((a, b) => (group &&
      (a.category || '').localeCompare(b.category || '', document.documentElement.lang)) || compare(a, b));
    const groups = new Map();
    const list = document.createDocumentFragment();
    for (const unit of sorted) {
      let parent = list;
      if (group && unit.category) {
        if (!groups.has(unit.category)) {
          const section = document.createElement('optgroup');
          section.label = unit.category;
          groups.set(unit.category, section);
          list.append(section);
        }
        parent = groups.get(unit.category);
      }
      const symbol = unit.symbol && unit.symbol !== unit.name ? ' · ' + unit.symbol : '';
      parent.append(new Option(unit.name + symbol, unit.code));
    }
    select.replaceChildren(list);
    select.disabled = !units.length;
    const code = preferred.find((id) => id && units.some((u) => u.code === id));
    if (code) select.value = code;
  }

  return function open(previous) {
    const initial = preset();
    const { draft, factor } = initial;
    const saved = farm();
    // Inline creation replaces the farm's arrays. Read the latest snapshot
    // without dropping an unsaved factor from the underlying editor.
    function catalog() {
      const data = farm();
      return factor ? { ...data, unitConversions: [
        ...data.unitConversions.filter((row) => row.code !== factor.code), factor,
      ] } : data;
    }
    const items = saved.items.filter((row) => row.code !== draft?.code && (!row.disabled || row.code === initial.item));
    if (draft) items.unshift(draft);
    const selected = previous ?? initial;
    const choice = (id, label, extra = {}) => field({
      id: 'calculator-' + id, name: id, label, required: false, options: [], ...extra,
    });
    dialog(tr('حاسبة التحويل'), '', `<form id="unit-calculator" autocomplete="off" novalidate>
      ${choice('item', tr('الصنف'), {
        emptyLabel: tr('تحويل عام بين الوحدات'), value: selected.item,
        options: items.sort(compare).map((row) => [row.code,
          row.name + ' · ' + (row === draft ? tr('مسودة الصنف') : row.code)]),
      })}
      <div class="calculator-pair">
        ${choice('from', tr('من'))}
        <button type="button" class="btn icon-only" id="calculator-swap" title="${tr('تبديل الوحدتين')}"
          aria-label="${tr('تبديل الوحدتين')}">${I('convert')}</button>
        ${choice('to', tr('إلى'))}
      </div>
      ${field({ id: 'calculator-quantity', name: 'quantity', label: tr('الكمية'), required: false,
        value: selected.quantity ?? '1', inputMode: 'decimal', maxLength: 40 })}
      <div class="calculator-answer">
        <label for="calculator-result">${tr('نتيجة التحويل')}</label>
        <output id="calculator-result" for="calculator-quantity calculator-from calculator-to calculator-item"
          aria-live="polite" aria-atomic="true"></output>
        <div class="calculator-info"></div>
      </div>
    </form>`);
    const form = document.getElementById('unit-calculator');
    const picker = form.elements.namedItem('item');
    // An edited draft can share the code of the saved item. Its label and
    // units belong to the current editor, not the saved search index.
    if (draft) {
      const option = Array.from(picker.options).find((row) => row.value === draft.code);
      if (option) option.dataset.draft = 'true';
    }
    const { from, to, quantity } = form.elements;
    const swap = form.querySelector('#calculator-swap');
    const output = form.querySelector('output');
    const info = form.querySelector('.calculator-info');
    let data, item, base;
    const unit = (id) => findUnit(data, '', id);
    function calculate() {
      const source = unit(from.value), target = unit(to.value);
      const amount = normalizeNumber(quantity.value);
      const ready = !!source && !!target;
      swap.disabled = !ready;
      const result = amount && ready && calculateConversion(data, item, source.code, target.code, amount);
      const invalid = Boolean(amount && ready && !result);
      const temperature = source?.categoryCode === 'temperature';
      quantity.inputMode = temperature ? 'text' : 'decimal';
      const notes = [];
      if (factor || (draft && item === draft)) notes.push(tr('تستخدم الحاسبة التعديلات غير المحفوظة.'));
      if (result?.formula) {
        notes.push(`<bdi dir="ltr">${E(formulaText(result.formula))}</bdi>`);
        if (!temperature) notes.push(tr('يُحسب الطول الموجي باستخدام سرعة الضوء في الفراغ.'));
      }
      if ([source, target].some((u) => (u?.standardCode ?? u?.code) === 'voltAmpere'))
        notes.push(tr('يساوي الفولت أمبير واطًا واحدًا فقط عندما يكون معامل القدرة 1.'));
      info.innerHTML = notes.map((note) => `<small>${note}</small>`).join('');
      let message = '';
      if (source && !to.options.length) message = item ? tr('أضف وحدة أخرى ومعاملها في تبويب وحدات القياس للصنف.') :
        tr('لا يوجد تحويل لهذه الوحدة. اختر صنفًا له معامل خاص أو أضف معامل تحويل.');
      else if (invalid) {
        if (!/^[+-]?\d+(?:\.\d{1,18})?$/.test(amount)) message = tr('أدخل عددًا صالحًا حتى 18 منزلة عشرية.');
        else if (temperature) message = tr('أدخل درجة حرارة تساوي الصفر المطلق أو تزيد عليه.');
        else if (source.categoryCode === 'frequencyAndWavelength') message = tr('أدخل قيمة موجبة للتردد أو الطول الموجي.');
        else message = tr('التحويل غير متاح. راجع تفعيل الوحدتين وفئتيهما.');
      }
      quantity.setAttribute('aria-invalid', String(invalid));
      output.classList.toggle('bad', !!message);
      if (!result) output.textContent = message || '—';
      else output.innerHTML = `<bdi dir="ltr">${result.approximate ? '≈ ' : ''}${E(result.value)}</bdi> <bdi>${E(target.name)}</bdi>`;
    }

    function targets(preferred, clearTo = false) {
      const rows = from.value ? calculatorTargets(data, item, from.value) : [];
      options(to, rows, [preferred, base, 'gram', 'kg', rows[0]?.code]);
      if (clearTo) to.selectedIndex = -1;
      const reference = findUnit(farm(), '', item ? base : from.value);
      form.unitBase = reference?.enabled && reference.categoryCode ? reference : undefined;
      if (from.value && form.unitBase && canCreate()) to.disabled = false;
      calculate();
    }
    function setup(selection = {}) {
      item = draft && draft.code === picker.value ? draft : farm().items.find((row) => row.code === picker.value);
      data = draft && item === draft ? withDraftUnits(catalog(), draft) : catalog();
      const units = calculatorUnits(data, item);
      base = item ? findUnit(data, item.unit, item.unitCode)?.code : undefined;
      const purchase = item && findUnit(data, item.purchaseUom)?.code;
      const sale = item && findUnit(data, item.salesUom)?.code;
      const category = selection.categoryCode && units.find((row) => row.categoryCode === selection.categoryCode);
      const preferred = selection.fromCode || (!item && selection.toCode ? calculatorTargets(data, null, selection.toCode)[0]?.code : '');
      options(from, units, [preferred, purchase, base, category?.code, 'kg'], !item);
      if (selection.clearFrom) from.selectedIndex = -1;
      targets(selection.toCode || (from.value === purchase ? sale : undefined), selection.clearTo);
    }
    form.selectNewUnit = (control, unit) => {
      setup({ fromCode: control === from ? unit.code : from.value, toCode: control === to ? unit.code : to.value });
      control.focus();
    };
    form.addEventListener('submit', (event) => { event.preventDefault(); event.stopPropagation(); });
    picker.addEventListener('change', () => setup({ clearFrom: !picker.value }));
    from.addEventListener('change', () => {
      if (!item) data = catalog();
      targets(to.value);
    });
    to.addEventListener('change', calculate);
    quantity.addEventListener('input', calculate);
    swap.addEventListener('click', () => {
      const before = from.value;
      from.value = to.value;
      targets(before);
    });
    form.closest('dialog').reopen = () => open({
      item: picker.value, fromCode: from.value, toCode: to.value, quantity: quantity.value,
      // A deliberate clear should survive a live update. An empty list can
      // still acquire a default when a conversion becomes available.
      clearFrom: from.options.length > 0 && !from.value,
      clearTo: to.options.length > 0 && !to.value,
    });
    setup(selected);
    focusDialogField(quantity, { preventScroll: true, select: true });
  };
}
