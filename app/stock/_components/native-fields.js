import {customDefinition,customTargets} from '../../../public/stock-custom-fields.js';
import {stockForms} from '../../../public/stock-form-catalog.js';
import {applyStandardFields,mountCustomFields,mountCustomItem,readCustomFields,renderCustomFields} from './custom-inputs.js';

// Only editors participate. Operations against a posted record (receive,
// cancel, assign, approve, etc.) keep its original snapshot.
const editors={
  'stock-warehouse-form':'stock-warehouse','stock-warehouse-type-form':'stock-warehouse-type',
  'stock-request-form':'stock-request','stock-request-rule':'stock-reorder','stock-request-reorder':'stock-request',
  'stock-putaway-form':'stock-putaway','stock-alternative-form':'stock-alternative',
  'stock-inventory-dimension-edit':'stock-inventory-dimension','stock-cost-new':'stock-landed-cost',
  'stock-standard-new':'stock-standard-cost','stock-repost-close':'stock-closing',
  'stock-repost-run':'stock-repost','stock-repost-settings':'stock-reposting-settings',
  'stock-supply-bom':'stock-bom','stock-supply-quote':'stock-supplier-quote',
  'stock-shop-employee':'stock-employee','stock-shop-station':'stock-workstation','stock-shop-route':'stock-routing',
  'stock-shop-card':'stock-job-card','stock-shop-corrective':'stock-job-card',
  'stock-extra-product':'stock-product','stock-extra-price':'stock-price',
};
function editor(form,view) {
  const id=form.id;
  if (id==='stock-shipping-submit' || id.startsWith('stock-catalogue-')) return form.dataset.kind;
  if (id==='stock-voucher-edit') return view==='stock-reconciliation'?'stock-reconciliation':'stock-voucher';
  if (id==='stock-production-edit') return view==='subcontracting-order'?'stock-subcontract-order':'stock-work-order';
  if (id.startsWith('stock-setup-')) return id.replace(/^stock-setup-(stock-)?/,'stock-');
  if (id.startsWith('stock-tool-')) return id.replace('stock-tool-','stock-');
  return editors[id];
}

const rowSelectors={
  'stock-voucher':'[data-voucher-line]','stock-reconciliation':'[data-voucher-line]',
  'stock-request':'[data-line]','stock-product':'[data-line]','stock-bom':'.stock-supply-line',
  'stock-shipment':'[data-parcel-row]',
};
const kindFor=target=>target==='stock-reconciliation'?'stock-voucher':target;
const targetFor=row=>row.kind==='stock-voucher' && ['adjust','open_stock'].includes(row.purpose)?
  'stock-reconciliation':row.kind;

// Some line editors are checklists, text lists or ranked stops. Use
// stable identities when a selection is removed or its rank changes.
function selectedRows(form,target,state) {
  const all=selector=>[...form.querySelectorAll(selector)];
  const selections=selector=>all(selector).map(el=>[el.name,el.closest('label')?.textContent.trim() || el.value]);
  if (form.id==='stock-request-reorder') return selections('[data-rule]:checked');
  if (target==='stock-landed-cost') return selections('[data-cost-line]:checked');
  if (target==='stock-trip') return all('[data-target]').filter(el=>el.value)
    .sort((a,b)=>a.valueAsNumber-b.valueAsNumber).map(el=>[el.dataset.target,el.dataset.target]);
  if (target==='stock-attribute' || target==='stock-bundle') {
    const text=form.elements.namedItem(target==='stock-bundle'?'serials':'options')?.value ?? '';
    return [...new Set(text.split(target==='stock-bundle'?/[\s,،]+/u:/\n/).map(s=>s.trim()).filter(Boolean))]
      .map(s=>[s,s]);
  }
  if (target==='stock-quality') {
    const template=state.stockRecords.find(r=>r.kind==='stock-quality-inspection-template' && r.code===form.elements.template?.value);
    return template?.criteria.map(c=>[c.parameter,c.parameter]) ?? [];
  }
  if (target==='stock-quality-inspection-template') return all('[data-criterion]').filter(el=>{
    const key=el.dataset.criterion;
    return ['manual','formula'].includes(form.elements.namedItem('mode-'+key)?.value) ||
      ['expected','min','max'].some(name=>form.elements.namedItem(name+'-'+key)?.value);
  }).map(el=>[el.dataset.criterion,el.querySelector('legend').textContent]);
  if (target==='stock-shipping-rule' && form.elements.basis?.value!=='fixed')
    return all('[data-band]').filter(el=>[...el.querySelectorAll('input')].some(inp=>inp.value))
      .map(el=>[el.dataset.band,el.dataset.band]);
  if (target==='stock-supplier-quote') return all('.stock-supply-line')
    .filter(el=>Number(el.querySelector('[name^="qty_"]')?.value)>0)
    .map(el=>[el.dataset.index,el.querySelector('legend').textContent]);
  if (target==='stock-packing') return [['1',form.elements.code?.value]];
  return [];
}

