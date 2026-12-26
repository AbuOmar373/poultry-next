import { currencyPrecision, baseCurrency } from '../../../../public/base-currency.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { salePrice } from './sales-editor.js';

// Allocate the charge before VAT. Differences between rounded cumulative
// shares keep even a one-fils charge intact across up to 50 lines.
export function distributeFreight(lines,amount,precision,basis) {
  const total = minorUnits(amount,precision);
  if (total===null || !lines.length || !['value','qty'].includes(basis)) return null;
  const weights = [];
  let sum = 0n;
  for (const {qty,price,discountRate} of lines) {
    const units = minorUnits(qty,3);
    const rate = basis==='qty' ? 1 : minorUnits(salePrice(price,discountRate).price,4);
    if (!units || rate===null) return null;
    const weight = BigInt(units)*BigInt(rate);
    weights.push(weight);
    sum += weight;
  }
  if (!sum) return null;
  let before = 0n, cumulative = 0n;
  return weights.map(weight=>{
    cumulative += weight;
    const through = (BigInt(total)*cumulative+sum/2n)/sum;
    const share = through-before;
    before = through;
    return Number(share);
  });
}

export function freightTools({tr,E}) {
  return '<details class="pi-freight" hidden><summary>'+E(tr('توزيع تكلفة النقل'))+'</summary>'+
    '<p class="caption">'+E(tr('يستبدل التوزيع مبالغ النقل الموجودة في البنود قبل احتساب الضريبة.'))+'</p>'+
    '<div class="si-filters"><label><span>'+E(tr('إجمالي النقل'))+' · <bdi data-freight-unit></bdi></span>'+
    '<input type="text" inputmode="decimal" autocomplete="off" data-freight-amount></label>'+
    '<label><span>'+E(tr('أساس التوزيع'))+'</span><select class="select-top" data-freight-basis>'+
    '<option value="value">'+E(tr('قيمة البنود بعد الخصم'))+'</option><option value="qty">'+E(tr('الكمية'))+
    '</option></select></label><button type="button" class="btn small" data-freight-apply>'+E(tr('توزيع'))+
    '</button></div><p role="status" class="caption"></p></details>';
}

export function syncFreight(form,state,quote,count) {
  const box = form.querySelector('.pi-freight');
  if (!box) return;
  box.hidden = count<2;
  const unit = box.querySelector('[data-freight-unit]');
  const currency = quote?.currency ?? baseCurrency(state);
  if (unit.textContent!==currency || box.hidden) box.querySelector('input').value = '';
  unit.textContent = currency;
  box.querySelector('[role=status]').textContent = '';
}

export function bindFreight(form,ctx,rows,quote,update) {
  const box = form.querySelector('.pi-freight');
  const total = box.querySelector('input');
  const output = box.querySelector('[role=status]');
  const apply = ()=>{
    const precision = quote()?.precision ?? currencyPrecision(ctx.state);
    const controls = rows();
    const data = controls.map(c=>({qty:c.qty.value,price:c.price.value,discountRate:c.discountRate.value}));
    const shares = distributeFreight(data,total.value.trim(),precision,box.querySelector('select').value);
    if (!shares) {
      output.textContent = ctx.tr('راجع إجمالي النقل وكميات البنود وأسعارها وأساس التوزيع.');
      return;
    }
    controls.forEach((c,i)=>{ c.freight.value = (shares[i]/10**precision).toFixed(precision); });
    update();
    output.textContent = ctx.tr('وُزّعت تكلفة النقل. راجع مبالغ البنود قبل الحفظ.');
  };
  box.querySelector('button').addEventListener('click',apply);
  box.addEventListener('input',()=>{ output.textContent=''; });
  total.addEventListener('keydown',event=>{
    if (event.key==='Enter') { event.preventDefault(); apply(); }
  });
}
