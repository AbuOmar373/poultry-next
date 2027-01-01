export function createDialogs(ui) {
  const { model } = ui;
  const { translationDialog } = ui.translations;
  const { renewalDialog } = ui.subscription;
  const { eventDialog } = ui.events;
  const { assetEditDialog } = ui.allocation;
  const { assetAllocationDialog } = ui.assets;
  const { barnName } = ui.widgets;
  const { editTextDialog, voidDialog, detailDialog } = ui.recordDialogs;
  const { userDialogs } = ui.settings;
  const { periodDialogs } = ui.monthly;
  const { tr, entryLanguage } = ui.i18n;
  const { tf, dialog, formHTML } = ui.fields;
  const { E } = ui.format;

  const dialogRenderers = {
    'edit-translation': translationDialog,
    'request-renewal': renewalDialog,
    event: eventDialog,
    'edit-asset': assetEditDialog,
    'asset-allocation': assetAllocationDialog,
    'barn-asset': (code) => eventDialog('asset', { barn: code, category: 'building', name: barnName(code) }),
    master: masterDialog,
    'edit-text': editTextDialog,
    'edit-document': ui.audit.editDocumentDialog,
    void: voidDialog,
    detail: detailDialog,
    ...userDialogs,
    ...periodDialogs,
  };
  function openDialog(kind, value, preset) {
    const element = document.getElementById('dialog');
    element.reopen = () => openDialog(kind, value, preset);
    if (kind.startsWith('stock-')) return ui.stock.dialog(kind, value, preset);
    dialogRenderers[kind](value, preset);
  }
  function masterDialog(k) {
    if (k === 'item') return ui.masters.itemDesk.quick();
    const titles = { barn: tr('تعريف حظيرة'), location: tr('تعريف مستودع / صومعة') };
    const suggestedCode = k === 'barn' && !model.state.barns.length ? 'H01' : '';
    const fs = [
      tf('code', tr('الرمز'), suggestedCode, true, tr('استخدم رمزًا ثابتًا لا يعاد استخدامه.')),
      tf('name', tr('الاسم')),
    ];
    dialog(
      titles[k],
      entryLanguage(),
      formHTML('master-form', fs, '', `data-kind="${E(k)}"`),
    );
  }

  return { openDialog, dialogRenderers };
}