function mountLines(form,target,state) {
  const {schema}=form.customConfig;
  if (!schema.items?.length && !schema.itemStandard?.length) return;
  let serial=0;
  const selector=form.id==='stock-request-reorder'?null:rowSelectors[target];
  if (selector) {
    const mount=()=>{
      for (const [index,card] of [...form.querySelectorAll(selector)].entries()) {
        if (card.dataset.stockFieldsMounted) continue;
        card.dataset.stockFieldsMounted='yes';
        mountCustomItem(form,card,serial++,{previousIndex:index});
      }
    };
    mount();
    const observer=new MutationObserver(mount);
    observer.observe(form,{subtree:true,childList:true});
    form.closest('dialog')?.addEventListener('close',()=>observer.disconnect(),{once:true});
    return;
  }
  if (!schema.items?.length) return;
  const area=document.createElement('div'),cards=new Map();
  form.querySelector('.form-error').before(area);
  let signature='';
  const refresh=event=>{
    if (area.contains(event?.target)) return;
    const rows=selectedRows(form,target,state).slice(0,200);
    const order=JSON.stringify(rows);
    if (signature===order) return;
    signature=order;
    const fragment=document.createDocumentFragment();
    for (const [index,[key,label]] of rows.entries()) {
      let card=cards.get(key);
      if (!card) {
        card=document.createElement('section');
        const caption=document.createElement('bdi');
        caption.textContent=label;
        card.append(caption);
        cards.set(key,card);
        area.append(card);
        mountCustomItem(form,card,serial++,{previousIndex:index});
      }
      fragment.append(card);
    }
    area.replaceChildren(fragment);
  };
  form.addEventListener('input',refresh);
  form.addEventListener('change',refresh);
  form.addEventListener('draft-restored',refresh);
  form.refreshCustomLines=refresh;
  refresh();
}

export function mountNativeStock(ui,view) {
  const form=document.querySelector('#dialog[open] form');
  if (!form || form.customConfig) return;
  const target=editor(form,view),state=ui.model.state;
  if (!target || !Object.hasOwn(customTargets,target) || !customDefinition(state,target).version) return;
  const id=form.elements.namedItem('code')?.value || (stockForms[target]?.single?'settings':form.dataset.original);
  const previous=state.stockRecords.find(row=>targetFor(row)===target && row.code===id);
  mountCustomFields(ui,form,target,previous);
  if (!form.customConfig) return;
  form.nativeStockKind=kindFor(target);
  // Several older editors pass all FormData entries to their strict
  // document validator. Custom values travel in a separate typed object.
  form.addEventListener('formdata',({formData})=>{
    for (const el of form.querySelectorAll('.stock-custom-inputs [name]')) formData.delete(el.name);
  });
  mountLines(form,target,state);
}

export function nativeStockPayload(body) {
  const form=document.querySelector('#dialog[open] form');
  if (!form?.nativeStockKind || form.nativeStockKind!==body.kind) return body;
  form.refreshCustomLines?.();
  const extra=readCustomFields(form);
  if (!extra.customFields?.items?.length) delete extra.customFields?.items;
  const values={...body.values,...extra};
  return {...body,values:applyStandardFields(form,values)};
}

export function nativeFieldDetails(ui,target) {
  if (!ui.permissions.finance() || !Object.hasOwn(customTargets,target)) return '';
  const {format:{E},model}=ui;
  const rows=model.state.stockRecords.filter(row=>targetFor(row)===target && row.customFieldMeta?.length);
  const list=rows.map(row=>{
    const details=renderCustomFields(ui,row);
    return details?'<details class="stock-custom-json"><summary><bdi>'+E(row.code)+'</bdi></summary>'+details+'</details>':'';
  }).join('');
  return list?ui.widgets.panel(ui.i18n.tr('الحقول المخصصة'),customTargets[target],list):'';
}
