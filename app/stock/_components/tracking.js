import { readPackaging } from '../../../public/sale-packaging.js';
import { stockTrace } from '../../../public/stock-trace.js';
import { suggestTracking, trackingHolds, availableSerial, availableBatch } from '../../../public/stock-tracking-suggest.js';
import { stockThousandths } from '../../../public/stock-units.js';
import { stockByRatio } from '../../../public/conversion-ratios.js';
import { stockFormulaQuantity } from '../../../public/conversion-formulas.js';
import { salePackagingPlan } from '../../../public/packaging-rules.js';
import { findUnit } from '../../../public/units.js';

const snapshots=new WeakMap();
function traceAt(state,day) {
  const cached=snapshots.get(state);
  if (cached?.day===day) return cached.trace;
  const trace=stockTrace((state.stockRecords ?? []).filter(r=>!day || !r.date || r.date<=day),
    (state.materialMoves ?? []).filter(m=>!day || m.date<=day));
  snapshots.set(state,{day,trace});
  return trace;
}

// Suggestions help pick a serial at the source. Posting still verifies
// the sequence against all other movements, including later ones.
function serialPicker(row,choices,tr) {
  const select=document.createElement('select');
  const numbers=row.querySelector('textarea');
  const batch=row.querySelector('[data-track-batch]');
  select.setAttribute('aria-label',tr('الأرقام التسلسلية المتاحة'));
  select.dataset.serialPicker='';
  function options() {
    const chosen=new Set(numbers.value.split(/[\s,،]+/u));
    const available=choices.filter(s=>(!batch || batch.value===s.batch) && !chosen.has(s.code));
    select.replaceChildren(new Option(tr('الأرقام التسلسلية المتاحة')+' · '+available.length,''),
      ...available.slice(0,500).map(s=>new Option(s.code,s.code)));
    select.disabled=!available.length;
  }
  select.addEventListener('change',()=>{
    if (!select.value) return;
    numbers.value=[numbers.value.trim(),select.value].filter(Boolean).join(' ');
    numbers.dispatchEvent(new Event('input',{bubbles:true}));
    options();
  });
  batch?.addEventListener('change',options);
  numbers.addEventListener('change',options);
  numbers.after(select);
  options();
}

export function readTracking(root) {
  if (!root?.trackingEditor) return [];
  return allocations(root);
}

function allocations(root) {
  return [...root.querySelectorAll('[data-track-line]')].map(row=>({
    item:row.dataset.trackLine,
    batch:row.querySelector('[data-track-batch]')?.value ?? '',
    serials:row.querySelector('[data-track-serials]')?.value.trim() ?? '',
    qty:row.querySelector('[data-track-qty]').value,
  })).filter(row=>row.batch || row.serials || row.qty);
}

function requiredUnits(root,state,product,item,pack,bundle,type) {
  const control=root.querySelector('[name="qty"],[name^="qty_"]');
  const qty=root.dataset.trackQty ?? root.elements?.reservedQty?.value ?? control?.value;
  const count=stockThousandths(qty,'1');
  if (count==null || control?.validity?.badInput) return;
  const unit=root.querySelector('[name="uom"],[name^="uom_"]');
  if (product.code!==item) {
    const part=bundle?.lines.find(p=>p.item===product.code);
    if (part) return stockThousandths(qty,part.qty);
    const original=state.items.find(p=>p.code===item);
    const plan=salePackagingPlan(state,original,unit?.value || original?.unit,(label,code)=>findUnit(state,label,code));
    if (plan?.trays && product.code===pack?.trayItem) return count*plan.trays;
    if (plan?.boxed && product.code===pack?.cartonItem) return count;
    return;
  }
  if (!unit || root.dataset.trackQty!==undefined) return count;
  const option=unit.selectedOptions[0],conversion=option?.conversion ?? option?.dataset;
  if (conversion?.formula) {
    const result=stockFormulaQuantity(conversion.formula,qty,type==='adjust');
    return result==null?undefined:stockThousandths(result,'1');
  }
  if (conversion?.ratio) return stockByRatio(BigInt(count),conversion.ratio)?.result;
  return stockThousandths(qty,conversion?.factor ?? (unit.selectedIndex===0?'1':null));
}

