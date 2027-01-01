import { readPackaging } from '../../../public/sale-packaging.js';
import { stockTrace } from '../../../public/stock-trace.js';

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
  return [...root.querySelectorAll('[data-track-line]')].map(row=>({
    item:row.dataset.trackLine,
    batch:row.querySelector('[data-track-batch]')?.value ?? '',
    serials:row.querySelector('[data-track-serials]')?.value.trim() ?? '',
    qty:row.querySelector('[data-track-qty]').value,
  })).filter(row=>row.batch || row.serials || row.qty);
}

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
    const original=source?.lines?.[line-1] ?? source;
    const bundle=invoice ? original?.postedBundle : form.dataset.type==='sale'
      && state.stockRecords?.find(row=>row.kind==='stock-product' && !row.disabled && row.code===item);
    const components=bundle?.lines?.map(part=>part.item) ?? [];
    const location=root.querySelector('[name="location"], [name^="location_"]')?.value;
    const products=[...new Set([item,...components,pack?.trayItem,pack?.cartonItem].filter(Boolean))]
      .map(code=>state.items.find(i=>i.code===code)).filter(i=>i?.hasBatchNo || i?.hasSerialNo);
    const day=form.elements.date?.value;
    const key=JSON.stringify([day,line,location,pack?.location,products.map(i=>i.code)]);
    if (!restored && key===displayed) return;
    displayed=key;
    const current=restored ?? readTracking(root);
    slot.replaceChildren();
    if (!products.length) return;
    const trace=traceAt(state,day);
    for (const product of products) {
      const area=document.createElement('section');
      const warehouse=product.code===item || components.includes(product.code) ? location : pack?.location;
      const sourceLine=invoice && bundle ? state.materialMoves.find(m=>m.ref===invoice && m.bundle &&
        m.saleLineNo===line && m.item===product.code)?.lineNo : line;
      const serials=product.hasSerialNo && (invoice || ['consume','transfer','sale','waste','adjust'].includes(form.dataset.type))
        ? [...(trace.serials?.values() ?? [])].filter(s=>s.item===product.code && (invoice
          ? s.type==='sale' && s.ref===invoice && (s.lineNo ?? 1)===sourceLine ||
            s.location && s.receipt.ref===invoice && (s.receipt.lineNo ?? 1)===line
          : s.location===warehouse)) : [];
      const options=[...(state.consumptionBatches ?? trace.batches?.values() ?? [])].filter(r=>r.item===product.code);
      const help=product.hasBatchNo && !options.length ? tr('أنشئ دفعة للصنف من المخازن قبل الترحيل.')
        : tr('تُحسب الكمية بوحدة المخزون. اتركها فارغة لتخصيص كامل الحركة في سطر واحد.');
      area.innerHTML=`<strong>${E(tr('التتبع الإلزامي'))} · ${E(product.name)} · ${E(product.unit)}</strong>
        <small>${E(help)}</small><div data-track-lines></div>`;
      slot.append(area);
      const lines=area.querySelector('[data-track-lines]');
      function add(input={}) {
        const row=document.createElement('div');
        row.dataset.trackLine=product.code;
        const batchOptions=options.map(batch=>{
          const available=warehouse && batch.bins ? (batch.bins.get(warehouse) ?? 0) : batch.qty;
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
      area.append(extra);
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
