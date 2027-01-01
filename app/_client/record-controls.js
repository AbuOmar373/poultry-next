import { installRecordLinks } from '../../public/record-links.js';
import { recordTarget, farmRecordPreview } from '../../public/record-target.js';
import { linkedMasterKind } from '../../public/linked-masters.js';
import { findUnit } from '../units/_components/units.js';
import { installChoiceSearch } from '../../public/choice-search.js';
import { recordSearch, optionDetails, jumpOptions } from '../../public/search-options.js';
import { accountingSearch } from '../accounts/_components/index.js';

export function createLinks(ui) {
  const { model, root } = ui;
  const { finance } = ui.permissions;
  const { editTextDialog, detailDialog } = ui.recordDialogs;
  const { assetEditDialog } = ui.allocation;
  const { tr } = ui.i18n;
  const { withPeriod, navigate } = ui.routing;
  const { linkedMasters, groupDesk, categoryDesk, unitDesk, itemDesk } = ui.masters;
  const { stockUnits, toast } = ui.widgets;
  const { navItems } = ui.shell;
  const { I } = ui.format;

  function openLinkedRecord({ kind, code }) {
    if (!finance() || model.loading) return;
    const overlay = document.createElement('dialog');
    overlay.className = 'dialog record-overlay';
    overlay.addEventListener('close', () => overlay.remove(), { once: true });
    root.append(overlay);
    if (kind === 'location' || kind === 'barn') {
      editTextDialog(JSON.stringify([kind, code]), overlay);
    } else if (kind === 'asset') {
      const asset = model.state.assets.find((row) => row.code === code);
      if (asset) {
        if (model.state.closedThrough < model.month + '-01') assetEditDialog(code, overlay);
        if (!overlay.open) detailDialog(asset.versionRef, overlay);
      }
    } else {
      // Flocks are created by an opening balance or a receipt. Invoices
      // already carry the reference of the original accounting document.
      const ref = kind === 'invoice' ? code : model.state.events.find((row) =>
        ['flock', 'open_flock'].includes(row.type) && row.code === code)?.ref;
      if (ref) detailDialog(ref, overlay);
    }
    if (!overlay.open) overlay.remove();
  }
  const stopLinks = installRecordLinks(root, (control) => {
    const record = recordTarget(model.state, control);
    if (!record) return;
    // Staff can change their own draft without access to the master editor.
    if (!finance()) return { clearOnly: true };
    const { name, href } = record;
    if (!href) return { label: tr('فتح السجل {name}', { name }), open: () => openLinkedRecord(record) };
    return { label: tr('فتح {name} في تبويب جديد', { name }), href: withPeriod(href) };
  }, (control) => farmRecordPreview(model.state, control, { tr, finance: finance() }));
  function linkedCreation(control) {
    if (model.loading || !finance() || control.disabled || control.readOnly) return;
    const { id, name, form } = control;
    const kind = linkedMasterKind(control);
    if (kind) {
      const label = { item: tr('أضف صنفًا'), barn: tr('إضافة حظيرة'), account: tr('إضافة حساب بنك أو صندوق'),
        location: tr('تعريف مستودع / صومعة'), template: tr('قالب صنف جديد') }[kind];
      return { label, open: (query) => linkedMasters.open(kind, control, query) };
    }
    const link = (desk, label, options) => ({ label, open: (query) => desk.createLinked(control, query, options) });
    if (id === 'item-group' || (name === 'group' && form?.dataset.kind === 'item') ||
        (name === 'parent' && form?.id !== 'group-parent-form'))
      return link(groupDesk, tr('أضف مجموعة أصناف'));
    if (['unit-category', 'item-unitCategory', 'conversion-category'].includes(id) ||
        (name === 'category' && control.list) || name === 'categoryCode')
      return link(categoryDesk, tr('أضف فئة'));
    if (form?.id === 'item-form' && ['purchaseUom', 'salesUom'].includes(name) &&
        form.querySelector('#item-uoms').childElementCount < 50)
      return link(unitDesk, tr('أضف وحدة قياس'), { selected: itemDesk.selectNewUnit });
    if (form?.id === 'event-form' && name === 'eggUnit')
      return link(unitDesk, tr('أضف وحدة قياس'), { selected: stockUnits.selectNewUnit });
    if ((form?.id === 'event-form' && name === 'uom') || id === 'calculator-to' ||
        (id === 'calculator-from' && form.elements.namedItem('item').value)) {
      const movement = name === 'uom';
      const base = movement ? findUnit(model.state, '', control.options[0]?.dataset.code) : form.unitBase;
      if (!base?.enabled || !base.categoryCode) return;
      return link(unitDesk, tr('أضف وحدة ومعامل تحويل عام'), {
        base, selected: movement ? stockUnits.selectNewUnit : form.selectNewUnit,
      });
    }
    if ((form?.dataset.kind === 'item' && ['unit', 'altUnit', 'weightUom'].includes(name)) ||
        ['item-unit', 'conversion-from', 'conversion-to'].includes(id) ||
        (id === 'calculator-from' && !form.elements.namedItem('item').value) ||
        (['conversion-quick', 'conversion-form'].includes(form?.id) && ['fromCode', 'toCode'].includes(name)))
      return link(unitDesk, tr('أضف وحدة قياس'));
  }
  const stopSearch = installChoiceSearch(root, {
    creation: linkedCreation,
    recordSearch: (control) => recordSearch(model.state, control),
    details: (control, option) => optionDetails(model.state, control, option),
    jumpRows: () => [...jumpOptions(model.state, navItems()), ...ui.stock.search(), ...(finance() ? accountingSearch(tr,model.page==='accounts' && model.accountingPath.startsWith('/accounts/')) : [])],
    icon: I,
    navigate: (row) => navigate(row.page, row.code).catch((err) => toast(err.message, true)),
  });

  return { stopLinks, stopSearch };
}
