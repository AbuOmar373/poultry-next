import { purchaseSuppliers } from '../../accounts/_components/parties/statements.js';

export function createStockForm(ui) {
  const { nf, sf, tf } = ui.fields;
  const { tr } = ui.i18n;
  const { E } = ui.format;

  function supplierField() {
    const field = tf('party', tr('اسم المورد'));
    if (!ui.permissions.finance()) return field;
    return { ...field, list: 'purchase-suppliers', autocomplete: 'off',
      help: tr('ابحث عن مورد أو أدخل اسمًا جديدًا.') };
  }

  function mountSuppliers(form) {
    const list = form.elements.party.getAttribute('list');
    if (!list) return;
    const suppliers = purchaseSuppliers(ui.model.state);
    form.suppliers = new Map(suppliers.map(row => [row.name, row]));
    form.insertAdjacentHTML('beforeend', `<datalist id="${E(list)}">${suppliers.map(({ name, ref }) =>
      `<option value="${E(name)}" label="${E(ref)}"></option>`).join('')}</datalist>`);
  }

  function prepareSupplier(form, raw) {
    if (!form.suppliers) return;
    const name = raw.party.trim();
    const selected = form.suppliers.get(name);
    if (selected) raw.partyRef = selected.ref;
    else if ([...form.suppliers.values()].some(row => row.party === name))
      throw Error(tr('يتطابق الاسم مع أكثر من مورد. اختر المورد من القائمة.'));
  }

  function stockFields(t, { loc, item, fl, amount, qty, uom, price, locOpts }) {
    let specific, help;
    switch (t) {
      case 'purchase':
        specific = [item(), loc(), qty(), uom(), price(), nf('freight', tr('نقل مباشر للمواد'), '0'), supplierField()];
        help = tr('يزيد المخزون ويحسب المتوسط المتحرك ويثبت المستحق على المورد.');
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

  return { stockFields, mountSuppliers, prepareSupplier };
}
