import { currencyStep, moneyScale } from '../../../public/base-currency.js';
import { countryOptions } from '../../../public/shipping-countries.js';
import { stockControls } from './shared.js';
import { createCarrierSettings } from './carrier-settings.js';
import { createNotificationDesk } from './notifications.js';
import { inspectionFormula } from '../../../public/stock-quality.js';

const setupKind = view => view === 'stock-entry-type' ? view : 'stock-' + view;
const singleton = view => ['delivery-settings','item-variant-settings'].includes(view);
const prefix = 'stock-setup-';
const voucherTypes = ['stock_issue','stock_receipt','repack','disassemble'];
const converts = type => type==='repack' || type==='disassemble';

export function createStockSetup(ui) {
  const { model, format:{ E,F,M,Q }, i18n:{ tr }, permissions:{ finance },
    fields:{ sf,tf,nf,flag,newRef,field,formHTML }, widgets:{ btn,table,panel,header,refText,list,pill,itemName,locName } } = ui;
  const { rows,chooseItems,locations,filters,attrs,matches } = stockControls(ui);
  const entryName = type => type==='repack'?tr('إعادة تعبئة'):type==='disassemble'?tr('تفكيك'):model.TYPE[type];
  const canStart = type => type==='stock_issue' ? ui.permissions.wh() :
    voucherTypes.includes(type) ? finance() : ui.permissions.eventTypes().includes(type);
  const records = view => rows(setupKind(view).slice(6));
  const find = (view,key) => records(view).find(row => row.code === key);
  const options = view => records(view).filter(row => !row.disabled).map(row => [row.code, row.name + ' · ' + row.code]);
  const title = view => ({
    manufacturer:tr('الشركات المصنّعة'), 'item-manufacturer':tr('مصنّعو الأصناف'),
    'customs-tariff-number':tr('أرقام التعرفة الجمركية'), 'stock-entry-type':tr('أنواع قيود المخزون'),
    'quality-inspection-parameter':tr('معايير فحص الجودة'), 'quality-inspection-template':tr('قوالب فحص الجودة'),
    'shipment-parcel-template':tr('قوالب طرود الشحن'), 'shipping-rule':tr('قواعد الشحن'),
    'item-variant-settings':tr('إعدادات متغيرات الأصناف'), 'delivery-settings':tr('إعدادات التسليم'),
  })[view];
  const label = (view, key) => find(view,key)?.name || key || '—';
  const bases = () => ({ fixed:tr('مبلغ ثابت'), weight:tr('وزن الشحنة'), net:tr('صافي المبيعات') });
  const yes = value => E(value ? tr('نعم') : tr('لا'));
  const guidance = view => ({
    'quality-inspection-template':tr('حدّد نطاقًا رقميًا أو قيمة نصية لكل معيار. ربط القالب بصنف يجعله إلزاميًا عند فحصه.'),
    'shipping-rule':tr('تقدير للشحنة بعملة المزرعة دون قيد محاسبي. يبدأ النطاق من الحد الأدنى ويستثني الحد الأعلى.'),
    'item-variant-settings':tr('تنطبق السمات المحددة عند تصنيف متغيرات الأصناف.'),
    'delivery-settings':tr('تسري الإعدادات على الشحنات والرحلات الجديدة.'),
    'stock-entry-type':tr('اختر نوع الحركة والمستودعات الافتراضية لفتح قيد جديد.'),
  })[view] || model.state.name;
  function shortcuts(view) {
    const next = ({
      manufacturer:['item-manufacturer'], 'item-manufacturer':['manufacturer','item'],
      'customs-tariff-number':['item'], 'stock-entry-type':['stock-entry'],
      'quality-inspection-parameter':['quality-inspection-template'],
      'quality-inspection-template':['quality-inspection-parameter','quality-inspection'],
      'shipment-parcel-template':['delivery-settings','shipment'], 'shipping-rule':['shipment','shipment-parcel-template'],
      'delivery-settings':['shipping-rule','shipment-parcel-template','delivery-trip'],
      'item-variant-settings':['item-variants','item-attribute'],
    })[view] ?? [];
    const labels = { item:tr('الأصناف'), 'stock-entry':tr('قيد مخزون'), shipment:tr('الشحنات'),
      'delivery-trip':tr('رحلات التسليم'), 'quality-inspection':tr('فحص الجودة'),
      'item-variants':tr('متغيرات الأصناف'), 'item-attribute':tr('خصائص الأصناف') };
    return next.map(key => ui.stock.link(key,title(key) || labels[key])).join('');
  }

  function facts(view, row) {
    if (view === 'item-variant-settings') return [
      [tr('السماح بوحدة مختلفة عن القالب'),yes(row?.allowDifferentUom ?? true)],
      [tr('السمات المطلوبة'),E(row?.attributes.map(key => label('attribute',key)).join(' · ') || '—')],
    ];
    return [[tr('الناقل'),E(row?.carrier || '—')],[tr('إلزام رقم التتبع'),yes(row?.requireTracking)],
      [tr('قاعدة الشحن'),E(label('shipping-rule',row?.rule))],
      [tr('قالب الطرد'),E(label('shipment-parcel-template',row?.parcel))],
      [tr('مدة التوقف بالدقائق'),F(row?.stopDelay || 0)],[tr('تعليمات التسليم'),E(row?.instructions || '—')],
      [tr('نقطة الانطلاق'),row?.originLat==null?'—':'<bdi dir="ltr">'+E(row.originLat+', '+row.originLng)+'</bdi>'],
      [tr('السرعة التقديرية (كم/س)'),F(row?.speed ?? 40)],
      [tr('إشعارات التسليم التلقائية'),yes(row?.autoNotify)]];
  }
  function detail(view, r) {
    const text = (...values) => E(values.filter(Boolean).join(' · ') || '—');
    switch (view) {
      case 'manufacturer': return text(r.fullName,r.country,r.website,r.description);
      case 'item-manufacturer': return text(label('manufacturer',r.manufacturer),r.partNumber,
        r.isDefault && tr('افتراضي'),r.description);
      case 'customs-tariff-number': return ui.stock.link('item',tr('الأصناف المرتبطة'),{type:'tariff',ref:r.code});
      case 'stock-entry-type': return text(entryName(r.purpose),r.location && locName(r.location),r.to && locName(r.to));
      case 'quality-inspection-parameter': return text(r.group,r.unit,r.description);
      case 'quality-inspection-template': return (r.item ? E(itemName(r.item))+'<br>' : '') +
        r.criteria.map(c => text(label('quality-inspection-parameter',c.parameter),
          c.manual?tr('قرار يدوي'):c.formula || c.expected || c.min+' – '+c.max)).join('<br>');
      case 'shipment-parcel-template': return [r.length,r.width,r.height].map(Q).join(' × ') + ' ' + E(tr('سم')) +
        ' · ' + Q(r.weight) + ' ' + E(tr('كجم'));
      case 'shipping-rule': {
        const format = r.basis === 'weight' ? Q : M;
        return text(bases()[r.basis],r.currency,r.countries?.join(' · ') || tr('جميع الدول')) + '<br>' + (r.basis === 'fixed' ? M(r.amount) :
          r.bands.map(b => format(b.from)+' – '+(b.to == null ? '∞' : format(b.to))+' · '+M(b.amount)).join('<br>'));
      }
    }
  }
  function render(view, params = new URLSearchParams()) {
    if (!finance() || !title(view)) return '';
    const items = records(view);
    const edit = (row,style='small') => btn(tr('تعديل'),prefix+view,row?.code || '',style,'edit');
    if (singleton(view)) return header(title(view),guidance(view),edit(items[0],'primary')+
      (view==='delivery-settings'?createCarrierSettings(ui).button():'')+shortcuts(view)) +
      panel(title(view),model.state.name,list(facts(view,items[0])));
    const visible = items.filter(r => (!params.get('item') || params.get('item')===r.item) &&
      matches(params,r.code,r.name,r.item,r.item && itemName(r.item),r.partNumber,r.description,r.country,r.countries,r.fullName,
        r.manufacturer && label('manufacturer',r.manufacturer),r.group,r.purpose && entryName(r.purpose)));
    const isEntry = view === 'stock-entry-type';
    const movements = isEntry ? model.state.materialMoves.filter(move => move.date.startsWith(model.month || '')) : [];
    const conversions = new Map();
    if (isEntry) for (const v of rows('voucher')) if (converts(v.purpose) && !v.cancelled)
      for (const line of v.lines) if (line.ref) conversions.set(line.ref,v);
    const entries = visible.map(row => {
      const start = isEntry && !row.disabled && canStart(row.purpose) ?
        btn(tr('قيد مخزون'),prefix+'start',row.code,'small primary','plus') : '';
      const name = row.item && view === 'item-manufacturer' ?
        ui.stock.link('item',itemName(row.item),{item:row.item},'stock-text') : E(row.name || row.description || '—');
      const cells = [refText(row.code),name,detail(view,row)];
      if (isEntry) {
        const refs = new Map(movements.filter(move => {
          const voucher=conversions.get(move.ref);
          return !move.packaging && (voucher?.purpose ?? move.type)===row.purpose &&
            (!row.location || (voucher?.location ?? move.location)===row.location) &&
            (!row.to || (voucher?.to ?? move.to)===row.to);
        })
          .map(move => [move.ref,move.date]));
        cells.push(refs.size ? `<details><summary>${F(refs.size)}</summary>${[...refs].map(([ref,date]) =>
          ui.stock.link('stock-ledger',ref,{ref,from:date,to:date},'stock-text')).join(' · ')}</details>` : F(0));
      }
      return [...cells,row.disabled ? pill(tr('معطّل')) : pill(tr('نشط'),'closed'),start+edit(row)];
    });
    return header(title(view),guidance(view),btn(tr('إضافة'),prefix+view,'','primary','plus')+shortcuts(view)) +
      panel(title(view)+' · '+F(entries.length),'',filters(params,null,view === 'item-manufacturer' ?
        [sf('item',tr('الصنف'),chooseItems(),params.get('item'),false)] : []) +
        table([tr('الرمز'),view === 'item-manufacturer' ? tr('الصنف') : tr('الاسم'),tr('التفاصيل'),
          ...(isEntry ? [tr('حركات الشهر')+' · '+model.month] : []),tr('الحالة'),tr('الإجراءات')],
          entries,{mobileLabels:true,empty:tr('لا توجد نتائج'),hint:tr('إضافة')}));
  }

  function criteriaFields(row) {
    const parameters = records('quality-inspection-parameter');
    if (!parameters.length) return ui.widgets.empty(tr('معايير فحص الجودة'),tr('أضف معيار فحص أولًا.'));
    return parameters.map(param => {
      const c = row?.criteria.find(r => r.parameter === param.code);
      const key = param.code;
      const value = (name,title,initial) => field(tf(name+'-'+key,title,initial,false));
      const mode=sf('mode-'+key,tr('طريقة التقييم'),[['limits',tr('نطاق أو قيمة')],
        ['formula',tr('صيغة القبول')],['manual',tr('قرار يدوي')]],c?.manual?'manual':c?.formula?'formula':'limits');
      return `<fieldset data-criterion="${E(key)}"><legend>${E([param.name,param.unit].filter(Boolean).join(' · '))}</legend>
        <div class="form-grid">${field(mode)}${value('expected',tr('القيمة المقبولة'),c?.expected)}
        ${value('min',tr('الحد الأدنى'),c?.min)}${value('max',tr('الحد الأعلى'),c?.max)}
        ${field({...tf('formula-'+key,tr('صيغة القبول'),c?.formula,true,
          tr('استخدم المتوسط أو القراءات من 1 إلى 10، أو اختبر قيمة نصية.')),maxLength:300,full:true})}</div>
        <p class="caption" data-formula-examples dir="ltr">0 &lt;= mean &lt;= 5<br>reading_1 &gt; 0 and reading_2 &lt; 5
        <br>reading_value in ('A', 'B')</p>
        <p class="caption" data-manual-hint>${E(tr('يجب تسجيل ملاحظة وقرار قبول أو رفض لهذا المعيار.'))}</p></fieldset>`;
    }).join('');
  }
  function updateCriterion(group) {
    const field=name=>group.querySelector('[name^="'+name+'-"]');
    const mode=field('mode').value;
    for (const key of ['min','max','expected','formula']) {
      const input=field(key);
      input.closest('.field').hidden=input.disabled=mode!==(key==='formula'?'formula':'limits');
    }
    group.querySelector('[data-formula-examples]').hidden=mode!=='formula';
    group.querySelector('[data-manual-hint]').hidden=mode!=='manual';
    const formula=field('formula');
    formula.setCustomValidity('');
    if (mode==='formula' && formula.value) {
      try { inspectionFormula(formula.value); }
      catch { formula.setCustomValidity(tr('راجع صيغة القبول وأسماء حقول القراءات.')); }
    }
  }
  function countryFields(row) {
    const selected=new Set(row?.countries);
    const options=countryOptions(ui.i18n.locale()).sort(([a],[b])=>Number(selected.has(b))-Number(selected.has(a)));
    return `<details class="shipment-review"><summary>${E(tr('دول الوجهة'))} · <span data-country-count></span></summary>
      <p class="caption">${E(tr('اترك القائمة فارغة لتطبيق القاعدة على جميع الدول.'))}</p>
      <input type="search" data-country-filter aria-label="${E(tr('البحث في القائمة'))}" placeholder="${E(tr('البحث في القائمة'))}">
      <div class="stock-stops">${options.map(([code,label])=>`<label>
        <input type="checkbox" name="country-${code}" data-country="${code}" ${selected.has(code)?'checked':''}>
        <span>${E(label)}</span></label>`).join('')}</div></details>`;
  }
  function bands(row) {
    const amount = n => n == null ? '' : n/moneyScale(model.state);
    const value = n => row?.basis === 'weight' && n != null ? n/1000 : amount(n);
    const control = (key,title,v,step) => field({...nf(key,title,v,step),required:false});
    return `<fieldset data-shipping-bands><legend>${E(tr('شرائح الشحن'))}</legend>
      ${Array.from({length:20},(_,i) => {
        const band = row?.bands?.[i];
        return `<div class="form-grid" data-band="${i}">
          ${control('from-'+i,tr('من'),value(band?.from),'0.001')}
          ${control('to-'+i,tr('إلى'),value(band?.to),'0.001')}
          ${control('amount-'+i,tr('المبلغ'),amount(band?.amount),currencyStep(model.state))}</div>`;
      }).join('')}<button type="button" class="btn small" data-add-band>${E(tr('إضافة شريحة'))}</button></fieldset>`;
  }

  function dialog(action, id) {
    const view = action.slice(prefix.length);
    if (!finance() || !title(view)) return;
    const row = find(view,id);
    if (id && !row) return;
    const fields = [];
    const push = (...entries) => fields.push(...entries);
    const toggle = (key,label,fallback=false) => flag(key,label,(row?.[key] ?? fallback) ? 'yes' : 'no');
    const input = (key,label,required=false) => tf(key,label,row?.[key],required);
    const notes = (key = 'description',label = tr('الوصف')) => ({...input(key,label),type:'textarea',full:true,maxLength:500});
    const select = (key,label,group,required=false) => sf(key,label,options(group),row?.[key],required);
    let extra = '';
    if (!singleton(view)) {
      const tariff = view === 'customs-tariff-number';
      push({...tf('code',tariff ? tr('رقم التعرفة الجمركية') : tr('الرمز'),id || (tariff ? '' : newRef('SET'))),
        readOnly:!!id,maxLength:50});
      if (!tariff && view !== 'item-manufacturer') push(input('name',tr('الاسم'),true));
    }
    switch (view) {
      case 'manufacturer':
        push(input('fullName',tr('الاسم الكامل')),input('country',tr('الدولة')),
          {...input('website',tr('الموقع الإلكتروني')),type:'url'},notes());
        break;
      case 'item-manufacturer':
        push(sf('item',tr('الصنف'),chooseItems(),row?.item || new URLSearchParams(model.stockPath.split('?')[1]).get('item')),
          select('manufacturer',tr('الشركة المصنّعة'),'manufacturer',true),input('partNumber',tr('رقم قطعة المصنّع'),true),
          toggle('isDefault',tr('افتراضي')),notes());
        break;
      case 'customs-tariff-number': push(notes()); break;
      case 'stock-entry-type':
        push(sf('purpose',tr('نوع الحركة'),['purchase','sale','transfer','consume','waste','open_stock','adjust',...voucherTypes]
          .filter(canStart).map(type => [type,entryName(type)]),row?.purpose),
          sf('location',tr('المستودع'),locations(),row?.location,false),sf('to',tr('الموقع المستلم'),locations(),row?.to,false));
        break;
      case 'quality-inspection-parameter':
        push(input('unit',tr('الوحدة')),input('group',tr('المجموعة')),notes());
        break;
      case 'quality-inspection-template':
        push(sf('item',tr('الصنف'),chooseItems(),row?.item,false));
        extra = criteriaFields(row);
        break;
      case 'item-variant-settings':
        push(toggle('allowDifferentUom',tr('السماح بوحدة مختلفة عن القالب'),true));
        extra = `<fieldset><legend>${E(tr('السمات المطلوبة'))}</legend><div class="stock-stops">${records('attribute')
          .map(r => `<label><input type="checkbox" name="attribute-${E(r.code)}" data-attribute="${E(r.code)}"
            ${row?.attributes.includes(r.code)?'checked':''}><span>${E(r.name)}</span></label>`).join('')}</div></fieldset>`;
        break;
      case 'delivery-settings':
        push(input('carrier',tr('الناقل')),toggle('requireTracking',tr('إلزام رقم التتبع')),
          select('rule',tr('قاعدة الشحن'),'shipping-rule'),select('parcel',tr('قالب الطرد'),'shipment-parcel-template'),
          nf('stopDelay',tr('مدة التوقف بالدقائق'),row?.stopDelay ?? 0,'1'),
          {...nf('speed',tr('السرعة التقديرية (كم/س)'),row?.speed ?? 40,'any','1'),max:200},
          {...input('originLat',tr('خط عرض نقطة الانطلاق')),type:'number',step:'any',min:-90,max:90},
          {...input('originLng',tr('خط طول نقطة الانطلاق')),type:'number',step:'any',min:-180,max:180},
          notes('instructions',tr('تعليمات التسليم')));
        extra=createNotificationDesk(ui).settings(row);
        break;
      case 'shipment-parcel-template':
        for (const [key,label] of [['length',tr('الطول (سم)')],['width',tr('العرض (سم)')],['height',tr('الارتفاع (سم)')],['weight',tr('الوزن (كجم)')]])
          push(nf(key,label,row ? row[key]/1000 : '','0.001','0.001'));
        break;
      case 'shipping-rule':
        push(sf('basis',tr('أساس الاحتساب'),Object.entries(bases()),row?.basis || 'fixed'),
          nf('amount',tr('المبلغ'),row?.amount == null ? '' : row.amount/moneyScale(model.state)));
        extra = countryFields(row)+bands(row);
        break;
    }
    if (['quality-inspection-template','stock-entry-type','shipping-rule','item-manufacturer'].includes(view))
      push(toggle('disabled',tr('معطّل')));
    ui.fields.dialog(title(view),guidance(view),formHTML(action,fields,extra,attrs(row)));
    const form = ui.root.querySelector('#'+action);
    if (!form) return;
    const add = form.querySelector('[data-add-band]');
    for (const group of form.querySelectorAll('[data-criterion]')) {
      group.addEventListener('input',()=>updateCriterion(group));
      group.addEventListener('change',()=>updateCriterion(group));
      form.addEventListener('draft-restored',()=>updateCriterion(group));
      updateCriterion(group);
    }
    const filter=form.querySelector('[data-country-filter]');
    filter?.addEventListener('input',()=>{
      const query=filter.value.trim().toLowerCase();
      for (const input of form.querySelectorAll('[data-country]')) {
        const label=input.closest('label');
        label.hidden=!label.textContent.toLowerCase().includes(query);
      }
    });
    let count = Math.max(row?.bands?.length || 0,1);
    const update = () => {
      if (form.elements.purpose) {
        const {location,to,purpose} = form.elements;
        to.closest('.field').hidden = to.disabled = purpose.value !== 'transfer' && !converts(purpose.value);
        for (const option of to.options) option.disabled = purpose.value==='transfer' && !!location.value && option.value === location.value;
        if (to.selectedOptions[0]?.disabled) to.value = '';
      }
      if (!add) return;
      const selected=form.querySelectorAll('[data-country]:checked').length;
      form.querySelector('[data-country-count]').textContent=selected?F(selected):tr('جميع الدول');
      const fixed = form.elements.basis.value === 'fixed';
      form.elements.amount.closest('.field').hidden = form.elements.amount.disabled = !fixed;
      form.querySelector('[data-shipping-bands]').hidden = form.querySelector('[data-shipping-bands]').disabled = fixed;
      for (const band of form.querySelectorAll('[data-band]')) {
        const i = Number(band.dataset.band);
        if (form.elements['from-'+i].value || form.elements['amount-'+i].value) count = Math.max(count,i+1);
        band.hidden = i >= count;
      }
      add.hidden = count >= 20;
    };
    add?.addEventListener('click',() => { count++; update(); });
    form.addEventListener('change',update);
    form.addEventListener('draft-restored',update);
    update();
  }

  function submit(form, raw) {
    if (!finance()) return;
    const view = form.id.slice(prefix.length);
    const {code,...values} = raw;
    if (view==='delivery-settings') createNotificationDesk(ui).readSettings(form,values);
    const parts = (key,names) => [...form.querySelectorAll('[data-'+key+']')].flatMap(element => {
      const suffix = element.dataset[key];
      const pairs = names.map(name => [name,raw[name+'-'+suffix]]);
      for (const name of names) delete values[name+'-'+suffix];
      if (!pairs.some(([,value]) => value)) return [];
      return [{...Object.fromEntries(pairs),...(key === 'criterion' && {parameter:suffix})}];
    });
    if (view === 'quality-inspection-template') {
      values.criteria=parts('criterion',['mode','expected','min','max','formula']).flatMap(c=>{
        const {parameter,mode,expected,min,max,formula}=c;
        if (mode==='manual') return [{parameter,manual:true}];
        if (mode==='formula') return [{parameter,formula}];
        return expected || min || max?[{parameter,expected,min,max}]:[];
      });
    }
    if (view === 'shipping-rule') {
      if (raw.basis !== 'fixed') values.bands = parts('band',['from','to','amount']);
      values.countries=[];
      for (const input of form.querySelectorAll('[data-country]')) {
        delete values[input.name];
        if (input.checked) values.countries.push(input.dataset.country);
      }
    }
    if (view === 'item-variant-settings') {
      values.attributes = [];
      for (const field of form.querySelectorAll('[data-attribute]')) {
        delete values[field.name];
        if (field.checked) values.attributes.push(field.dataset.attribute);
      }
    }
    return ui.stock.save({kind:setupKind(view),code:singleton(view)?'settings':form.dataset.original || code,
      values,version:Number(form.dataset.version)});
  }
  function action(name,id) {
    if (!finance()) return;
    if (name === prefix+'start') {
      const row = find('stock-entry-type',id);
      if (!row || row.disabled || !canStart(row.purpose)) return;
      if (voucherTypes.includes(row.purpose)) {
        ui.dialogs.openDialog('stock-voucher-edit','');
        const form=document.getElementById('stock-voucher-edit');
        const entry=form?.elements.entryType;
        if (!entry) return;
        entry.value=row.code;
        entry.dispatchEvent(new Event('change',{bubbles:true}));
        form.elements.note.value=row.name;
        return;
      }
      return ui.dialogs.openDialog('event',row.purpose,{...(row.location && {location:row.location}),
        ...(row.to && {to:row.to}),note:row.name});
    }
    return ui.dialogs.openDialog(name,id);
  }
  return {render,action,dialog,submit};
}
