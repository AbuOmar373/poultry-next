import { moneyScale } from '../../../public/base-currency.js';
import { matchesSearch } from '../../../public/search-text.js';
import { formulaText } from '../../../public/conversion-factors.js';
import { createDocumentEditor } from './edit-document.js';

export function createAudit(ui) {
  const { model } = ui;
  const { table, refText, btn, header, panel, csv, stockUnits } = ui.widgets;
  const { tr } = ui.i18n;
  const { E, I, M } = ui.format;
  const editor = createDocumentEditor(ui);

  function recordActions(row, textEditable) {
    const view = btn(tr('عرض'), 'detail', row.ref, 'small');
    if (row.date <= model.state.closedThrough)
      return view + `<span class="pill neutral" data-document-locked>${I('lock')}${E(tr('مقفل'))}</span>`;
    const edit = editor.canEdit(row) ? btn(tr('تعديل'), 'edit-document', row.ref, 'small', 'edit') : '';
    const text = textEditable ? ui.recordDialogs.editTextButton('event', row.ref) : '';
    return view + edit + text + btn(tr('إلغاء'), 'void', row.ref, 'small danger');
  }

  function documentResults() {
    const editable = new Set(
      model.state.events.filter((e) => e.date > model.state.closedThrough && ui.recordDialogs.eventTextFields(e).length).map((e) => e.ref),
    );
    const rows = model.state.records
      .slice()
      .reverse()
      .filter((x) => matchesSearch(model.search, x.ref, x.detail, x.note, model.TYPE[x.type], x.date));
    return table(
      [tr('التاريخ'), tr('المرجع'), tr('نوع الحركة'), tr('البيان'), tr('القيمة'), tr('الملاحظة'), ''],
      rows
        .slice(0, 300)
        .map((x) => [
          refText(x.date),
          refText(x.ref),
          E(model.TYPE[x.type]),
          E(x.detail || '—'),
          M(x.value),
          E(x.note || '—'),
          `<div class="actions">${recordActions(x, editable.has(x.ref))}</div>`,
        ]),
    );
  }
  function auditPage() {
    return (
      header(
        tr('سجل العمليات والتدقيق'),
        tr('يحافظ التعديل على رقم المستند، ويُسجّل السبب والقيم السابقة والجديدة في سجل المراجعة.'),
        btn(tr('تصدير الحركات'), 'export', 'records', '', 'download'),
      ) +
      panel(
        tr('الحركات المعتمدة حتى نهاية الشهر'),
        tr('ابحث برقم المستند أو وصفه. يمكنك تعديل المستندات المتاحة في الفترات المفتوحة.'),
        `<div style="margin-bottom:10px"><input class="searchbox" id="search" type="search" dir="auto"
          aria-label="${tr('بحث في المستندات…')}" placeholder="${tr('بحث في المستندات…')}" value="${E(model.search)}"></div>
          <div id="document-results">${documentResults()}</div>`,
      ) +
      panel(
        tr('سجل المراجعة'),
        tr('آخر 500 نشاط، بما فيها التعديلات والإلغاءات والإقفالات'),
        table(
          [tr('الوقت'), tr('المستخدم'), tr('الإجراء'), tr('التفاصيل')],
          model.audit.map((x) => [
            refText(x.time.slice(0, 19).replace('T', ' ')),
            E(x.actor),
            E(
              {
                add: tr('إضافة'),
                edit: tr('تعديل المستند'),
                budget: tr('الموازنة'),
                accountingSettings: tr('إعدادات المحاسبة'),
                eInvoice: tr('الفوترة الإلكترونية السعودية'),
                bankSync: tr('مزامنة الحركات البنكية'),
                bankStatement: tr('استيراد كشف البنك'),
                bankBalance: tr('الرصيد الختامي لكشف البنك'),
                bankSchedule: tr('جدولة المزامنة البنكية'),
                bankRules: tr('قواعد مطابقة الحركات البنكية'),
                rateSchedule: tr('جدولة أسعار الصرف'),
                rateSync: tr('جلب أسعار الصرف'),
                void: tr('إلغاء'),
                close: tr('إقفال'),
                reopen: tr('إعادة فتح'),
                reconstruct: tr('إنشاء تقرير لفترة مقفلة سابقًا'),
                master: tr('تعريف'),
                translation: tr('تعديل النص'),
                seed: tr('تهيئة مثال'),
                settings: tr('إعدادات'),
                user: tr('مستخدم'),
              }[x.action] ?? x.action,
            ),
            E(x.detail),
          ]),
        ),
      )
    );
  }
  function exportRecords(which) {
    const events = new Map(model.state.events.map((e) => [e.ref, e]));
    return csv(
      which,
      [tr('التاريخ'), tr('المرجع'), tr('العملية'), tr('البيان'), tr('القيمة'), tr('ملاحظة'),
        tr('الكمية المدخلة'), tr('وحدة القياس'), tr('المعامل أو المعادلة'), tr('كمية المخزون'), tr('وحدة المخزون'),
        tr('النسبة الدقيقة')],
      model.state.records.map((x) => {
        const e = events.get(x.ref);
        const code = e?.item || e?.manureItem;
        const stock = code && stockUnits.stockLabel(code);
        const eggs = e?.product === 'eggs' || ['daily','egg_waste','open_egg'].includes(x.type);
        const qty = e?.qty ?? e?.collected;
        const factor = eggs ? e.pack ?? e.eggPack ?? '1' : e?.formula ? formulaText(e.formula) : e?.factor ?? (stock && '1');
        return [x.date, x.ref, model.TYPE[x.type], x.detail, x.value / moneyScale(model.state), x.note,
          qty, eggs ? e.eggUom || stockUnits.packName(factor) : e?.uom || stock, factor,
          eggs ? e.stockQty ?? qty * factor : stock && (e.stockQty ?? qty), eggs ? tr('بيضة') : stock, e?.ratio];
      }),
    );
  }

  return { render: auditPage, exportRecords, documentResults, ...editor };
}
