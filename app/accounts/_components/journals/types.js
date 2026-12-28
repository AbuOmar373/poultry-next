export const voucherTypes = tr=>({
  intercompany:tr('قيد بين الشركات'),
  journal:tr('قيد يومية'),bank:tr('قيد بنكي'),cash:tr('قيد نقدي'),contra:tr('تحويل داخلي'),
  periodic:tr('قيد مخزون دوري'),
  period_closing:tr('قيد إقفال الفترة'),
  asset_disposal:tr('قيد استبعاد أصل'),
  excise:tr('قيد ضريبة انتقائية'),
  card:tr('قيد بطاقة ائتمان'),opening:tr('قيد افتتاحي'),write_off:tr('قيد شطب'),
  exchange_gain_loss:tr('أرباح وخسائر الصرف'),deferred_revenue:tr('إيراد مؤجل'),deferred_expense:tr('مصروف مؤجل'),
});
