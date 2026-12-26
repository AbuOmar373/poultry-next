export function createFlockForm(ui) {
  const { tf, nf, df, flag } = ui.fields;
  const { tr } = ui.i18n;

  function flockFields(t, { fl, barn, amount, price, party, raising, producing }) {
    // Suggest identifiers only. The first flock is created when the owner saves.
    const first = !ui.model.state.flocks.length;
    const flockCode = () => tf('code', tr('رمز القطيع'), first ? 'F01' : '');
    let specific, help;
    switch (t) {
      case 'flock':
        specific = [
          flockCode(),
          barn(first ? 'H01' : undefined),
          nf('count', tr('عدد الصيصان'), '', '1', 1),
          price(tr('سعر الصوص')),
          nf('freight', tr('النقل المباشر'), '0'),
          party(),
        ];
        help = tr('الشراء والنقل بداية تكلفة التربية، والسداد حركة مستقلة.');
        break;
      case 'ready':
        specific = [
          fl(raising),
          df('lastDay', tr('آخر يوم إنتاج مقدر')),
          nf('residual', tr('قيمة بيع القطيع المقدرة'), '0'),
        ];
        help = tr('ينقل تكلفة التهيئة حتى اليوم السابق، ويبدأ تحميلها على الإنتاج.');
        break;
      case 'open_flock':
        specific = [
          flockCode(),
          barn(first ? 'H01' : undefined),
          nf('count', tr('عدد الطيور عند الافتتاح'), '', '1', 1),
          amount(tr('تكلفة القطيع الأصلية / المجمعة')),
          flag('producing', tr('هل القطيع منتج؟'), 'yes'),
          nf('accumulated', tr('مجمع التحميل حتى الافتتاح'), '0'),
          nf('residual', tr('قيمة الاستبعاد المقدرة'), '0'),
          df('lastDay', tr('آخر يوم إنتاج مقدر (للمنتج فقط)'), '', false),
        ];
        help = tr(
          'لقطيع التربية اترك المجمع والمتبقي صفرًا. للمنتج أدخل التكلفة والمجمع وموعد نهاية الإنتاج الباقي.',
        );
        break;
      case 'mortality':
        specific = [fl(raising), nf('count', tr('عدد النافق'), '', '1', 1)];
        help = tr('للنفوق المعتاد أثناء التربية. نفوق الإنتاج يُسجل في اليومية.');
        break;
      case 'dispose':
        specific = [fl(producing), party(tr('اسم مشتري القطيع (إن وجد)'), false), amount(tr('حصيلة البيع'), '0')];
        help = tr('استبعاد كامل القطيع بعد نهاية اليوم؛ يبقى البيض المخزن قابلًا للبيع.');
        break;
    }
    return { specific, help };
  }

  return { flockFields };
}
