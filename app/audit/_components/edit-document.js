import { baseCurrency, currencyStep } from '../../../public/base-currency.js';
import { restrictedAccounts } from '../../../public/account-types.js';
import { accountLabel } from '../../accounts/_components/ledger/account-scope.js';
import { invoiceItemCode } from '../../../public/sale-products.js';

// Reuse the recorded unit and line identities. Rebuilding a new-event form here
// could replace historical rates or accounts with today's defaults.
export function createDocumentEditor(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;
  const { E, nextDay, today } = ui.format;
  const { itemName, barnName, stockUnits } = ui.widgets;
  const { dialog, formHTML, field, tf, nf, sf, df } = ui.fields;

  function canEdit(row) {
    const edits = model.state.documentEdits;
    return row && !row.voided && row.date > model.state.closedThrough && ui.permissions.finance() &&
      edits && Object.hasOwn(edits, row.ref) && edits[row.ref].fields.length > 0;
  }

  function productName(row) {
    const code = invoiceItemCode(row);
    if (code) return code + ' · ' + itemName(code);
    if (row.product === 'eggs') return tr('بيض');
    if (row.product === 'manure') return tr('سماد');
    return '';
  }

  function unit(row) {
    if (row.item || row.manureItem) return row.uom || stockUnits.stockLabel(row.item || row.manureItem);
    if (row.eggPack || row.product === 'eggs') return row.eggUom || stockUnits.packName(row.eggPack || row.pack || '1');
    return '';
  }

  function editDocumentDialog(ref) {
    const state = model.state;
    const event = state.events.find(row => row.ref === ref);
    if (!canEdit(event)) return;
    const { fields, version } = state.documentEdits[ref];
    const currency = state.invoices?.find(row => row.ref === (event.invoice ?? ref))?.foreign?.currency ?? baseCurrency(state);
    const min = state.closedThrough ? nextDay(state.closedThrough) : state.start;
    const labels = {
      amount: tr('المبلغ'), freight: tr('النقل'), residual: tr('القيمة المتبقية'),
      collected: tr('البيض المجمع'), rejected: tr('المرفوض عند الجمع'), waste: tr('تالف بعد دخول المخزون'),
      dead: tr('النفوق المعتاد خلال اليوم'), count: tr('العدد'),
    };
    function input(name, row = event, key = name) {
      const value = row[key] ?? '';
      switch (key) {
        case 'date': return { ...df(name, tr('تاريخ الحركة'), value), min, max: model.mode === 'live' ? today() : undefined };
        case 'dueDate': return df(name, tr('تاريخ الاستحقاق'), value, false);
        case 'lastDay': return df(name, tr('آخر يوم إنتاج مقدر'), value);
        case 'location': case 'to':
          return sf(name, key === 'to' ? tr('الموقع المستلم') : tr('المستودع / الصومعة'),
            state.locations.map(x => [x.code, x.code + ' · ' + x.name]), value);
        case 'flock':
          return sf(name, tr('القطيع'), state.flocks.map(x =>
            [x.code, x.code + ' · ' + barnName(x.barn) + (x.disposed ? ' ' + tr('(مستبعد)') : '')]), value);
        case 'cashAccount': {
          const blocked = restrictedAccounts(state.chartOfAccounts);
          const selected = value || '111';
          const cash = state.chartOfAccounts.filter(a => a.cash && !a.isGroup && (a.code === selected || !blocked.has(a.code)));
          const label = event.type === 'receive' ? tr('حساب التحصيل') : event.type === 'pay' ? tr('حساب الدفع') : tr('حساب نقدي');
          return sf(name, label, cash.map(a => [a.code, accountLabel(a)]), selected);
        }
        case 'qty':
          return nf(name, [tr('الكمية'), unit(row)].filter(Boolean).join(' · '), value, invoiceItemCode(row) ? '0.001' : '1');
        case 'price': return nf(name, tr('سعر الوحدة') + ' · ' + currency, value, '0.0001');
        case 'amount': case 'freight': case 'residual':
          return nf(name, labels[key] + ' · ' + currency, value, currencyStep(currency));
        case 'collected': case 'rejected': case 'waste': case 'dead': case 'count':
          return nf(name, [labels[key], key === 'collected' && unit(row)].filter(Boolean).join(' · '), value, '1');
      }
    }

    const header = [
      { ...tf('ref', tr('رقم المستند'), ref, false), readOnly: true },
      { ...tf('type', tr('نوع الحركة'), model.TYPE[event.type], false), readOnly: true },
    ];
    const lines = new Map();
    for (const name of fields) {
      const match = /^lines\.(\d+)\.(qty|price|freight)$/.exec(name);
      if (match) {
        const index = Number(match[1]);
        if (!lines.has(index)) lines.set(index, []);
        lines.get(index).push(input(name, event.lines[index], match[2]));
      } else if (name !== 'note') {
        const control = input(name);
        if (control) header.push(control);
      }
    }
    const lineFields = [...lines].map(([index, controls]) => {
      const line = event.lines[index];
      const title = [tr('رقم البند') + ' ' + (index + 1), productName(line), line.location, line.flock].filter(Boolean).join(' · ');
      return `<fieldset><legend>${E(title)}</legend><div class="form-grid">${controls.map(field).join('')}</div></fieldset>`;
    }).join('');
    const note = fields.includes('note') ? field({
      name: 'note', type: 'textarea', label: tr('ملاحظة'), value: event.note ?? '', full: true,
      required: ['mortality', 'dispose', 'waste', 'adjust', 'egg_waste', 'journal', 'return_item'].includes(event.type),
    }) : '';
    const reason = field({ name: 'reason', label: tr('سبب التعديل'), type: 'textarea', full: true });
    const context = [productName(event), event.party, event.invoice, event.code, !fields.includes('flock') && event.flock]
      .filter(Boolean).join(' · ');
    dialog(tr('تعديل المستند') + ' · ' + ref, context, formHTML('edit-document-form', header,
      `${lineFields}<div class="form-grid">${note}${reason}</div>`,
      `data-ref="${E(ref)}" data-version="${E(version)}"`));
  }

  async function submitDocument(form, raw, save) {
    const { ref, version } = form.dataset;
    const event = model.state.events.find(row => row.ref === ref);
    if (!canEdit(event) || String(model.state.documentEdits[ref].version) !== version)
      throw Error(tr('تغيّر المستند. انسخ مسودتك ثم أعد فتح المستند لمراجعة التعديلات.'));
    const reason = raw.reason.trim();
    if (!reason) throw Error(tr('أدخل سبب التعديل.'));
    const meta = model.state.documentEdits[ref];
    const changes = {};
    for (const key of meta.fields) {
      const control = form.elements.namedItem(key);
      if (!control || raw[key] === undefined) continue;
      const original = control.options
        ? [...control.options].find(o => o.defaultSelected)?.value ?? ''
        : control.defaultValue;
      const value = raw[key].trim();
      if (value === original.trim()) continue;
      if (control.type === 'number' && value && original && Number(value) === Number(original)) continue;
      changes[key] = value;
    }
    if (!Object.keys(changes).length) throw Error(tr('عدّل حقلًا واحدًا على الأقل قبل الحفظ.'));
    await ui.records.editDocument(save, { ref, version: meta.version, reason, changes });
    if (changes.date?.slice(0, 7) > model.month) model.month = changes.date.slice(0, 7);
  }

  return { canEdit, editDocumentDialog, submitDocument };
}
