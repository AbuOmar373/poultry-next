import { mountTracking, readTracking } from '../stock/_components/tracking.js';
import { applyStandardFields, mountCustomFields, readCustomFields } from '../stock/_components/custom-fields.js';
import { dimensionFields, readDimensions, showDimensionFields } from '../stock/_components/dimension-fields.js';
import { bundleOptions, invoicePriceField } from '../../public/invoice-stock.js';
import { currencyStep } from '../../public/base-currency.js';
import { flockEvents } from '../flocks/_api/flocks.js';
import { assetEvents } from '../assets/_api/assets.js';
import { productionEvents } from '../daily/_api/daily.js';
import { stockEvents } from '../inventory/_api/inventory.js';
import { saleEvents } from '../sales/_api/sales.js';
import { financeEvents } from '../accounts/_api/events.js';
import { findUnit } from '../units/_components/units.js';
import { isAccrualCostItem } from '../../public/cost-items.js';
import { liabilityLabel } from '../accounts/_components/ledger/cost-items.js';
import { extraAccountingFields, settlementInput, suggestDueDate } from '../accounts/_components/index.js';
import { suggestTax } from '../accounts/_components/ledger/professional-tax.js';
import { collectItemTax } from '../../public/item-tax.js';
import { bindWithholding, withholdingFields } from '../accounts/_components/invoices/withholding.js';
import { bindInvoiceTaxFields, invoiceTaxFields } from '../accounts/_components/invoices/tax-rule-fields.js';
import { collectDimensions, dimensionPrefix } from '../../public/accounting-dimensions.js';
import { branchWarehouse } from '../../public/invoice-branch.js';

