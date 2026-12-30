import { pushPage } from './mobile-back.js';
import { createItemGroups } from '../item-groups/_components/item-groups.js';
import { createItemDesk } from '../items/_components/items.js';
import { createUnitDesk } from '../units/_components/units.js';
import { createCategoryDesk, unitsInCategoryURL } from '../unit-categories/_components/unit-categories.js';
import { createConversionDesk } from '../unit-conversions/_components/unit-conversions.js';
import { createUnitCalculator } from '../unit-conversions/_components/unit-calculator.js';
import { createLinkedMasters } from '../../public/linked-masters.js';

export function createMasters(ui) {
  const { model, root } = ui;
  const { dialog, field, formHTML, tf, sf, confirmAction } = ui.fields;
  const { canLeave } = ui.routing;
  const { tr } = ui.i18n;
  const { E, I, today } = ui.format;
  const { btn, csv, toast } = ui.widgets;
  const { api } = ui.http;
  const { refresh } = ui.workspace;
  const { draw } = ui.shell;
  const { assetCategories } = ui.assets;
  const { finance } = ui.permissions;
  const { shareRow, updateAssetForm } = ui.allocation;

  const itemDialogBusy = () => root.querySelector('dialog[open] :is(#item-import, #unit-import), #group-overlay[open], #group-parent-overlay[open], #unit-overlay[open], #category-overlay[open], #linked-master-overlay[open], .record-overlay[open]');
  // Defer background redraws until an in-progress search or add menu closes.
  // Advanced search is mounted on the body, outside the workspace and its forms.
  const editingChoice = () => itemDialogBusy() || root.querySelector('#action-confirm, #item-default-editor[open], .item-add details[open]') ||
    document.querySelector('#choice-advanced[open], #choice-popup');
  async function importItem() {
    const account = model.user, dataset = model.mode;
    const { openItemImport } = await import('../items/_components/item-import.js');
    if (model.user !== account || model.mode !== dataset || model.page !== 'items') return;
    openItemImport({
      dialog, tr, E, btn, groups: Object.fromEntries(groupDesk.options()), data: model.state, csv, toast,
      save(value) {
        if (model.user !== account || model.mode !== dataset) throw Error(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'));
        return itemDesk.importRow(api, value);
      },
      refresh() {
        itemDesk.reset();
        history.replaceState(null, '', '/items?disabled=0');
        return refresh();
      },
    });
  }
  function showItems() {
    model.page = 'items';
    model.translationView = null;
    draw();
  }
  const groupDesk = createItemGroups({
    tr, E, I, btn, field, dialog, canLeave, draw, refresh, farm: () => model.state, categories: () => model.GROUP,
    showItems(code) {
      itemDesk.reset();
      pushPage('/items?disabled=0&group=' + encodeURIComponent(code));
      showItems();
      window.scrollTo(0, 0);
    },
  });
  const itemDesk = createItemDesk({
    tr, E, I, btn, field, today, csv, dialog, canLeave, confirmAction, assetCategories, refresh, toast, importItem,
    farm: () => model.state,
    groups: groupDesk, showItems,
  });
  const unitDesk = createUnitDesk({
    tr, E, I, btn, field, csv, dialog, canLeave, draw, refresh, toast, farm: () => model.state,
    showItems(code) {
      itemDesk.reset();
      pushPage('/items?disabled=all&unit=' + encodeURIComponent(code));
      showItems();
      window.scrollTo(0, 0);
    },
    async importUnits() {
      const account = model.user, dataset = model.mode;
      const { openUnitImport } = await import('../units/_components/unit-import.js');
      if (model.user !== account || model.mode !== dataset || model.page !== 'units') return;
      openUnitImport({
        dialog, tr, E, btn, csv, toast,
        save(value) {
          if (model.user !== account || model.mode !== dataset) throw Error(tr('تغيّرت الجلسة. سجّل الدخول من جديد.'));
          return unitDesk.importRow(api, value);
        },
        done(count) {
          if (!count || model.user !== account || model.mode !== dataset) return;
          unitDesk.reset(count);
          history.replaceState(null, '', '/units');
          return refresh();
        },
      });
    },
  });
  const categoryDesk = createCategoryDesk({
    tr, E, I, btn, field, csv, dialog, canLeave, draw, refresh, farm: () => model.state,
    showUnits(code, create = false) {
      unitDesk.reset();
      model.page = 'units';
      model.translationView = null;
      pushPage(unitsInCategoryURL(code) + (create ? '&new=1' : ''));
      draw();
      window.scrollTo(0, 0);
    },
    showItems(code) {
      itemDesk.reset();
      pushPage('/items?disabled=all&unitCategory=' + encodeURIComponent(code));
      showItems();
      window.scrollTo(0, 0);
    },
  });
  const conversionDesk = createConversionDesk({
    tr, E, I, btn, field, csv, dialog, canLeave, draw, refresh, farm: () => model.state,
  });
  const masterDesks = {
    items: itemDesk, 'item-groups': groupDesk, units: unitDesk,
    'unit-categories': categoryDesk, 'unit-conversions': conversionDesk,
  };
  const openCalculator = createUnitCalculator({
    tr, E, I, field, dialog, farm: () => model.state, canCreate: finance, preset: () => masterDesks[model.page].calculatorPreset(),
  });
  const linkedMasters = createLinkedMasters({
    tr, E, dialog, formHTML, tf, sf, itemDesk, farm: () => model.state,
    onBarnAdded(form, barn) {
      const rows = form.querySelector('.share-rows');
      if (!rows) return;
      rows.insertAdjacentHTML('beforeend', shareRow(barn, rows.children.length));
      updateAssetForm(form);
    },
  });

  return {
    itemDesk, groupDesk, unitDesk, categoryDesk, conversionDesk, masterDesks, editingChoice,
    linkedMasters, openCalculator, itemDialogBusy,
  };
}
