import {secondaryTypes,valuationModes} from '../../../public/stock-production.js';
import {minorUnits} from '../../../public/invoice-currency.js';

export function outputLabels(tr) {
  return {'co-product':tr('منتج مشترك'),'by-product':tr('منتج ثانوي'),scrap:tr('خردة'),
    additional:tr('منتج تام إضافي'),percent:tr('نسبة من تكلفة المكوّنات'),rate:tr('سعر التقييم'),
    manual:tr('سعر يدوي')};
}

export function outputFields(ui,chooseItems) {
  const {fields:{sf,nf,field},i18n:{tr},format:{E,F}}=ui;
  const labels=outputLabels(tr);
  const select=values=>values.map(key=>[key,labels[key]]);
  const pct=(id,label,value)=>field({...nf(id,label,value || '0','0.001',0),max:100});
  const html=()=>`<section class="stock-order-preview stock-output-options">
    <div class="stock-order-heading"><strong>${E(tr('الفاقد والمخرجات الثانوية'))}</strong>
      <button type="button" class="btn small" data-output-add>${E(tr('إضافة ناتج'))}</button></div>
    <div class="stock-output-summary">${pct('lossPercent',tr('نسبة فاقد التصنيع (%)'),'0')}
      <strong aria-live="polite" data-primary-share></strong></div>
    <div data-outputs></div>
    <p class="caption">${E(tr('تُخصم قيمة المخرجات المسعّرة أولًا، ثم تُوزّع النسب من تكلفة المواد المتبقية.'))}</p>
  </section>`;
  const read=form=>[...form.querySelectorAll('[data-output-row]')].map(row=>{
    const val=name=>row.querySelector('[name^="out'+name+'_"]').value;
    const valuation=val('Mode');
    return {item:val('Item'),type:val('Type'),qty:val('Qty'),lossPercent:val('Loss'),valuation,
      ...(valuation==='percent' && {percent:val('Share')}),...(valuation==='manual' && {rate:val('Rate')})};
  });
  function mount(form) {
    const box=form.querySelector('[data-outputs]'),add=form.querySelector('[data-output-add]');
    let serial=0;
    const refresh=()=>{
      let left=100000;
      for (const l of read(form)) if (l.valuation==='percent') left-=minorUnits(l.percent,3) ?? 0;
      form.elements.lossPercent.setCustomValidity(left<0?tr('مجموع حصص المخرجات يتجاوز 100٪.'):'');
      form.querySelector('[data-primary-share]').textContent=tr('حصة المنتج الرئيسي')+' · '+F(left/1000)+'٪';
      add.disabled=box.childElementCount>=30;
    };
    function insert(l={}) {
      const i=serial++,row=document.createElement('fieldset');
      row.className='stock-supply-line stock-output-row';
      row.dataset.outputRow='';
      row.innerHTML=field(sf('outItem_'+i,tr('الصنف الناتج'),chooseItems(),l.item))+
        field(sf('outType_'+i,tr('نوع الناتج'),select(secondaryTypes),l.type ?? 'by-product'))+
        field(nf('outQty_'+i,tr('الكمية قبل الفاقد'),l.qty ?? '1','0.001','0.001'))+
        pct('outLoss_'+i,tr('نسبة الفاقد (%)'),l.lossPercent)+
        field(sf('outMode_'+i,tr('طريقة التقييم'),select(valuationModes),l.valuation ?? 'percent'))+
        pct('outShare_'+i,tr('حصة التكلفة (%)'),l.percent)+
        field(nf('outRate_'+i,tr('سعر الوحدة'),l.rate ?? '0','0.0001',0))+
        `<button type="button" class="btn small ghost danger" data-output-delete>${E(tr('حذف'))}</button>`;
      box.append(row);
      const control=key=>row.querySelector('[name="out'+key+'_'+i+'"]');
      const update=()=>{
        for (const [key,mode] of [['Rate','manual'],['Share','percent']]) {
          const input=control(key);
          input.closest('.field').hidden=input.disabled=control('Mode').value!==mode;
        }
        control('Loss').max='99.999';
        refresh();
      };
      row.addEventListener('input',update);
      row.addEventListener('change',update);
      row.querySelector('[data-output-delete]').onclick=()=>{row.remove();refresh();};
      update();
    }
    add.onclick=()=>insert();
    form.elements.lossPercent.max='99.999';
    refresh();
    return previous=>{
      box.replaceChildren();
      serial=0;
      for (const row of read(previous)) insert(row);
      refresh();
    };
  }
  return {html,mount,read};
}
