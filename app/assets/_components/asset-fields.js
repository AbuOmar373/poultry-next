export function createAssetForm(ui) {
  const { tf, sf, nf, flag, df, newRef } = ui.fields;
  const { tr } = ui.i18n;
  const { assetCategories, assetScopes } = ui.assets;

  function assetFields(t, { choose, amount, party, pendingAssets, barn, itemOpts }) {
    const details = () => [
      ...(t === 'asset_edit' ? [] : [sf('assetItem', tr('صنف الأصل الثابت'), itemOpts, '', false)]),
      { ...tf('code', tr('رمز الأصل')), readOnly: t === 'asset_edit' },
      tf('name', tr('اسم الأصل')),
      sf('category', tr('نوع الأصل'), Object.entries(assetCategories()), 'building'),
      sf('allocationScope', tr('التخصيص'), Object.entries(assetScopes()), 'single'),
      { ...barn(), full: true },
    ];
    let specific, help, fields;
    switch (t) {
      case 'asset':
        specific = [
          ...details(),
          party(),
          amount(tr('تكلفة الفاتورة (ريال)')),
          nf('residual', tr('القيمة المتبقية'), '0'),
          nf('lifeMonths', tr('العمر المتوقع بالشهور'), '', '1'),
          flag('readyNow', tr('هل الأصل جاهز الآن؟'), 'yes'),
        ];
        help = tr('للإنشاء المستمر اختر «لا»، ثم أضف المستخلصات واعتمد الجاهزية لاحقًا.');
        break;
      case 'asset_edit':
        fields = [
          df('date', tr('تاريخ السريان')),
          { ...tf('ref', tr('رقم المستند'), newRef(t)), readOnly: true },
        ];
        specific = [
          ...details(),
          amount(tr('التكلفة الإجمالية (ريال)')),
          nf('residual', tr('القيمة المتبقية')),
          { ...nf('lifeMonths', tr('العمر الكلي من تاريخ الجاهزية بالشهور'), '', '1'), full: true },
        ];
        help = tr('يسري التعديل من التاريخ المحدد. تبقى حسابات الفترات المقفلة والإهلاك السابق كما هي.');
        break;
      case 'asset_add':
        specific = [
          sf('asset', tr('الأصل تحت التنفيذ'), pendingAssets, choose(pendingAssets)),
          party(),
          amount(tr('تكلفة المستخلص')),
        ];
        break;
      case 'asset_ready':
        specific = [sf('asset', tr('الأصل تحت التنفيذ'), pendingAssets, choose(pendingAssets))];
        help = tr('ينقل رصيد الإنشاء إلى الأصل ويبدأ الإهلاك من الجاهزية.');
        break;
      case 'open_asset':
        specific = [
          ...details(),
          amount(tr('التكلفة الأصلية')),
          nf('accumulated', tr('مجمع الإهلاك حتى الافتتاح'), '0'),
          nf('residual', tr('القيمة المتبقية'), '0'),
          nf('lifeMonths', tr('العمر المتبقي بالشهور'), '', '1'),
        ];
        help = tr('أصل جاهز عند الافتتاح؛ يحسب الإهلاك المستقبلي من الصافي ناقص المتبقي.');
        break;
    }
    return { specific, help, fields };
  }

  return { assetFields };
}
