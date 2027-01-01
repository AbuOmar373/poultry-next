export function layerMethod(state) {
  return ['FIFO','LIFO'].includes(state?.valuationMethod) ? state.valuationMethod : '';
}

export function valuationCaption(state, tr) {
  return layerMethod(state) && tr('طريقة التقييم') + ' · ' + layerMethod(state);
}

export function createStockForm(ui) {
  const { nf, sf } = ui.fields;
  const { tr } = ui.i18n;

  function stockFields(t, { loc, item, fl, amount, qty, uom, price, party, locOpts }) {
    let specific, help;
    switch (t) {
      case 'purchase':
        specific = [item(), loc(), qty(), uom(), price(), nf('freight', tr('نقل مباشر للمواد'), '0'), party(tr('اسم المورد'))];
        help = valuationCaption(ui.model?.state, tr) || tr('يزيد المخزون ويحسب المتوسط المتحرك ويثبت المستحق على المورد.');
        break;
      case 'consume':
        specific = [fl(), item(), loc(), qty(tr('المستهلك فعليًا')), uom()];
        help = tr(
          'تدخل الكمية في تكلفة التربية أو الإنتاج حسب التاريخ. إذا كانت صفرًا، اكتب السبب. لا يتغير عدد البيض.',
        );
        break;
      case 'transfer':
        specific = [item(), loc(), sf('to', tr('الموقع المستلم'), locOpts), qty(), uom()];
        help = tr('النقل بين المواقع لا ينشئ مصروفًا.');
        break;
      case 'waste':
        specific = [item(), loc(), qty(tr('التالف')), uom()];
        help = tr('تلف المواد خسارة مستقلة، لا يُسجل أيضًا كاستهلاك.');
        break;
      case 'adjust':
        specific = [
          item(),
          loc(),
          qty(tr('الكمية الفعلية بعد الجرد')),
          uom(),
          price(tr('تكلفة الوحدة عند زيادة من رصيد صفر'), '0'),
        ];
        help = tr('يُسجل الفرق عن الرصيد الدفتري. عند الزيادة من رصيد صفر يلزم سعر موثق.');
        break;
      case 'open_stock':
        specific = [item(), loc(), qty(tr('كمية الافتتاح')), uom(), amount(tr('قيمة المخزون الافتتاحي'))];
        help = tr('لا يعد الرصيد الافتتاحي شراءً جديدًا.');
        break;
    }
    return { specific, help };
  }

  return { stockFields };
}
