import { stockControls } from './shared.js';
import { dimensionFields, dimensionText, readDimensions, showDimensionFields } from './dimension-fields.js';
import { mountTracking, readTracking } from './tracking.js';
import { billLines,voucherBalances } from '../../../public/stock-voucher.js';

const prefix='stock-voucher-';
const countType=p=>p==='adjust' || p==='open_stock';
const conversion=p=>p==='repack' || p==='disassemble';
const priced=p=>p==='open_stock' || p==='stock_receipt';
const dataRows=form=>[...form.querySelectorAll('[data-voucher-line]')];
const control=(row,key)=>row.querySelector('[name^="'+key+'_"]');
const outputLine=row=>control(row,'output')?.value==='output';
const shareUnits=value=>/^\d{1,3}(?:\.\d{1,3})?$/.test(value)?Math.round(Number(value)*1000):0;
const lineKey=(item,output)=>JSON.stringify([item,!!output]);

export function createVouchers(ui) {
  const {model,i18n:{tr},permissions:{finance},format:{E,Q,F},widgets:{table,btn,itemName,locName,pill,panel,csv},
    fields:{dialog:open,formHTML,field,tf,df,sf,nf,newRef,noteField,defaultDate}}=ui;
  const {rows,attrs,locations,chooseItems,matches}=stockControls(ui);
  const templates=()=>rows('entry-type').filter(r=>!r.disabled);
  const title=count=>count?tr('جرد متعدد الأصناف'):tr('قيد متعدد البنود');
  const statuses=()=>({draft:tr('مسودة'),posted:tr('معتمد'),transit:tr('في الطريق'),
    partial:tr('مستلم جزئيًا'),received:tr('تم الاستلام'),cancelled:tr('ملغاة')});
  const find=id=>rows('voucher').find(v=>v.code===id);
  const editable=row=>finance() || !priced(row.purpose) && !conversion(row.purpose);
  const purposeLabel=p=>p==='repack'?tr('إعادة تعبئة'):p==='disassemble'?tr('تفكيك'):
    model.TYPE[p] || (p==='stock_receipt'?tr('استلام مواد'):p==='stock_issue'?tr('صرف مواد'):p);
  const side=output=>output?tr('ناتج'):tr('مُدخل');
  const shareLabel=()=>tr('حصة التكلفة (%)');
  const lineError=p=>conversion(p)?tr('راجع دور كل بند والكمية وحصة الناتج. لا تكرر الصنف في الدور نفسه.'):
    tr('راجع رمز الصنف والكمية ولا تكرر الصنف.');
  const create=count=>btn(title(count),prefix+'edit','','primary','plus');
  const path=v=>[v.location,v.transit,v.to].filter(Boolean).map(locName).join(' ← ');
  function register(count,params) {
    const data=rows('voucher').filter(v=>count===countType(v.purpose) &&
      (v.date.startsWith(model.month) || ['transit','partial','draft'].includes(v.status) ||
        v.lines.some(l=>l.receivedOn?.startsWith(model.month))) &&
      (!params.get('ref') || params.get('ref')===v.code || v.lines.some(l=>[l.ref,l.receipt].includes(params.get('ref')))) &&
      (!params.get('type') || v.purpose===params.get('type')) &&
      (!params.get('location') || [v.location,v.to,v.transit].includes(params.get('location'))) &&
      (!params.get('item') || v.lines.some(l=>l.item===params.get('item'))) &&
      matches(params,v.code,v.note,path(v),...v.lines.flatMap(l=>[l.item,itemName(l.item),l.ref,l.receipt])))
      .sort((a,b)=>b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
    if (!data.length) return '';
    return panel(title(count)+' · '+F(data.length),tr('تظهر المسودات والتحويلات المفتوحة أيضًا من الأشهر السابقة.'),
      table([tr('المرجع'),tr('التاريخ'),tr('نوع الحركة'),tr('المستودعات'),tr('البنود'),tr('الحالة'),tr('الإجراءات')],
        data.map(v=>{
          const button=(action,label,cls='')=>btn(label,prefix+action,v.code,'small '+cls);
          const moving=['transit','partial'].includes(v.status);
          const draft=v.status==='draft' && editable(v);
          return [button('detail',v.code,'ghost'),E(v.date),E(purposeLabel(v.purpose)),E(path(v)),
            moving?`<bdi>${F(v.lines.filter(l=>l.receipt).length)} / ${F(v.lines.length)}</bdi>`:F(v.lines.length),
            pill(statuses()[v.status],['received','posted'].includes(v.status)?'closed':'neutral'),
            (draft?button('edit',tr('تعديل')):'')+(moving?button('receive',tr('استلام النقل'),'primary'):'')+
            (!v.cancelled && (finance() || draft)?button('cancel',tr('إلغاء'),'danger'):'') || '—'];
        }),{mobileLabels:true}));
  }

  function lineData(row) {
    const value=key=>control(row,key)?.value;
    return {item:value('item'),qty:value('qty'),price:value('price'),amount:value('amount'),
      ...(value('revaluationRate') && !control(row,'revaluationRate').disabled && {revaluationRate:value('revaluationRate')}),
      ...(control(row,'output') && !control(row,'output').disabled &&
        {output:outputLine(row),...(outputLine(row) && {share:value('share')})}),
      ...readDimensions(row),tracking:readTracking(row),expected:Number(row.dataset.expected)};
  }
  function editor(saved) {
    const count=ui.stock.active()==='stock-reconciliation';
    const allowed=count?['adjust',...(finance()?['open_stock']:[])]:['transfer','consume','waste',
      ...(finance()?['stock_receipt']:[]),'stock_issue',...(finance()?['repack','disassemble']:[])];
    const purpose=saved?.purpose ?? allowed[0];
    const bills=finance() && !count ? rows('bom').filter(r=>!r.cancelled) : [];
    const kinds=templates().filter(t=>allowed.includes(t.purpose));
    const fields=[{...tf('code',tr('رقم المستند'),saved?.code ?? newRef(count?'SR':'STE')),maxLength:50,readOnly:!!saved},
      df('date',tr('تاريخ الحركة'),saved?.date ?? defaultDate(purpose)),
      sf('purpose',tr('نوع الحركة'),allowed.map(p=>[p,purposeLabel(p)]),purpose),
      ...(kinds.length?[sf('entryType',tr('نوع قيد المخزون'),kinds.map(r=>[r.code,r.name]),'',false)]:[]),
      sf('location',tr('المستودع'),locations(),saved?.location ?? locations()[0]?.[0]),
      sf('to',tr('الوجهة'),locations(),saved?.to),
      sf('transit',tr('مستودع العبور'),locations(),saved?.transit,false,tr('اتركه فارغًا للنقل المباشر.')),
      sf('flock',tr('القطيع'),model.state.flocks.map(f=>[f.code,f.code]),saved?.flock)];
    const extra=`${bills.length?`<div class="stock-voucher-actions" data-bill-rows hidden>
      ${field(sf('sourceBill',tr('قائمة مواد'),bills.map(b=>[b.code,b.code+' · '+b.item]),'',false))}
      ${field({...nf('copies',tr('عدد مرات الإنتاج'),'1','1'),required:false,min:1,max:100000})}
      <button type="button" class="btn small" data-add-bill>${E(tr('جلب بنود القائمة'))}</button>
    </div>`:''}<div class="stock-voucher-actions">
      <label>${E(tr('مسح الباركود'))}<input data-voucher-scan type="text" autocomplete="off" maxlength="80"
        placeholder="${E(tr('رمز الصنف أو الباركود ثم Enter'))}"></label>
      <button type="button" class="btn small" data-voucher-add>${E(tr('إضافة بند'))}</button>
      <button type="button" class="btn small" data-voucher-output hidden>${E(tr('إضافة ناتج'))}</button>
      <button type="button" class="btn small" data-voucher-fetch>${E(tr('جلب أصناف المستودع'))}</button>
    </div>
    <details class="stock-import"><summary>${E(tr('استيراد الكميات'))}</summary>
      <p class="caption" data-import-help></p>
      <textarea data-voucher-paste dir="ltr" maxlength="12000" rows="3" placeholder="F01&#9;12"></textarea>
      <button type="button" class="btn small" data-voucher-import>${E(tr('إضافة البنود'))}</button>
      <button type="button" class="btn small" data-voucher-template>${E(tr('تنزيل نموذج الجرد'))}</button>
    </details>
    <p class="caption" data-count-help>${E(tr('أدخل العد الفعلي بوحدة المخزون. التتبع مطلوب لفرق الجرد فقط.'))}</p>
    <p class="caption" data-convert-help hidden>${E(tr('تُصرف المدخلات من المستودع وتُستلم النواتج في الوجهة. وزّع كامل تكلفة المدخلات على النواتج بنسبة إجمالية 100%.'))}</p>
    <div data-voucher-alert role="alert"></div>
    <div data-voucher-rows></div><p class="stock-voucher-summary" aria-live="polite"></p>
    ${field({...noteField(),value:saved?.note ?? ''})}`;
    open(title(count),model.state.name,formHTML(prefix+'edit',fields,extra,attrs(saved)));
    const form=document.getElementById(prefix+'edit'),f=form.elements;
    const draft=document.createElement('button');
    draft.type='submit'; draft.className='btn'; draft.dataset.draft='yes'; draft.textContent=tr('حفظ مسودة');
    form.querySelector('button[type=submit]').after(draft);
    const area=form.querySelector('[data-voucher-rows]'),alert=form.querySelector('[data-voucher-alert]');
    const items=new Map(model.state.items.map(i=>[i.code,i]));
    const stock=chooseItems().filter(([id])=>!items.get(id)?.disabled);
    const choices=new Set(stock.map(([id])=>id));
    const codes=new Map();
    for (const [id] of stock) {
      for (const key of [id,items.get(id)?.barcode].filter(Boolean))
        codes.set(key,codes.has(key) && codes.get(key)!==id?null:id);
    }
    let next=0,balances;
    const valueFor=item=>balances(item,f.location.value);
    const summary=()=>{
      const all=dataRows(form),changed=all.filter(r=>control(r,'qty').value!=='' &&
        Number(r.dataset.expected)!==Math.round(control(r,'qty').valueAsNumber*1000));
      const conversionMode=conversion(f.purpose.value);
      const outputs=conversionMode?all.filter(outputLine):[];
      const total=outputs.reduce((sum,r)=>sum+shareUnits(control(r,'share').value),0);
      const status=form.querySelector('.stock-voucher-summary');
      status.classList.toggle('stock-voucher-incomplete',conversionMode && total!==100000);
      status.textContent=tr('البنود')+' · '+F(all.length)+' / 100'+
        (f.purpose.value==='adjust'?' · '+tr('فروق الجرد')+' · '+F(changed.length):'')+
        (conversionMode?' · '+tr('النواتج')+' · '+F(outputs.length)+' · '+tr('إجمالي الحصص')+
          ' '+F(total/1000,total%1000?3:0)+'%':'');
    };
    function update(row) {
      const id=control(row,'item').value,product=items.get(id),p=f.purpose.value;
      const isOutput=conversion(p) && outputLine(row);
      row.dataset.output=String(isOutput);
      row.dataset.trackType=conversion(p)?(isOutput?'stock_receipt':'stock_issue'):p;
      row.dataset.trackSource=isOutput?f.to.value:f.location.value;
      const before=balances(id,row.dataset.trackSource);
      const previous=row.dataset.expected;
      row.dataset.expected=String(before);
      const warning=row.querySelector('[data-count-changed]');
      const ack=warning.querySelector('input');
      if (p!=='adjust' || !id || row.dataset.previousItem!==id) {
        warning.hidden=true;
      } else if (previous!==undefined && Number(previous)!==before) {
        warning.hidden=false;
        ack.checked=false;
      }
      row.dataset.previousItem=id;
      ack.required=!warning.hidden;
      ack.disabled=warning.hidden;
      const qty=control(row,'qty');
      qty.min=p==='adjust'?'0':product?.wholeUnit?'1':'0.001';
      qty.step=product?.wholeUnit?'1':'0.001';
      const delta=qty.value===''?null:Math.round(qty.valueAsNumber*1000)-before;
      showDimensionFields(row,p==='transfer',p==='adjust' && delta===0);
      const info=row.querySelector('[data-balance]');
      const countText=n=>F(n/1000,n%1000?3:0);
      info.textContent=id?[product.unit,tr('الرصيد الدفتري')+' '+countText(before),
        ...(p==='adjust' && delta!==null?[tr('الفرق')+' '+(delta>0?'+':'')+countText(delta)]:[])].join(' · '):'';
      for (const name of ['price','amount','output','share','revaluationRate']) {
        const input=control(row,name);
        if (!input) continue;
        const show=name==='amount'?priced(p):name==='output'?conversion(p):name==='share'?isOutput:
          name==='revaluationRate'?p==='adjust' && delta===0 && before>0:
          p==='adjust' && delta>0 && before===0 && model.state.valuationMethod!=='Standard Cost';
        input.disabled=input.closest('.field').hidden=!show;
        input.required=show && !['price','revaluationRate'].includes(name);
        if (name==='amount') input.min=p==='stock_receipt'?input.step:'0';
      }
    }
    function add(data={}) {
      if (area.childElementCount>=100) { alert.textContent=tr('الحد الأقصى 100 بند.'); return; }
      const i=next++,row=document.createElement('section');
      row.dataset.voucherLine=i;
      row.dataset.previousItem=data.item ?? '';
      if (Number.isSafeInteger(data.expected)) row.dataset.expected=String(data.expected);
      const convertible=!count && finance();
      const firstOutput=convertible && data.output && !dataRows(form).some(outputLine);
      const inputs=[sf('item_'+i,tr('الصنف'),stock,data.item),
        ...(convertible?[sf('output_'+i,tr('دور البند'),[['input',side(false)],['output',side(true)]],data.output?'output':'input')]:[]),
        nf('qty_'+i,tr('الكمية'),data.qty ?? '','0.001'),
        ...(convertible?[{...nf('share_'+i,shareLabel(),data.share ?? (firstOutput?'100':''),'0.001','0.001'),max:100}]:[]),
        ...(count && finance()?[{...nf('price_'+i,tr('تكلفة الوحدة عند عدم وجود رصيد'),data.price ?? '','0.0001'),required:false}]:[]),
        ...(count && finance() && model.state.valuationMethod!=='Standard Cost'?
          [{...nf('revaluationRate_'+i,tr('سعر إعادة التقييم'),data.revaluationRate ?? '','0.0001','0.0001',
            model.state.valuationMethod==='Moving Average'?tr('اختياري. يغيّر متوسط الصنف في جميع المستودعات.'):
              tr('اختياري. يغيّر تكلفة الوحدات المتبقية في هذا المستودع.')),required:false}]:[]),
        ...(finance()?[nf('amount_'+i,tr('القيمة الإجمالية'),data.amount ?? '')]:[])];
      row.innerHTML=`${inputs.map(field).join('')}<button type="button" data-remove-line class="btn small ghost danger">${E(tr('حذف'))}</button>
        ${dimensionFields(ui,data,i,true)}
        <small data-balance></small>
        <label data-count-changed hidden><input type="checkbox"> ${E(tr('تغيّر الرصيد منذ العد. راجعت الكمية والفرق الجديد.'))}</label>`;
      area.append(row);
      row.querySelector('[data-remove-line]').onclick=()=>{ row.remove(); summary(); };
      const change=()=>{update(row);summary();};
      control(row,'item').onchange=change;
      control(row,'qty').oninput=change;
      if (convertible) {
        const share=control(row,'share');
        control(row,'output').onchange=()=>{
          if (!outputLine(row)) share.value='';
          else if (!dataRows(form).some(other=>other!==row && outputLine(other))) share.value='100';
          change();
          row.trackingEditor?.();
        };
        share.oninput=summary;
      }
      update(row);
      mountTracking(row,{state:model.state,tr,E},()=>control(row,'item').value,data.tracking);
      return row;
    }
    function refresh() {
      const p=f.purpose.value;
      form.dataset.type=p;
      for (const key of ['to','transit','flock']) {
        const hide=key==='flock'?p!=='consume':p!=='transfer' && !(key==='to' && conversion(p));
        f[key].disabled=f[key].closest('.field').hidden=hide;
      }
      f.note.required=p==='waste' || p==='adjust';
      form.querySelector('[data-voucher-fetch]').hidden=p!=='adjust';
      form.querySelector('[data-count-help]').hidden=p!=='adjust';
      form.querySelector('[data-voucher-output]').hidden=!conversion(p);
      form.querySelector('[data-convert-help]').hidden=!conversion(p);
      if (bills.length) {
        form.querySelector('[data-bill-rows]').hidden=!conversion(p);
        f.sourceBill.disabled=f.copies.disabled=!conversion(p);
      }
      form.querySelector('[data-voucher-template]').textContent=count?tr('تنزيل نموذج الجرد'):tr('تنزيل نموذج البنود');
      alert.textContent='';
      form.querySelector('[data-import-help]').textContent=conversion(p)?
        tr('الصق رمز الصنف والكمية ثم دور البند input أو output وحصة التكلفة للناتج فقط.'):
        priced(p)?tr('الصق رمز الصنف والكمية والقيمة الإجمالية لكل بند.'):
        tr('الصق عمودين من جدول البيانات، رمز الصنف ثم الكمية. تُضاف البنود الجديدة فقط.');
      balances=voucherBalances(model.state.materialMoves,f.date.value,p);
      for (const row of dataRows(form)) {update(row);row.trackingEditor?.();}
      summary();
    }
    f.purpose.onchange=()=>{
      if (f.purpose.value==='open_stock' || f.date.value===model.state.start) f.date.value=defaultDate(f.purpose.value);
      if (f.entryType) f.entryType.value='';
      refresh();
    };
    if (f.entryType) f.entryType.onchange=()=>{
      const preset=kinds.find(t=>t.code===f.entryType.value);
      if (!preset) return;
      f.purpose.value=preset.purpose;
      if (preset.location) f.location.value=preset.location;
      if (preset.to) f.to.value=preset.to;
      f.date.value=defaultDate(preset.purpose);
      refresh();
    };
    f.location.onchange=f.to.onchange=f.date.onchange=refresh;
    form.addEventListener('draft-restored',refresh);
    refresh();
    const fill=lines=>{
      area.replaceChildren();
      next=0;
      for (const line of lines) add(line);
      summary();
    };
    form.restoreLines=previous=>fill(dataRows(previous).map(lineData));
    const filled=()=>dataRows(form).filter(r=>control(r,'item').value);
    function append(lines) {
      const existing=dataRows(form).filter(r=>control(r,'item').value || control(r,'qty').value);
      if (existing.length+lines.length>100) {alert.textContent=tr('الحد الأقصى 100 بند.');return false;}
      for (const r of dataRows(form)) if (!control(r,'item').value && !control(r,'qty').value) r.remove();
      for (const line of lines) add(line);
      summary();
      return true;
    }
    form.querySelector('[data-voucher-add]').onclick=()=>{ add();summary(); };
    if (bills.length) form.querySelector('[data-add-bill]').onclick=()=>{
      const bill=bills.find(b=>b.code===f.sourceBill.value && b.date<=f.date.value);
      const lines=bill && billLines(bill,f.purpose.value,f.copies.valueAsNumber);
      const used=new Set(filled().map(r=>lineKey(control(r,'item').value,outputLine(r))));
      if (!lines?.length || lines.some(l=>!choices.has(l.item) || used.has(lineKey(l.item,l.output)))) {
        alert.textContent=tr('راجع القائمة وتاريخ السريان وعدد المرات وتكرار الأصناف.');
        return;
      }
      alert.textContent='';
      append(lines);
    };
    form.querySelector('[data-voucher-output]').onclick=()=>{ add({output:true});summary(); };
    form.querySelector('[data-voucher-fetch]').onclick=()=>{
      const selected=new Set(filled().map(row=>control(row,'item').value));
      const list=stock.filter(([id])=>valueFor(id)>0 && !selected.has(id));
      alert.textContent=list.length?'':tr('لا توجد أرصدة إضافية في هذا المستودع.');
      append(list.map(([item])=>({item,qty:valueFor(item)/1000})));
    };
    const scan=form.querySelector('[data-voucher-scan]');
    scan.addEventListener('keydown',e=>{
      if (e.key!=='Enter') return;
      e.preventDefault();
      const item=codes.get(scan.value.trim());
      if (!item) {alert.textContent=tr('رمز صنف غير معروف أو مكرر.');scan.select();return;}
      alert.textContent='';
      const row=filled().find(r=>control(r,'item').value===item && (!conversion(f.purpose.value) || !outputLine(r)));
      if (row) {
        const q=control(row,'qty');
        q.value=String((Math.round(Number(q.value)*1000)+1000)/1000);
        q.dispatchEvent(new Event('input',{bubbles:true}));
      } else if (!append([{item,qty:1}])) return;
      scan.value='';
    });
    form.querySelector('[data-voucher-import]').onclick=()=>{
      const text=form.querySelector('[data-voucher-paste]'),lines=[],p=f.purpose.value;
      const seen=new Set(filled().map(r=>lineKey(control(r,'item').value,conversion(p) && outputLine(r))));
      for (const raw of text.value.trim().split(/\r?\n/)) {
        const [key,qty,third,fourth,...extra]=raw.split(/[\t,;]/).map(s=>s.trim().replace(/^"(.*)"$/,'$1'));
        if (!lines.length && key===tr('رمز الصنف') && qty===tr('الكمية')) continue;
        const item=codes.get(key),output=conversion(p) && (third==='output' || third===side(true));
        const id=lineKey(item,output);
        const invalid=conversion(p)?(output?fourth && (!shareUnits(fourth) || Number(fourth)>100):
          !!fourth || third!=='input' && third!==side(false)):
          fourth!==undefined || (priced(p)?third && !/^\d+(?:\.\d+)?$/.test(third):third!==undefined);
        if (!item || extra.length || seen.has(id) || !/^\d+(?:\.\d{1,3})?$/.test(qty) || invalid) {
          alert.textContent=lineError(p);return;
        }
        seen.add(id);
        lines.push({item,qty,...(output && {output,share:fourth || undefined}),...(priced(p) && {amount:third})});
      }
      alert.textContent='';
      if (lines.length && append(lines)) text.value='';
    };
    form.querySelector('[data-voucher-template]').onclick=()=>{
      const p=f.purpose.value;
      const extra=conversion(p)?[tr('دور البند'),shareLabel()]:priced(p)?[tr('القيمة الإجمالية')]:[];
      csv(count?'stock-count':'stock-entry',[tr('رمز الصنف'),tr('الكمية'),...extra],
        stock.filter(([id])=>priced(p) || valueFor(id)>0).map(([id])=>[id,priced(p)?'':valueFor(id)/1000,
          ...(conversion(p)?['input','']:priced(p)?['']:[])]));
    };
    fill(saved?.lines ?? [{}]);
  }

  function dialog(name,id) {
    const row=find(id);
    if (name===prefix+'edit') {
      if (!id || row?.status==='draft' && editable(row)) return editor(row);
      return;
    }
    if (!row) return;
    const heading=[purposeLabel(row.purpose),path(row),row.date].join(' · ');
    if (name===prefix+'cancel') {
      return open(tr('إلغاء')+' · '+row.code,heading,formHTML(name,[tf('reason',tr('سبب الإلغاء'))],
        `<p class="caption">${E(tr('يشمل الإلغاء جميع البنود وحركات الاستلام المرتبطة بالقيد.'))}</p>`,attrs(row)));
    }
    if (name===prefix+'receive') {
      const choices=row.lines.filter(l=>!l.receipt).map(l=>`<label class="stock-voucher-pick">
        <input type="checkbox" value="${E(l.ref)}" data-receive>
        <b>${E(itemName(l.item))}${dimensionText(ui,l)?`<small>${E(dimensionText(ui,l))}</small>`:''}</b>
        <span>${E(l.qty)} · ${E(l.ref)}</span></label>`).join('');
      const day=defaultDate('transfer');
      return open(tr('استلام النقل')+' · '+row.code,heading,formHTML(name,
        [{...df('date',tr('تاريخ الاستلام'),day<row.date?row.date:day),min:row.date}],choices,attrs(row)));
    }
    if (name!==prefix+'detail' && name!==prefix+'export') return;
    const ledger=(ref,day)=>ref?ui.stock.link('stock-ledger',ref,{ref,from:day,to:day},'stock-text'):'—';
    const count=row.purpose==='adjust',multi=conversion(row.purpose);
    const valued=count && finance() && row.lines.some(l=>l.revaluationRate);
    const extra=multi?[tr('دور البند'),...(finance()?[shareLabel()]:[])]:finance() && priced(row.purpose)?
      [tr('القيمة الإجمالية')]:valued?[tr('سعر إعادة التقييم')]:[];
    const cells=l=>multi?[side(l.output),...(finance()?[l.output?l.share+'%':'—']:[])]:
      finance() && priced(row.purpose)?[l.amount]:valued?[l.revaluationRate || '—']:[];
    const unit=l=>model.state.items.find(i=>i.code===l.item)?.unit;
    const tracking=l=>(l.tracking ?? []).map(a=>[a.batch,a.serials,a.qty].filter(Boolean).join(' · ')).join(' / ');
    const tagged=row.lines.some(l=>l.inventoryDimensions || l.toInventoryDimensions);
    const heads=[tr('الصنف'),tr('وحدة المخزون'),...(count?[tr('الرصيد الدفتري')]:[]),
      tr('الكمية'),...extra,...(count?[tr('الفرق')]:[]),tr('المرجع'),...(row.transit?[tr('استلام النقل')]:[])];
    if (name===prefix+'export') return csv('stock-voucher-'+row.code,
      [tr('رقم المستند'),tr('نوع الحركة'),tr('التاريخ'),tr('المستودع'),tr('الوجهة'),tr('رمز الصنف'),...heads,tr('التتبع'),
        ...(tagged?[tr('أبعاد المخزون')]:[])],
      row.lines.map(l=>[row.code,purposeLabel(row.purpose),row.date,row.location,row.to,l.item,itemName(l.item),unit(l),
        ...(count?[l.expected/1000]:[]),l.qty,...cells(l),...(count?[(Math.round(Number(l.qty)*1000)-l.expected)/1000]:[]),
        l.ref,...(row.transit?[l.receipt]:[]),tracking(l),...(tagged?[dimensionText(ui,l)]:[])]));
    const items=table(heads,
      row.lines.map(l=>[E(itemName(l.item))+`<small>${E(tracking(l))}</small>`+
        (tagged?`<small>${E(dimensionText(ui,l))}</small>`:''),
        E(unit(l)),...(count?[Q(l.expected)]:[]),E(l.qty),...cells(l).map(c=>E(c)),
        ...(count?[Q(Math.round(Number(l.qty)*1000)-l.expected)]:[]),
        row.cancelled || count && !l.revaluationRate && Math.round(Number(l.qty)*1000)===l.expected?E(l.ref || '—'):ledger(l.ref,row.date),
        ...(row.transit?[l.receipt?(row.cancelled?E(l.receipt):ledger(l.receipt,l.receivedOn))+'<small>'+E(l.receivedOn)+'</small>':'—']:[])]),
      {mobileLabels:true});
    open(row.code,heading,`<article class="stock-paper"><h2>${E(model.state.name)} · ${E(row.code)}</h2>
      <p>${E(heading)} · ${E(statuses()[row.status])}</p>${items}
      <p>${E(row.note)}</p>${row.reason?`<p>${E(row.reason)}</p>`:''}
      ${btn(tr('طباعة'),'stock-print','','','audit')} ${btn(tr('تصدير CSV'),prefix+'export',row.code)}</article>`);
  }

  async function submit(form,raw,submitter) {
    const {original,version}=form.dataset;
    const save=values=>ui.stock.save({kind:'stock-voucher',code:original || raw.code,version:Number(version),values});
    if (form.id===prefix+'cancel') return save({action:'cancel',reason:raw.reason});
    if (form.id===prefix+'receive') {
      const refs=[...form.querySelectorAll('[data-receive]:checked')].map(c=>c.value);
      if (!refs.length) throw Error(tr('اختر البنود المستلمة.'));
      return save({action:'receive',refs,date:raw.date});
    }
    const {date,purpose,location,note,to,transit,flock}=raw;
    if (form.querySelector('[data-count-changed] input:enabled:not(:checked)'))
      throw Error(tr('راجع الأرصدة التي تغيّرت قبل اعتماد الجرد.'));
    const lines=dataRows(form).map(row=>{
      const line=lineData(row);
      if (!line.price || control(row,'price')?.disabled) delete line.price;
      if (!priced(purpose)) delete line.amount;
      if (purpose!=='adjust') delete line.expected;
      return line;
    });
    const key=l=>purpose==='adjust'?lineKey(l.item,l.output):
      JSON.stringify([l.item,!!l.output,l.inventoryDimensions,{...l.inventoryDimensions,...l.toInventoryDimensions}]);
    if (!lines.length || new Set(lines.map(key)).size!==lines.length)
      throw Error(lineError(purpose));
    if (conversion(purpose)) {
      const outputs=lines.filter(l=>l.output);
      if (!outputs.length || outputs.length===lines.length || outputs.some(l=>!shareUnits(l.share)) ||
          outputs.reduce((sum,l)=>sum+shareUnits(l.share),0)!==100000)
        throw Error(tr('أضف مدخلًا وناتجًا على الأقل ووزّع 100% من التكلفة على النواتج.'));
    }
    return save({action:submitter?.dataset.draft?'draft':'submit',date,purpose,location,note,lines,
      ...(purpose==='transfer'?{to,transit}:conversion(purpose)?{to}:purpose==='consume'?{flock}:{})});
  }
  return {create,register,dialog,submit,action:(name,value)=>
    name===prefix+'export'?dialog(name,value):ui.dialogs.openDialog(name,value)};
}