export function createEvents(ui) {
  const { model } = ui;
  const { flockFields } = ui.flockForm;
  const { assetFields } = ui.assetForm;
  const { productionFields } = ui.productionForm;
  const { stockFields } = ui.stockForm;
  const { saleFields } = ui.saleForm;
  const { financeFields } = ui.financeForm;
  const { barnName, stockUnits } = ui.widgets;
  const { tr, entryLanguage } = ui.i18n;
  const { sf, tf, nf, df, defaultDate, newRef, noteField, dialog, formHTML, field } = ui.fields;
  const { accountingContext } = ui.accounts;
  const { eventTypes } = ui.permissions;
  const { E } = ui.format;
  const { assetAllocationFields, updateAssetForm, collectAssetAllocation } = ui.allocation;
  const { assetPeriod } = ui.assets;
  const { dailyPreview } = ui.daily;
  const { refresh } = ui.workspace;

  const eventForms = new Map();
  for (const [actions, fields] of [
    [flockEvents, flockFields],
    [assetEvents, assetFields],
    [productionEvents, productionFields],
    [stockEvents, stockFields],
    [saleEvents, saleFields],
    [financeEvents, financeFields],
  ]) {
    for (const [type, submit] of Object.entries(actions)) eventForms.set(type, { fields, submit });
  }

  function itemOptions(t, date) {
    if (t === 'expense') return model.state.costItems
      .filter(x => isAccrualCostItem(x, model.state.items, date))
      .map(x => [x.id, x.code + ' · ' + x.name]);
    return model.state.items.filter((x) => {
      if (x.disabled || x.hasVariants) return false;
      if (t === 'asset' || t === 'open_asset') return x.isFixedAsset;
      return x.isStockItem !== false && !x.isFixedAsset &&
        findUnit(model.state, x.unit, x.unitCode)?.enabled !== false &&
        (t !== 'purchase' || x.isPurchaseItem !== false) && (t !== 'sale' || x.isSalesItem !== false);
    }).map((x) => [x.code, x.code + ' · ' + x.name + ' (' + x.unit + ')'])
      .concat(t==='sale' ? bundleOptions(model.state,tr) : []);
  }

  function watchExpense(form) {
    let date = form.elements.date.value;
    function update() {
      const { date: input, costItemId, liability, supplierBill } = form.elements;
      if (input.value && input.value !== date) {
        date = input.value;
        const options = itemOptions('expense', date).map(([id, label]) =>
          new Option(label, id, false, id === costItemId.value));
        costItemId.replaceChildren(costItemId.options[0], ...options);
      }
      const item = model.state.costItems.find(row => row.id === costItemId.value);
      liability.value = liabilityLabel(model.state, item?.source);
      supplierBill.closest('.field').hidden = supplierBill.disabled = item?.source !== 'service';
    }
    const changed = ({ target }) => { if (['date', 'costItemId'].includes(target.name)) update(); };
    form.addEventListener('input', changed);
    form.addEventListener('change', changed);
    form.addEventListener('draft-restored', update);
    update();
  }

  function eventFields(t, preset = {}) {
    const date = preset.date ?? defaultDate(t);
    const barnOpts = model.state.barns.map((x) => [x.code, x.code + ' · ' + x.name]),
      locOpts = model.state.locations.map((x) => [x.code, x.name]),
      itemOpts = itemOptions(t, date),
      active = model.state.flocks.filter((f) => !f.disposed),
      fo = (fs) =>
        fs.map((f) => [f.code, f.code + ' · ' + barnName(f.barn) + (f.disposed ? ' ' + tr('(مستبعد)') : '')]),
      flockOpts = fo(model.state.flocks),
      activeOpts = fo(active),
      raising = fo(active.filter((f) => !f.ready)),
      producing = fo(active.filter((f) => f.ready)),
      pendingAssets = (model.state.assets ?? []).filter((a) => !a.ready).map((a) => [a.code, a.code + ' · ' + a.name]);
    const choose = (opts) => (opts.length === 1 ? opts[0][0] : '');
    const loc = () =>
      sf(
        'location',
        tr('المستودع / الصومعة'),
        locOpts,
        t==='sale' || t==='purchase' ? branchWarehouse(model.state,preset.branch,model.state.items.find(x=>x.code===choose(itemOpts))) :
          model.state.items.find(x => x.code === choose(itemOpts))?.defaultLocation ||
          (locOpts.find((x) => x[0] === 'MAIN') ? 'MAIN' : choose(locOpts)),
      );
    const item = () => sf('item', tr('الصنف'), itemOpts, choose(itemOpts));
    const fl = (opts = activeOpts, required = true) => sf('flock', tr('القطيع'), opts, choose(opts), required);
    const barn = (preferred) =>
      sf('barn', tr('الحظيرة'), barnOpts,
        preferred && barnOpts.some(([code]) => code === preferred) ? preferred : choose(barnOpts));
    const amount = (label = tr('المبلغ (ريال)'), value = '') => nf('amount', label, value);
    const qty = (label = tr('الكمية'), value = '', step = '0.001') => nf('qty', label, value, step);
    const uom = () => sf('uom', tr('وحدة القياس'), []);
    const eggUnits = (initial = '1') => {
      const options = stockUnits.eggOptions();
      const size = options.some(([v]) => v === initial) ? initial : options.some(([v]) => v === '1') ? '1' : '';
      return [
        sf('eggUnit', tr('وحدة القياس'), options, size || 'custom'),
        nf('eggPack', tr('عدد البيض في الوحدة'), size, '1', 1),
      ];
    };
    const price = (label = tr('سعر الوحدة (ريال)'), value = '') => nf('price', label, value, '0.0001');
    const party = (label = tr('اسم المورد / المستحق'), required = true) =>
      ({ ...tf('party', label, '', required), partyType: t });
    const { specific, help, fields: customFields } = eventForms.get(t).fields(t, {
      choose, loc, item, fl, barn, amount, qty, uom, eggUnits, price, party,
      locOpts, itemOpts, flockOpts, raising, producing, pendingAssets,
    });
    const common = customFields ?? [
      df('date', tr('تاريخ الحركة'), date),
      tf('ref', tr('رقم المستند'), newRef(t), true, tr('يمكن استبداله برقم الفاتورة الفعلي؛ لا تكرر المرجع.')),
    ];
    // Keep defaults active on everyday forms even when options are collapsed.
    const accounting = extraAccountingFields(t,accountingContext());
    const full = model.page === 'accounts' && model.accountingPath.startsWith('/accounts/');
    const optional = new Set(['branch','invoiceRateRef','paymentRateRef','fxAccount','settlementRateRef',
      'withholdingRate','withholdingCategory','withholdingGroup','termRef','paymentMode','center','book','project','taxTemplate','itemTaxTemplate','dueDate']);
    const advanced = full ? [] : accounting.filter(f=>(optional.has(f.name) || f.name.startsWith(dimensionPrefix)) &&
      !f.required && !Object.hasOwn(preset,f.name));
    const fields = [
      ...common,
      ...invoicePriceField(model.state,t,tr,sf,preset.priceList),
      ...specific,
      ...accounting.filter(f=>!advanced.includes(f)),
      noteField(['mortality', 'dispose', 'waste', 'adjust', 'egg_waste'].includes(t)),
    ].map((f) => (Object.hasOwn(preset, f.name) ? { ...f, value: preset[f.name] } : f));
    return { fields, advanced, help: help ?? tr('تُحفظ الحركة وتُنشأ آثارها المحاسبية آليًا. لا تسجّلها مرة ثانية.') };
  }
  function eventDialog(t, preset = {}, asset, target) {
    if (!eventForms.has(t) || !eventTypes().includes(t) || (t === 'asset_edit' && !asset)) return;
    const { fields, advanced, help } = eventFields(t, preset);
    const formId = target ? 'linked-asset-form' : 'event-form';
    const inventory = Object.hasOwn(stockEvents,t) || t==='sale' ?
      dimensionFields(ui,preset,'event',t==='transfer',['sale','purchase','adjust'].includes(t)) : '';
    if (target) for (const f of [...fields,...advanced]) f.id = 'linked-asset-' + f.name;
    const options = advanced.length ? `<details class="acc-options"><summary>${E(tr('خيارات محاسبية إضافية'))}</summary>
      <div class="form-grid">${advanced.map(field).join('')}</div></details>` : '';
    dialog(
      model.TYPE[t],
      entryLanguage(),
      formHTML(
        formId,
        fields,
        `${inventory}${options}${invoiceTaxFields(accountingContext(),t,preset,true)}${withholdingFields(accountingContext(),t,preset)}<div class="callout">${E(help)}</div>${t === 'daily' ? '<div id="daily-preview" class="mini-grid"></div>' : ''}`,
        `data-type="${E(t)}"`,
      ),
      target,
    );
    const form = document.getElementById(formId);
    if (ui.permissions.finance() && (t==='sale' || t==='purchase')) mountCustomFields(ui,form,t);
    if (preset.stockRequest) form.stockRequest = preset.stockRequest;
    if (preset.center && form.elements.center) form.elements.center.dataset.manualCenter='yes';
    if (preset.location && form.elements.location) form.elements.location.dataset.manualLocation='yes';
    bindInvoiceTaxFields(form,model.state);
    bindWithholding(form,model.state);
    if (t === 'expense') watchExpense(form);
    if (t === 'asset' || t === 'open_asset' || t === 'asset_edit') {
      form.elements.barn.closest('.field').insertAdjacentHTML('afterend', assetAllocationFields(asset));
      if (asset) {
        const opening = model.state.events.some((e) => e.type === 'open_asset' && e.code === asset.code);
        const message = opening
          ? tr('يُسجّل فرق التكلفة فقط في حقوق الملكية الافتتاحية بتاريخ السريان.')
          : tr('يُضاف فرق التكلفة إلى الرصيد غير المسدد لفاتورة الشراء الأصلية أو يُخصم منه بتاريخ السريان.');
        form.elements.amount.min = currencyStep(model.state);
        // Any depreciation before this month rules out conversion to land.
        // The server also checks days earlier in the chosen month.
        if (!asset.ready || asset.accumulated > assetPeriod(asset))
          form.elements.category.querySelector('[value=land]').disabled = true;
        form.elements.residual.closest('.field').insertAdjacentHTML('afterend',
          `<p class="asset-cost-note callout warning" role="status" hidden>${E(message)}</p>`);
      }
      updateAssetForm(form);
    }
    const section = form.querySelector('.acc-options');
    if (section) form.addEventListener('invalid',event=>{
      if (section.contains(event.target)) section.open = true;
    },true);
    if (form.elements.taxRate) {
      if (Object.hasOwn(preset, 'taxRate') && !preset.taxTemplate) form.elements.taxRate.dataset.manualTax = 'yes';
      suggestTax(form, model.state);
      // A reopened dialog first sees the initial item. Reapply its actual
      // draft after the party, date, item and manual choices are restored.
      form.addEventListener('draft-restored', ({detail}) => {
        if (!detail) return;
        const {taxRate, taxTemplate} = form.elements;
        taxRate.value = detail.rate;
        if (taxTemplate) taxTemplate.value = detail.template || '';
        if (form.elements.itemTaxTemplate) {
          form.elements.itemTaxTemplate.value=detail.itemTemplate || '';
          form.elements.itemTaxTemplate.dataset.suggested=detail.itemSuggested || '';
        }
        if (detail.manual) taxRate.dataset.manualTax = detail.manual;
        else delete taxRate.dataset.manualTax;
        if (detail.automatic) taxRate.dataset.salesTemplate = detail.automatic;
        else delete taxRate.dataset.salesTemplate;
        suggestTax(form, model.state);
        if (detail.revision && detail.revision !== taxRate.dataset.taxRevision) {
          form.querySelector('button[type=submit]').disabled = true;
          form.querySelector('.form-error').textContent = tr('تغيّرت إعدادات المحاسبة. حدّث الصفحة قبل التعديل.');
        }
      });
    }
    stockUnits.mount(form);
    if (inventory && (t==='sale' || t==='consume')) {
      const sync=()=>showDimensionFields(form,false,t==='sale' ?
        !!model.state.items.find(item=>item.code===form.elements.item.value)?.linkedToFlock :
        form.elements.qty.valueAsNumber===0);
      form.addEventListener('input',sync);
      form.addEventListener('change',sync);
      form.addEventListener('draft-restored',sync);
      sync();
    }
    if (Object.hasOwn(stockEvents,t) || t==='sale')
      mountTracking(form,{state:model.state,tr,E},()=>form.elements.namedItem('item')?.value);
    settlementInput(form, accountingContext());
    if (ui.permissions.finance() && form.elements.installmentNo && ['pay','receive'].includes(t))
      ui.accounts.payments.splitQuickPayment(form);
    suggestDueDate(form, model.state.accountingSettings, model.state.setup);
    if (t === 'daily') dailyPreview();
  }
  async function submitEvent(f, raw, save, saved) {
    const t = f.dataset.type;
    if (t==='receive' || t==='pay') {
      if (raw.installmentNo) raw.installmentNo=Number(raw.installmentNo);
      else delete raw.installmentNo;
    }
    if (t === 'expense') {
      const item = model.state.costItems.find(row => row.id === raw.costItemId);
      if (!isAccrualCostItem(item, model.state.items, raw.date))
        throw Error(tr('اختر بند أجور أو خدمة نشطًا ومتاحًا للاستحقاق في تاريخ الحركة.'));
      if (!raw.supplierBill) delete raw.supplierBill;
    }
    f.partyPicker?.prepare(raw);
    if (f.stockRequest) raw.stockRequest = f.stockRequest;
    stockUnits.prepare(f, raw);
    const tracking=readTracking(f);
    if (tracking.length) raw.tracking=tracking;
    for (const input of f.querySelectorAll('[data-dimension-side] select')) delete raw[input.name];
    Object.assign(raw,readDimensions(f));
    for (const input of f.querySelectorAll('.stock-custom-inputs [name]')) delete raw[input.name];
    Object.assign(raw,readCustomFields(f));
    applyStandardFields(f,raw);
    Object.assign(raw, collectDimensions(raw));
    for (const key of Object.keys(raw)) if (key.startsWith(dimensionPrefix)) delete raw[key];
    // An empty submitted rate would let the server reapply the very
    // template the operator explicitly cleared.
    if (f.elements.taxRate?.dataset.manualTax && !raw.taxRate && !raw.taxTemplate) raw.taxRate = '0';
    if (f.elements.taxRate?.dataset.taxRevision) raw.taxRevision = f.elements.taxRate.dataset.taxRevision;
    if (f.elements.taxRate?.dataset.salesTemplate) delete raw.taxTemplate;
    collectItemTax(f.elements.itemTaxTemplate,raw);
    if (t === 'asset' || t === 'open_asset' || t === 'asset_edit') collectAssetAllocation(f, raw);
    const r = await eventForms.get(t).submit(save, raw);
    f.closest('dialog').close();
    if (raw.date.slice(0, 7) > model.month) model.month = raw.date.slice(0, 7);
    await refresh(f.id === 'linked-asset-form');
    saved(
      r.alreadySaved
        ? tr('هذه الحركة محفوظة سابقًا. لم تتكرر.')
        : t === 'daily'
          ? tr('تم حفظ اليومية. سجل استهلاك العلف الفعلي مستقلاً.')
          : tr('تم حفظ الحركة') + ' ' + r.ref,
    );
  }

  return { eventDialog, submitEvent };
}