function suggestionControls({area,lines,extra,add,root,form,state,product,item,pack,bundle,day,warehouse,type,trace,holds,tr,E}) {
  const picker=document.createElement('div');
  picker.className='stock-route-options';
  picker.innerHTML=`<label>${E(tr('طريقة الاختيار'))}
    <select data-track-method>
      <option value="FIFO">${E(tr('الأقدم ورودًا'))} · FIFO</option>
      <option value="LIFO">${E(tr('الأحدث ورودًا'))} · LIFO</option>
      ${product.hasBatchNo?`<option value="FEFO">${E(tr('الأقرب انتهاءً'))} · FEFO</option>`:''}
    </select></label>
    <button type="button" class="btn small" data-track-suggest>${E(tr('تخصيص المتبقي تلقائيًا'))}</button>`;
  const message=document.createElement('small');
  message.setAttribute('role','status');
  picker.append(extra);
  area.append(picker,message);
  area.dataset.trackProduct=product.code;
  area.dataset.trackLocation=warehouse ?? '';
  area.trackingDemand=()=>requiredUnits(root,state,product,item,pack,bundle,type);
  const clear=()=>{message.textContent='';};
  area.addEventListener('input',clear);
  area.addEventListener('change',clear);
  area.addEventListener('click',e=>{if (e.target.matches('[data-track-remove],[data-track-add]')) clear();});
  picker.querySelector('button').onclick=()=>{
    clear();
    const others=[];
    for (const section of form.querySelectorAll('[data-track-product]')) {
      if (section===area || section.dataset.trackProduct!==product.code || section.dataset.trackLocation!==warehouse) continue;
      const prior=allocations(section);
      // A single allocation without a quantity uses that row's entire movement.
      if (prior.length===1 && !prior[0].qty && type!=='adjust') prior[0].qty=String(section.trackingDemand()/1000);
      others.push(...prior);
    }
    const method=picker.querySelector('select').value;
    const result=suggestTracking(trace,{product,location:warehouse,day,type,qty:area.trackingDemand(),method,holds,
      current:allocations(area),others,limit:100-readTracking(root).length});
    if (result.error) {
      const messages={input:tr('راجع المستودع والتاريخ وكمية الصرف بوحدة المخزون.'),
        complete:tr('تم تخصيص الكمية بالكامل.'),
        manual:tr('راجع بيانات التتبع المدخلة وأكمل كمية كل سطر أولًا.'),
        limit:tr('يتطلب التخصيص أكثر من 100 سطر. قسّم الحركة.'),
        shortage:tr('لا يكفي الرصيد المتاح للتتبع. الكمية الناقصة {qty}',{qty:(result.missing ?? 0)/1000})};
      message.textContent=messages[result.error];
      return;
    }
    for (const element of [...lines.children]) if (!allocationsForLine(element)) element.remove();
    result.rows.forEach(add);
    lines.querySelector('[data-track-qty]').dispatchEvent(new Event('input',{bubbles:true}));
    message.textContent=tr('راجع الكميات المقترحة قبل الترحيل.');
  };
}

const allocationsForLine=row=>[...row.querySelectorAll('[data-track-qty],[data-track-batch],[data-track-serials]')]
  .some(control=>control.value.trim() || control.validity.badInput);

