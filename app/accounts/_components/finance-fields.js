import { currencyPrecision, moneyScale } from '../../../public/base-currency.js';
import { invoiceAmount } from './index.js';
import { installmentField } from './payments/installments.js';

export function createFinanceForm(ui) {
  const { model } = ui;
  const { tr } = ui.i18n;
  const { flag, sf, tf } = ui.fields;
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
          sf('costItemId', tr('بند المصروف'), itemOpts, '', true,
            tr('تظهر بنود الأجور والخدمات المتاحة للاستحقاق في تاريخ الحركة.')),
          { ...tf('liability', tr('تصنيف الالتزام'), '', false), disabled: true },
          party(),
          { ...tf('supplierBill', tr('رقم فاتورة المورد'), '', false,
            tr('لا تسجّل الخدمة مجددًا إذا أُثبتت بفاتورة شراء.')), maxLength: 80 },
          fl(flockOpts, false),
          flag('admin', tr('هل المصروف إداري / توزيع؟')),
          amount(),
        ];
        help = tr('حدد القطيع للتكاليف المباشرة. للإدارة المشتركة اختر نعم واترك القطيع فارغًا.');
        break;
      case 'receive':
      case 'pay': {
        const bills = (model.state.invoices ?? [])
          .filter((i) => i.side === (t === 'pay' ? 'ap' : 'ar') && i.balance > 0);
        const opts = bills.map((i) => [
            i.ref,
            i.ref + ' · ' + i.party + ' ' + tr('· باقي') + ' ' +
              (i.foreign ? invoiceAmount(i, model.state) + ' ' + i.foreign.currency : F(i.balance / moneyScale(model.state), currencyPrecision(model.state)) + ' ' + tr('ريال')),
          ]);
        specific = [sf('invoice', tr('الفاتورة المستحقة'), opts, choose(opts)), amount(),
          ...installmentField(model.state,sf,tr,bills)];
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
