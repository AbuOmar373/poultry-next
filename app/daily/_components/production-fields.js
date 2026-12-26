export function createProductionForm(ui) {
  const { nf } = ui.fields;
  const { tr } = ui.i18n;

  function productionFields(t, { fl, eggUnits, producing, amount, qty, flockOpts }) {
    let specific, help;
    switch (t) {
      case 'daily':
        specific = [
          fl(producing),
          nf('collected', tr('البيض المجمع'), '', '1'),
          ...eggUnits(),
          nf('rejected', tr('المرفوض عند الجمع'), '0', '1'),
          nf('dead', tr('النفوق المعتاد خلال اليوم'), '0', '1'),
          nf('waste', tr('تالف بعد دخول المخزون'), '0', '1'),
        ];
        help = tr(
          'الصالح = المجمع ناقص المرفوض. النفوق يظهر في بداية اليوم التالي. اليومية لا تخصم العلف؛ سجل الاستهلاك الفعلي مستقلًا.',
        );
        break;
      case 'open_egg':
        specific = [fl(producing), qty(tr('عدد البيض الافتتاحي'), '', '1'), ...eggUnits(), amount(tr('قيمة البيض الافتتاحي'))];
        help = tr('مخزون موجود قبل بداية التسجيل، وليس إنتاجًا جديدًا.');
        break;
      case 'egg_waste':
        specific = [fl(flockOpts), qty(tr('عدد البيض التالف'), '', '1'), ...eggUnits()];
        help = tr('للتلف بعد التخزين، ولا تكرر التلف المسجل في اليومية.');
        break;
    }
    return { specific, help };
  }

  return { productionFields };
}