// Inputs are intentionally unnamed. Each allocation belongs to a specific
// invoice row (or a packing component) and is never a document header field.
export function mountTracking(root,{state,tr,E},resolve,previous=[]) {
  if (!state.items.some(i=>i.hasSerialNo || i.hasBatchNo)) return;
  const slot=document.createElement('div');
  slot.className='stock-tracking';
  const anchor=root.querySelector('.acc-row-foot, .form-error');
  if (anchor) anchor.before(slot);
  else root.append(slot);
  const form=root.closest('form');
  let displayed='';
  function draw(restored) {
    const pack=readPackaging(root);
    const item=resolve();
    const invoice=form.id==='acc-return'?form.dataset.value:form.dataset.invoice;
    const line=Number(form.elements.lineNo?.value || 1);
    const source=invoice && state.events.find(e=>e.ref===invoice);
    // A billed note, including one matched after a direct invoice, owns
    // the serials under its movement reference rather than the bill number.
    const movement=form.elements.orderSource?.value || source?.postedStockBilling?.sources?.[line-1];
    const original=source?.lines?.[line-1] ?? source;
    const bundle=invoice ? original?.postedBundle : form.dataset.type==='sale'
      && state.stockRecords?.find(row=>row.kind==='stock-product' && !row.disabled && row.code===item);
    const components=bundle?.lines?.map(part=>part.item) ?? [];
    const location=root.dataset.trackSource ?? root.querySelector('[name="location"], [name^="location_"]')?.value ?? form.elements.location?.value;
    const products=[...new Set([item,...components,pack?.trayItem,pack?.cartonItem].filter(Boolean))]
      .map(code=>state.items.find(i=>i.code===code)).filter(i=>i?.hasBatchNo || i?.hasSerialNo);
    const day=form.dataset.trackDate ?? form.elements.date?.value;
    const reserving=form.id==='stock-request-allocate';
    // Repack/disassembly issue their inputs and receive their outputs.
    // Never offer existing serial numbers for an incoming line.
    const type=root.dataset.trackType || form.dataset.type;
    const canPick=['consume','transfer','sale','waste','adjust','stock_issue'].includes(type);
    const key=JSON.stringify([type,item,day,line,movement,location,pack?.location,products.map(i=>i.code)]);
    if (!restored && key===displayed) return;
    displayed=key;
    const current=restored ?? readTracking(root);
    slot.replaceChildren();
    if (!products.length) return;
    const trace=traceAt(state,day);
    const batches=movement && new Set(state.stockRecords.filter(r=>r.kind==='stock-bundle' &&
      !r.cancelled && r.ref===movement && r.batch).map(r=>r.batch));
    for (const product of products) {
      const area=document.createElement('section');
      const warehouse=product.code===item || components.includes(product.code) ? location : pack?.location;
      const holds=canPick && !invoice ? trackingHolds(state.stockRecords,product.code,warehouse,
        reserving?form.dataset.original:form.stockRequest?.code,Number(form.dataset.requestIndex),form.productionOrder) : undefined;
      const sourceLine=movement ? 1 : invoice && bundle ? state.materialMoves.find(m=>m.ref===invoice && m.bundle &&
        m.saleLineNo===line && m.item===product.code)?.lineNo : line;
      const serials=product.hasSerialNo && (invoice || canPick)
        ? [...(trace.serials?.values() ?? [])].filter(s=>s.item===product.code && (invoice
          ? s.type==='sale' && s.ref===(movement || invoice) && (s.lineNo ?? 1)===sourceLine ||
            s.location && s.receipt.ref===(movement || invoice) && (s.receipt.lineNo ?? 1)===(movement?1:line)
          : s.location===warehouse && availableSerial(holds,s.code) &&
            (!root.rejectedLots || root.rejectedLots.some(l=>l.serials.includes(s.code))))) : [];
      const options=[...(state.consumptionBatches ?? trace.batches?.values() ?? [])].filter(r=>r.item===product.code && (!batches || batches.has(r.code)) &&
        (!root.rejectedLots || root.rejectedLots.some(l=>l.batch===r.code)));
      const help=product.hasBatchNo && !options.length ? tr('أنشئ دفعة للصنف من المخازن قبل الترحيل.')
        : tr('تُحسب الكمية بوحدة المخزون. اتركها فارغة لتخصيص كامل الحركة في سطر واحد.');
      area.innerHTML=`<strong>${E(reserving?tr('حجز دفعات أو أرقام تسلسلية (اختياري)'):tr('التتبع الإلزامي'))} · ${E(product.name)} · ${E(product.unit)}</strong>
        <small>${E(help)}</small><div data-track-lines></div>`;
      slot.append(area);
      const lines=area.querySelector('[data-track-lines]');
      function add(input={}) {
        const row=document.createElement('div');
        row.dataset.trackLine=product.code;
        const batchOptions=options.map(batch=>{
          const available=warehouse && batch.bins ? availableBatch(holds,batch.code,batch.bins.get(warehouse) ?? 0) : batch.qty;
          const label=batch.code+(available==null?'':' · '+tr('المتاح {qty}',{qty:available/1000}))+(batch.expiry?' · '+batch.expiry:'');
          return `<option value="${E(batch.code)}">${E(label)}</option>`;
        }).join('');
        row.innerHTML=`${product.hasBatchNo ? `<label>${E(tr('الدفعة'))}<select data-track-batch><option value=""></option>${batchOptions}</select></label>` : ''}
          <label>${E(tr('الكمية'))}<input data-track-qty type="number" min="${product.wholeUnit?1:0.001}" step="${product.wholeUnit?1:0.001}" dir="ltr"></label>
          ${product.hasSerialNo ? `<label>${E(tr('الأرقام التسلسلية'))}<textarea data-track-serials dir="ltr" rows="2" maxlength="16000" placeholder="${E(tr('افصل الأرقام بمسافة أو فاصلة'))}"></textarea></label>` : ''}
          <button type="button" class="btn small ghost danger" data-track-remove>${E(tr('حذف'))}</button>`;
        if (product.hasBatchNo) row.querySelector('select').value=input.batch ?? '';
        if (product.hasSerialNo) {
          row.querySelector('textarea').value=Array.isArray(input.serials)?input.serials.join('\n'):input.serials ?? '';
          if (serials.length) serialPicker(row,serials,tr);
        }
        row.querySelector('input').value=input.qty ?? '';
        row.querySelector('button').onclick=()=>{
          row.remove();
          if (!lines.childElementCount) add();
        };
        lines.append(row);
      }
      const matches=current.filter(x=>x.item===product.code || !x.item && product.code===item);
      if (matches.length) matches.forEach(add);
      else add();
      const extra=document.createElement('button');
      extra.type='button';
      extra.className='btn small';
      extra.dataset.trackAdd='';
      extra.textContent=tr('إضافة سطر تتبع');
      extra.onclick=()=>{ if (lines.childElementCount<100) add(); };
      if (!invoice && state.stockRecords && canPick && !root.rejectedLots)
        suggestionControls({area,lines,extra,add,root,form,state,product,item,pack,bundle,day,warehouse,type,trace,holds,tr,E});
      else area.append(extra);
    }
  }
  root.trackingEditor=draw;
  draw(previous);
  const refresh=e=>{
    if (!slot.contains(e.target)) queueMicrotask(()=>draw());
  };
  root.addEventListener('input',refresh);
  root.addEventListener('change',refresh);
  root.addEventListener('draft-restored',refresh);
  if (root!==form && !form.dataset.trackingRows) {
    form.dataset.trackingRows='yes';
    form.addEventListener('input',({target})=>{
      if (['date','branch'].includes(target.name)) queueMicrotask(()=>{
        for (const line of form.querySelectorAll('[data-invoice-row]')) line.trackingEditor?.();
      });
    });
  }
}
