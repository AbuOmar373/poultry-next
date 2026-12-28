import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
export function createAllocation(ui) {
  const { model } = ui;
  const { finance } = ui.permissions;
  const { endMonth, today, E, F } = ui.format;
  const { toast, refText, barnName } = ui.widgets;
  const { tr } = ui.i18n;
  const { field, sf } = ui.fields;
  const { sharePercent } = ui.assets;

  function assetEditDialog(code, target) {
    const asset = model.state.assets.find((row) => row.code === code);
    if (!asset || asset.disposed || !finance()) return;
    const first = [model.month + '-01', model.state.start, asset.versionDate].sort().at(-1);
    const last = model.mode === 'live' && endMonth(model.month) > today() ? today() : endMonth(model.month);
    if (first <= model.state.closedThrough || first > last) return toast(tr('اختر شهرًا مفتوحًا لتعديل الأصول.'), true);
    ui.events.eventDialog('asset_edit', {
      date: first,
      code,
      name: asset.name,
      category: asset.category,
      amount: (asset.cost / moneyScale(model.state)).toFixed(currencyPrecision(model.state)),
      residual: (asset.residual / moneyScale(model.state)).toFixed(currencyPrecision(model.state)),
      lifeMonths: asset.lifeMonths,
      allocationScope: asset.allocationScope,
      barn: asset.barn ?? '',
    }, asset, target);
    const form = (target ?? document.getElementById('dialog')).querySelector('form');
    form.dataset.previousRef = asset.versionRef;
    form.elements.date.min = first;
    form.elements.date.max = last;
  }
  function shareRow({ code, name }, i, weights = new Map(), custom = false) {
    return `
      <div class="share-row">
        <label>
          <input type="checkbox" name="include-${E(code)}" data-barn-code="${E(code)}" ${weights.has(code) ? 'checked' : ''}>
          <span>${refText(code)} <bdi>${E(name)}</bdi></span>
        </label>
        <span class="equal-share"></span>
        <label class="custom-share">
          <span class="screen-reader-only">${E(tr('النسبة'))} · ${E(name)} ${E(code)}</span>
          <input type="number" id="share-${i}" name="percent-${E(code)}" min="0.01" max="99.99" step="0.01" inputmode="decimal" dir="ltr"
            value="${custom && weights.has(code) ? weights.get(code) / 100 : ''}">
          <span aria-hidden="true">%</span>
        </label>
      </div>`;
  }
  function assetAllocationFields(asset) {
    const weights = new Map(asset?.allocations.map((row) => [row.barn, row.weight]));
    const custom = asset?.allocationScope === 'multiple' && asset.allocations.some((row) => row.weight !== 1);
    const snapshot = asset?.allocationScope === 'farm';
    const refresh = snapshot && weights.size < model.state.barns.length;
    // Preserve the stored order for rounding when editing an existing split.
    const barns = asset?.allocationScope === 'multiple'
      ? [...weights.keys()].map((code) => ({ code, name: barnName(code) })).concat(model.state.barns.filter((b) => !weights.has(b.code)))
      : model.state.barns;
    const rows = barns.map((barn, i) => shareRow(barn, i, weights, custom)).join('');
    return `<div class="farm-distribution caption" hidden>
        ${snapshot
          ? tr('يشمل التخصيص الحالي {count} من الحظائر بالتساوي.', { count: F(weights.size) })
          : tr('يتوزع الإهلاك بالتساوي على الحظائر المسجلة وقت الحفظ وعددها {count}.', { count: F(model.state.barns.length) })}
        ${refresh ? `<label class="checkbox-row"><input type="checkbox" name="refreshFarm">
          ${tr('تضمين الحظائر الجديدة وتوزيع النسب بالتساوي على جميع الحظائر ({count})', { count: F(model.state.barns.length) })}</label>` : ''}
      </div>
      <fieldset class="asset-distribution" hidden>
        <legend></legend>
        ${field(sf('distributionMethod', tr('طريقة التوزيع'), [
          ['equal', tr('بالتساوي')], ['custom', tr('نسب مخصصة')],
        ], custom ? 'custom' : 'equal'))}
        <div class="share-rows">${rows}</div>
        <p class="share-total" role="status"></p>
      </fieldset>
      <p class="land-note caption" hidden>${tr('لا تخضع الأرض للإهلاك.')}</p>`;
  }
  function updateAssetForm(form, changed) {
    if (!form?.elements.allocationScope) return;
    const fields = form.elements;
    if (fields.assetItem && (changed === 'assetItem' || !changed)) {
      const item = model.state.items.find(row => row.code === fields.assetItem.value);
      const name = fields.namedItem('name');
      // Keep a custom name and restore the previous manual type when clearing the link.
      if (!name.value.trim() || name.value === name.dataset.itemName) name.value = item?.name ?? '';
      if (item) {
        name.dataset.itemName = item.name;
        name.dataset.manualCategory ??= fields.category.value;
        if (changed === 'assetItem') fields.category.value = item.assetCategory;
      } else if (name.dataset.itemName !== undefined) {
        fields.category.value = name.dataset.manualCategory;
        delete name.dataset.itemName;
        delete name.dataset.manualCategory;
      }
      fields.category.disabled = !!item;
    }
    const scope = fields.allocationScope.value;
    const land = fields.category.value === 'land';
    const showField = (input, show) => {
      if (!input) return;
      input.disabled = !show;
      input.closest('.field').hidden = !show;
    };
    for (const key of ['residual', 'lifeMonths', 'accumulated', 'readyNow']) showField(fields[key], !land);
    form.querySelector('.land-note').hidden = !land;
    const costNote = form.querySelector('.asset-cost-note');
    if (costNote) {
      costNote.hidden = !fields.amount.value || Number(fields.amount.value) === Number(fields.amount.defaultValue);
    } else {
      form.querySelector('.callout').hidden = land;
    }
    showField(fields.barn, scope === 'single');
    form.querySelector('.farm-distribution').hidden = scope !== 'farm' || (land && !fields.refreshFarm);
    if (fields.refreshFarm) fields.refreshFarm.disabled = scope !== 'farm';
    const box = form.querySelector('.asset-distribution');
    box.hidden = box.disabled = scope !== 'multiple';
    if (box.hidden) return;
    box.querySelector('legend').textContent = land ? tr('التخصيص') : tr('توزيع الإهلاك');
    const selected = box.querySelectorAll('[data-barn-code]:checked').length;
    const custom = fields.distributionMethod.value === 'custom';
    let total = 0;
    for (const row of box.querySelectorAll('.share-row')) {
      const checked = row.querySelector('[data-barn-code]').checked;
      const input = row.querySelector('input[type=number]');
      input.disabled = !custom || !checked;
      input.required = !input.disabled;
      if (!input.disabled) total += Math.round(Number(input.value) * 100);
      row.querySelector('.custom-share').hidden = !custom;
      row.querySelector('.equal-share').textContent = checked && !custom ? sharePercent(1, selected) : '';
    }
    const status = box.querySelector('.share-total');
    status.classList.toggle('bad', custom && selected >= 2 && total !== 10000);
    status.textContent = selected < 2
      ? tr('اختر حظيرتين على الأقل.')
      : custom
        ? tr('مجموع النسب {total} من 100٪', { total: sharePercent(total, 10000) })
        : tr('عدد الحظائر المختارة {count}', { count: F(selected) });
  }
  function collectAssetAllocation(form, raw) {
    if (raw.assetItem) {
      raw.category = form.elements.category.value;
      if (raw.name === form.elements.namedItem('name').dataset.itemName) delete raw.name;
    } else delete raw.assetItem;
    const custom = raw.distributionMethod === 'custom';
    delete raw.distributionMethod;
    if (raw.category === 'land') {
      raw.lifeMonths = '0';
      raw.residual = raw.amount;
      if (form.dataset.type === 'open_asset') raw.accumulated = '0';
      if (form.dataset.type === 'asset') raw.readyNow = 'yes';
    }
    if (form.dataset.type === 'asset_edit') {
      raw.asset = raw.code;
      delete raw.code;
      raw.previousRef = form.dataset.previousRef;
      if (raw.refreshFarm) raw.refreshFarm = true;
      if (raw.name.trim() === form.elements.namedItem('name').defaultValue.trim()) delete raw.name;
      if (Number(raw.amount) === Number(form.elements.amount.defaultValue)) delete raw.amount;
    }
    if (raw.allocationScope !== 'multiple') return;
    const allocations = [];
    for (const input of form.querySelectorAll('[data-barn-code]')) {
      const barn = input.dataset.barnCode;
      const percent = raw['percent-' + barn];
      delete raw[input.name];
      delete raw['percent-' + barn];
      if (input.checked) allocations.push({ barn, weight: custom ? Math.round(Number(percent) * 100) : 1 });
    }
    if (allocations.length < 2) throw new Error(tr('اختر حظيرتين على الأقل.'));
    if (custom && allocations.reduce((sum, row) => sum + row.weight, 0) !== 10000)
      throw new Error(tr('يجب أن يكون مجموع النسب 100٪.'));
    raw.allocations = allocations;
  }

  return {
    updateAssetForm, assetAllocationFields, collectAssetAllocation, assetEditDialog,
    shareRow,
  };
}
