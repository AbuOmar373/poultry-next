import { invoiceAmount } from './index.js';

export function createFinanceForm(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;
  const { flag, sf } = ui.fields;
  const { F } = ui.format;

  function financeFields(t, { choose, fl, amount, party, flockOpts, itemOpts }) {
    let specific, help;
    switch (t) {
      case 'capital':
        specific = [amount()];
        help = tr('التمويل يزيد النقدية ورأس المال وليس الإيراد.');
        break;
      case 'draw':
        specific = [amount()];
        help = tr('المسحوبات تخفض حقوق المالك والنقدية، ولا تدخل تكلفة البيض.');
        break;
      case 'expense':
        specific = [
          sf('expenseItem', tr('بند المصروف'), itemOpts),
          party(),
          fl(flockOpts, false),
          flag('admin', tr('هل المصروف إداري / توزيع؟')),
          flag('wages', tr('هل المبلغ أجور مستحقة؟')),
          amount(),
        ];
        help = tr('حدد القطيع للتكاليف المباشرة. للإدارة المشتركة اختر نعم واترك القطيع فارغًا.');
        break;
      case 'receive':
      case 'pay': {
        const opts = (model.state.invoices ?? [])
          .filter((i) => i.side === (t === 'pay' ? 'ap' : 'ar') && i.balance > 0)
          .map((i) => [
            i.ref,
            i.ref + ' · ' + i.party + ' ' + tr('· باقي') + ' ' +
              (i.foreign ? invoiceAmount(i) + ' ' + i.foreign.currency : F(i.balance / 100, 2) + ' ' + tr('ريال')),
          ]);
        specific = [sf('invoice', tr('الفاتورة المستحقة'), opts, choose(opts)), amount()];
        help = tr('القبض أو السداد يخفض الذمة فقط، ويمكن أن يكون جزئيًا.');
        break;
      }
      case 'open_cash':
        specific = [amount(tr('إجمالي البنك والصندوق عند الافتتاح'))];
        help = tr('يقابل النقد الموجود حقوق ملكية افتتاحية.');
        break;
      case 'open_due':
        specific = [
          sf(
            'direction',
            tr('نوع الذمة'),
            [
              ['ar', tr('عميل')],
              ['ap', tr('مورد')],
              ['wages', tr('أجور مستحقة')],
            ],
            'ar',
          ),
          party(tr('العميل / المورد / المستحق')),
          amount(tr('الرصيد المتبقي الافتتاحي')),
        ];
        help = tr('اربط السداد أو القبض اللاحق بمرجع الفاتورة الافتتاحية.');
        break;
    }
    return { specific, help };
  }

  return { financeFields };
}
