import { moneyScale } from '../../../public/base-currency.js';
import { matchesSearch } from '../../../public/search-text.js';
import { formulaText } from '../../../public/conversion-factors.js';

export function createAudit(ui) {
  const { model } = ui;
  const { table, refText, btn, header, panel, csv, stockUnits } = ui.widgets;
  const { tr } = ui.i18n;
  const { E, M } = ui.format;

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
          `<div class="actions">${btn(tr('عرض'), 'detail', x.ref, 'small')}${editable.has(x.ref) ? ui.recordDialogs.editTextButton('event', x.ref) : ''}${x.date > model.state.closedThrough ? btn(tr('إلغاء'), 'void', x.ref, 'small danger') : ''}</div>`,
        ]),
    );
  }
  function auditPage() {
    return (
      header(
        tr('سجل العمليات والتدقيق'),
        tr('كل مستند له مرجع؛ الإلغاء الموثق يعيد الحساب ولا يمحو الأصل من السجل'),
        btn(tr('تصدير الحركات'), 'export', 'records', '', 'download'),
      ) +
      panel(
        tr('الحركات المعتمدة حتى نهاية الشهر'),
        tr('ابحث برقم المستند أو وصفه، ثم اعرض تفاصيله أو ألغِ حركة غير مقفلة.'),
        `<div style="margin-bottom:10px"><input class="searchbox" id="search" type="search" dir="auto"
          aria-label="${tr('بحث في المستندات…')}" placeholder="${tr('بحث في المستندات…')}" value="${E(model.search)}"></div>
          <div id="document-results">${documentResults()}</div>`,
      ) +
      panel(
        tr('سجل المراجعة'),
        tr('آخر 500 نشاط؛ يشمل الإضافات والإلغاء والإقفال وإعادة الفتح'),
        table(
          [tr('الوقت'), tr('المستخدم'), tr('الإجراء'), tr('التفاصيل')],
          model.audit.map((x) => [
            refText(x.time.slice(0, 19).replace('T', ' ')),
            E(x.actor),
            E(
              {
                add: tr('إضافة'),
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
        const stock = e?.item && stockUnits.stockLabel(e.item);
        const eggs = e?.product === 'eggs' || ['daily','egg_waste','open_egg'].includes(x.type);
        const qty = e?.qty ?? e?.collected;
        const factor = eggs ? e.pack ?? e.eggPack ?? '1' : e?.formula ? formulaText(e.formula) : e?.factor ?? (stock && '1');
        return [x.date, x.ref, model.TYPE[x.type], x.detail, x.value / moneyScale(model.state), x.note,
          qty, eggs ? e.eggUom || stockUnits.packName(factor) : e?.uom || stock, factor,
          eggs ? qty * factor : stock && (e.stockQty ?? qty), eggs ? tr('بيضة') : stock, e?.ratio];
      }),
    );
  }

  return { render: auditPage, exportRecords, documentResults };
}
