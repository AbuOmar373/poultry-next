import { stockControls } from './shared.js';
import { outputFields,outputLabels } from './outputs.js';
import { searchMaterials, unquotedLines } from '../../../public/stock-supply.js';

const prefix='stock-supply-';
export function createSupplyReports(ui) {
  const {model,format:{E,F},i18n:{tr},permissions:{finance},fields:{df,tf,nf,sf,field,dialog:open,defaultDate,newRef,formHTML,flag},
    widgets:{itemName,locName,header,panel,table,btn,pill,csv}}=ui;
  const {chooseItems,rows,filters,matches,attrs}=stockControls(ui);
  const outputs=outputFields(ui,chooseItems);
  const bills=()=>rows('bom');
  const choices=()=>rows('request').filter(r=>r.purpose==='purchase' && ['submitted','partial','completed'].includes(r.status));
  const quotes=()=>rows('supplier-quote');
  const actionBtn=(label,name,id='',style='small')=>btn(label,prefix+name,id,style);
  const cancel=row=>finance() && !row.cancelled?actionBtn(tr('إلغاء'),'cancel',JSON.stringify([row.kind,row.code]),'small danger'):'';
  const partSummary=row=>row.lines.map(l=>E(itemName(l.item))+' × '+E(l.qty)+(l.child?' · '+E(l.child):'')).join('<br>');
  function materials(params,download) {
    const components=['item','component2','component3'];
    const fields=components.map((key,i)=>sf(key,tr('المكوّن')+' '+F(i+1),chooseItems(),params.get(key),false));
    fields.push(flag('nested',tr('البحث داخل التجميعات الفرعية'),params.get('nested') || 'no'));
    const all=searchMaterials(model.state.stockRecords,components.map(k=>params.get(k)),params.get('nested')==='yes')
      .filter(r=>matches(params,r.code,r.name,r.item && itemName(r.item),...r.lines.map(l=>itemName(l.item))));
    const type=row=>row.kind==='stock-bom'?tr('قائمة مواد'):tr('حزمة منتجات');
    const name=row=>[row.item?itemName(row.item):row.name,...(row.lossPercent?[tr('فاقد التصنيع')+' '+row.lossPercent+'%']:[]),
      ...(row.routing?[tr('مسار التشغيل')+' '+row.routing]:[]),
      ...(row.secondary ?? []).map(l=>outputLabels(tr)[l.type]+' · '+itemName(l.item)+' × '+l.qty)].join(' · ');
    const heads=[tr('المرجع'),tr('النوع'),tr('الصنف'),tr('الكمية'),tr('المكوّنات')];
    if (download) return csv('bom-search',heads,all.map(r=>[r.code,type(r),name(r),r.qty ?? 1,r.lines.map(l=>l.item+' × '+l.qty).join(' · ')]));
    const list=table([...heads,tr('الإجراءات')],all.map(r=>[E(r.code),E(type(r)),E(name(r)),E(r.qty ?? 1),
      partSummary(r),r.kind==='stock-bom'?cancel(r):ui.stock.link('product-bundle',tr('حزم المنتجات'),{term:r.code})]),{mobileLabels:true});
    return header(tr('البحث في قوائم المواد'),model.state.name,
      (finance()?actionBtn(tr('قائمة مواد جديدة'),'bom','','primary'):'')+btn(tr('تصدير CSV'),prefix+'csv','','','download'))+
      filters(params,null,fields)+panel(tr('قوائم المواد وحزم المنتجات')+' · '+F(all.length),
        tr('تظهر القوائم التي تضم جميع المكوّنات المختارة. لا يرحّل تعريف القائمة أي حركة.'),list);
  }
  function requests(params,download) {
    if (!finance()) return '';
    const all=unquotedLines(model.state.stockRecords).filter(l=>
      (!params.get('item') || params.get('item')===l.item) &&
      matches(params,l.request.code,l.item,itemName(l.item),locName(l.location)));
    const heads=[tr('طلب مواد'),tr('التاريخ'),tr('تاريخ الحاجة'),tr('الصنف'),tr('المستودع'),tr('الكمية')];
    const values=l=>[l.request.code,l.request.date,l.request.requiredBy,itemName(l.item),locName(l.location),l.qty];
    if (download) return csv('unquoted',heads,all.map(values));
    const body=table([...heads,tr('الإجراءات')],all.map(l=>[...values(l).map(E),
      actionBtn(tr('تسجيل عرض'),'quote',l.request.code)]),{mobileLabels:true});
    const history=quotes().filter(q=>matches(params,q.code,q.supplier,q.request,...q.lines.map(l=>itemName(l.item))) &&
      (!params.get('item') || q.lines.some(l=>l.item===params.get('item'))))
      .sort((a,b)=>b.date.localeCompare(a.date));
    return header(tr('طلبات بلا عروض مورّدين'),model.state.name,
      (choices().length?actionBtn(tr('تسجيل عرض'),'quote','','primary'):'')+
      ui.stock.link('material-request',tr('طلب مواد'))+btn(tr('تصدير CSV'),prefix+'csv','','','download'))+
      filters(params,null,[sf('item',tr('الصنف'),chooseItems(),params.get('item'),false)])+
      panel(tr('البنود بلا عرض')+' · '+F(all.length),tr('يُستبعد البند عند اعتماد عرض مرتبط به ويعود عند إلغاء آخر عرض.'),body)+
      panel(tr('عروض الموردين')+' · '+F(history.length),model.state.baseCurrency,
        table([tr('المرجع'),tr('التاريخ'),tr('المورد'),tr('طلب مواد'),tr('البنود'),tr('صالح حتى'),tr('الحالة'),tr('الإجراءات')],
          history.map(q=>[E(q.code),E(q.date),E(q.supplier),E(q.request),
            q.lines.map(l=>E(itemName(l.item))+' · '+E(l.qty)+' × '+E(l.rate)+' '+E(q.currency)).join('<br>'),E(q.validUntil || '—'),
            pill(q.cancelled?tr('ملغاة'):tr('معتمد'),q.cancelled?'neutral':'closed'),cancel(q)]),{mobileLabels:true}));
  }
  function render(view,params=new URLSearchParams(),download=false) {
    return view==='bom-search'?materials(params,download):requests(params,download);
  }
  function editor(bom,id) {
    const name=prefix+(bom?'bom':'quote');
    const request=choices().find(r=>r.code===id) ?? choices()[0];
    const routes=rows('routing').filter(r=>!r.disabled);
    const fields=[{...tf('code',tr('المرجع'),newRef(bom?'BOM':'SQ')),maxLength:50},df('date',tr('التاريخ'),defaultDate('purchase')),
      ...(bom?[sf('output',tr('الصنف الناتج'),chooseItems()),nf('yieldQty',tr('الكمية الناتجة'),1,'0.001',0.001),
        ...(routes.length?[sf('routing',tr('مسار التشغيل'),routes.map(r=>[r.code,r.code+' · '+r.name]),'',false)]:[])]:
        [sf('request',tr('طلب مواد'),choices().map(r=>[r.code,r.code+' · '+r.date]),request?.code),
          tf('supplier',tr('المورد')),df('validUntil',tr('صالح حتى'),'',false)])];
    open(bom?tr('قائمة مواد جديدة'):tr('عرض سعر مورّد'),model.state.name+' · '+model.state.baseCurrency,
      formHTML(name,fields,`<p class="caption">${E(bom?tr('اختر قائمة فرعية عند استخدام مكوّن مجمّع.'):
        tr('أدخل السعر للبنود المعروضة فقط. تسجيل العرض لا ينشئ فاتورة.'))}</p>
        <div data-supply-lines></div>${bom?`<button type="button" class="btn small" data-part-add>${E(tr('إضافة مكوّن'))}</button>${outputs.html()}`:''}`,
      attrs(undefined)));
    const form=document.getElementById(name),area=form.querySelector('[data-supply-lines]');
    let serial=0;
    function add(part,index) {
      if (area.childElementCount>=100) return;
      const i=serial++;
      const row=document.createElement('fieldset');
      row.className='form-grid stock-supply-line';row.dataset.index=index ?? i;
      if (bom) {
        row.innerHTML=field(sf('part_'+i,tr('المكوّن'),chooseItems(),part?.item))+
          field(nf('qty_'+i,tr('الكمية'),part?.qty ?? 1,'0.001',0.001))+
          field(sf('child_'+i,tr('قائمة فرعية'),[],undefined,false))+
          `<button type="button" class="btn small ghost danger">${E(tr('حذف'))}</button>`;
        const [product,child]=row.querySelectorAll('select');
        const update=()=>{
          const selected=child.value;
          const available=bills().filter(b=>!b.cancelled && b.item===product.value);
          child.replaceChildren(new Option(tr('— اختر —'),''),...available.map(b=>new Option(b.code,b.code)));
          child.closest('.field').hidden=available.length===0;
          child.value=available.some(b=>b.code===selected)?selected:'';
        };
        product.onchange=update;update();
        if (part?.child) child.value=part.child;
        row.querySelector('button').onclick=()=>row.remove();
      } else {
        row.innerHTML=`<legend>${E(itemName(part.item))} · ${E(locName(part.location))}</legend>`+
          field({...nf('qty_'+index,tr('الكمية'),part.qty,'0.001',0.001),max:part.qty,required:false})+
          field({...nf('rate_'+index,tr('سعر الوحدة'),'','0.0001',0.0001),required:false});
      }
      area.append(row);
    }
    if (bom) {
      const restoreOutputs=outputs.mount(form);
      add();
      form.querySelector('[data-part-add]').onclick=()=>add();
      form.restoreLines=previous=>{
        area.replaceChildren(); serial=0;
        for (const part of readList(previous)) add(part);
        restoreOutputs(previous);
      };
    } else {
      const fill=()=>{
        const r=choices().find(r=>r.code===form.elements.request.value);
        area.replaceChildren();
        form.dataset.version=r?.version ?? 0;
        form.dataset.original=r?.code ?? '';
        r?.lines.forEach(add);
      };
      form.elements.request.onchange=fill;
      fill();
    }
  }
  function readList(form) {
    return [...form.querySelectorAll('[data-supply-lines] fieldset')].map(row=>{
      const val=key=>row.querySelector('[name^="'+key+'_"]')?.value;
      return form.id===prefix+'bom'?{item:val('part'),qty:val('qty'),child:val('child')}:
        {index:Number(row.dataset.index),qty:val('qty'),rate:val('rate')};
    });
  }
  function dialog(name,id) {
    if (!finance()) return;
    if (name===prefix+'cancel') {
      const [kind,code]=JSON.parse(id);
      const row=model.state.stockRecords.find(r=>r.kind===kind && r.code===code);
      if (row && !row.cancelled) open(tr('إلغاء'),code,formHTML(name,[tf('reason',tr('سبب الإلغاء'))],'',attrs(row)+' data-kind="'+E(kind)+'"'));
    } else editor(name===prefix+'bom',id);
  }
  function submit(form,raw) {
    if (form.id===prefix+'cancel') return ui.stock.save({kind:form.dataset.kind,code:form.dataset.original,
      version:Number(form.dataset.version),values:{action:'cancel',reason:raw.reason}});
    const bom=form.id===prefix+'bom',lines=readList(form).filter(l=>bom || l.rate);
    if (!lines.length) throw Error(tr('أضف بندًا واحدًا على الأقل.'));
    return ui.stock.save({kind:bom?'stock-bom':'stock-supplier-quote',code:raw.code,version:0,
      values:{action:'submit',date:raw.date,lines,...(bom?{item:raw.output,qty:raw.yieldQty,routing:raw.routing,
        lossPercent:raw.lossPercent,secondary:outputs.read(form)}:
        {request:raw.request,requestVersion:Number(form.dataset.version),validUntil:raw.validUntil,supplier:raw.supplier})}});
  }
  function action(name,value) {
    if (name===prefix+'csv') return render(ui.stock.active(),new URLSearchParams(model.stockPath.split('?')[1]),true);
    return ui.dialogs.openDialog(name,value);
  }
  return {render,dialog,submit,action};
}
