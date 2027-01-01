import { companySite, invoicePartyType, invoiceSite, shippingDocuments } from '../../../public/stock-party-address.js';
import { countryOptions, requiresRegion } from '../../../public/shipping-countries.js';

const sides=['pickup','delivery'];
const keys=['name','contact','phone','email','street1','street2','city','country','state','zip','lat','lng'];

function required(control,active) {
  control.required=active;
  const label=control.closest('.field').querySelector('label');
  if (!label.querySelector('.required-mark')) label.insertAdjacentHTML('beforeend',' <span class="required-mark">*</span>');
  label.querySelector('.required-mark').hidden=!active;
}

export function createShipmentParties(ui) {
  const {model,format:{E},fields:{field,tf,sf,nf},i18n:{tr},widgets:{list}}=ui;
  const types=()=>({company:tr('الشركة'),customer:tr('العميل'),supplier:tr('المورد')});
  const title=side=>side==='pickup'?tr('طرف الاستلام'):tr('طرف التسليم');

  function html(hasSlips) {
    const sources=hasSlips?[['packing',tr('قوائم التعبئة')],['parties',tr('قوائم التعبئة مع تحديد الأطراف')]]:[];
    sources.push(['standalone',tr('شحنة مستقلة دون قوائم تعبئة')]);
    const countries=countryOptions(ui.i18n.locale());
    function section(side) {
      const name=key=>side+'-'+key;
      const text=(key,label,mandatory=false,maxLength=120)=>({...tf(name(key),label,'',mandatory),maxLength});
      const fields=[
        sf(name('type'),tr('نوع الطرف'),Object.entries(types()),side==='pickup'?'company':'customer'),
        sf(name('ref'),tr('الفرع أو مستند الطرف'),[],'',false),
        text('name',tr('اسم الطرف'),true,160),text('contact',tr('جهة الاتصال')),
        {...text('phone',tr('رقم الهاتف'),true,32),inputMode:'tel'},{...text('email',tr('البريد الإلكتروني')),type:'email'},
        text('street1',tr('عنوان الشارع'),true),text('street2',tr('العنوان الإضافي')),
        text('city',tr('المدينة'),true),sf(name('country'),tr('الدولة'),countries),
        text('state',tr('المنطقة')),text('zip',tr('الرمز البريدي')),
        {...nf(name('lat'),tr('خط العرض'),'','any',-90),max:90,required:false},
        {...nf(name('lng'),tr('خط الطول'),'','any',-180),max:180,required:false},
      ];
      return `<fieldset class="shipment-party form-grid" data-shipping-party="${side}">
        <legend>${E(title(side))}</legend>${fields.map(field).join('')}
      </fieldset>`;
    }
    return `<section class="shipment-parties">
      <div class="form-grid">
        ${field(sf('shipmentSource',tr('مصدر الشحنة'),sources,sources[0][0]))}
        ${field({...nf('declaredValue',tr('قيمة البضائع')+' · '+model.state.baseCurrency),required:false})}
      </div>
      <p class="caption" data-standalone>${E(tr('أضف طردًا أو اختر قالبًا. الشحنة المستقلة لا تنشئ حركة مخزون أو فاتورة.'))}</p>
      <p class="caption" data-party-help>${E(tr('اختر سجلًا لاقتراح العنوان وجهة الاتصال أو أدخل البيانات لهذه الشحنة فقط.'))}</p>
      ${sides.map(section).join('')}
    </section>`;
  }

  function mount(form) {
    const state=model.state, f=form.elements, source=f.shipmentSource;
    const slips=new Map(state.stockRecords.filter(r=>r.kind==='stock-packing').map(r=>[r.code,r.ref]));
    const bills=shippingDocuments(state);
    const company=state.professional?.find(row=>row.kind==='company');
    const selectedBill=()=>slips.get(form.querySelector('[data-target]:checked')?.dataset.target);
    const control=(side,key)=>f.namedItem(side+'-'+key);
    const fieldset=side=>form.querySelector('[data-shipping-party="'+side+'"]');
    const active=()=>source.value!=='packing';
    const standalone=()=>source.value==='standalone';

    function destinationCountry() {
      const rule=f.destinationCountry;
      return rule && !rule.disabled?rule:null;
    }
    function matchCountry(changed) {
      const country=control('delivery','country'), rule=destinationCountry();
      country.setCustomValidity('');
      if (!active() || !rule) return;
      // Never turn a foreign invoice into a domestic shipment just because
      // the selected rule defaults to a different country.
      if (!country.value && changed!==country) country.value=rule.value;
      const permitted=[...rule.options].some(option=>option.value===country.value && !option.disabled);
      if (permitted && (changed===country || !rule.value)) rule.value=country.value;
      if (country.value && (!permitted || country.value!==rule.value))
        country.setCustomValidity(tr('دولة عنوان المستلم لا تطابق دولة وجهة الشحنة.'));
    }
    function requirements(side) {
      const region=requiresRegion(control(side,'country').value);
      for (const key of ['state','zip']) required(control(side,key),region);
      for (const key of ['lat','lng']) required(control(side,key),!!control(side,key==='lat'?'lng':'lat').value);
    }
    function setSource(side) {
      const type=control(side,'type').value;
      const ref=control(side,'ref').value;
      const name=control(side,'name');
      name.readOnly=type==='company' || !!ref;
      required(name,!name.readOnly);
      return {type,ref};
    }
    function suggest(side) {
      const {type,ref}=setSource(side);
      let suggestion={};
      if (type==='company') {
        suggestion=companySite(state,ref) ?? {};
        const from=state.shippingConnection?.from;
        if (from && side==='pickup' && !ref) suggestion={...from,name:suggestion.name,contact:from.name};
      } else if (bills.has(ref)) suggestion=invoiceSite(bills.get(ref));
      for (const key of keys) control(side,key).value=suggestion[key] ?? '';
      if (side==='delivery') matchCountry();
      requirements(side);
    }
    function chooseType(side,restore=false) {
      const type=control(side,'type').value, select=control(side,'ref');
      const choices=type==='company'?(company?.branches ?? []).filter(b=>!b.disabled).map(b=>[b.code,b.name]):
        [...bills.values()].filter(row=>invoicePartyType(row)===type && row.date<=f.date.value)
          .sort((a,b)=>b.date.localeCompare(a.date)).map(row=>[row.ref,row.party+' · '+row.ref]);
      const selected=restore?select.value:
        (type==='customer' && side==='delivery' && !standalone() && selectedBill()) || '';
      select.replaceChildren(new Option(type==='company'?tr('المقر الرئيسي'):tr('إدخال يدوي'),''),
        ...choices.map(([id,label])=>new Option(label,id)));
      select.value=choices.some(([id])=>id===selected)?selected:'';
      if (!restore) suggest(side);
      else { setSource(side); requirements(side); }
    }
    function sync() {
      const independent=standalone();
      form.querySelector('[data-standalone]').hidden=!independent;
      form.querySelector('[data-party-help]').hidden=!active();
      f.declaredValue.closest('.field').hidden=f.declaredValue.disabled=!independent;
      required(f.declaredValue,independent && f.shipmentType.value!=='documents');
      required(f.shipmentType,independent);
      required(f.destination,!active());
      const stops=form.querySelector('.stock-stops');
      if (stops) stops.hidden=independent;
      for (const input of form.querySelectorAll('[data-target]')) {
        input.disabled=independent;
        if (independent) input.checked=false;
      }
      for (const side of sides) fieldset(side).hidden=fieldset(side).disabled=!active();
      matchCountry();
      const details=f.shipmentType.closest('details');
      if (independent && details) details.open=true;
    }
    for (const side of sides) {
      chooseType(side);
      control(side,'type').addEventListener('change',()=>chooseType(side));
      control(side,'ref').addEventListener('change',()=>suggest(side));
    }
    form.addEventListener('change',({target})=>{
      if (target===source || target===f.shipmentType) sync();
      if ((target===source || target.hasAttribute('data-target')) && source.value==='parties' &&
          control('delivery','type').value==='customer' && !control('delivery','ref').value &&
          !control('delivery','name').value && selectedBill())
        chooseType('delivery');
      if (target===f.date) for (const side of sides) {
        const previous=control(side,'ref').value;
        chooseType(side,true);
        if (previous && !control(side,'ref').value) suggest(side);
      }
      if (!active()) return;
      matchCountry(target);
      for (const side of sides) requirements(side);
    });
    form.addEventListener('draft-restored',()=>{
      sync();
      for (const side of sides) chooseType(side,true);
    });
    sync();
  }

  function read(form,values) {
    const source=form.elements.shipmentSource.value;
    delete values.shipmentSource;
    if (source==='standalone') values.standalone=true;
    else delete values.declaredValue;
    for (const side of sides) {
      const party={};
      for (const key of ['type','ref',...keys]) {
        const name=side+'-'+key, input=form.elements.namedItem(name);
        delete values[name];
        if (source==='packing' || input.readOnly || key==='ref' && !input.value) continue;
        party[key]=input.type==='number' && input.value?input.valueAsNumber:input.value.trim();
      }
      if (source!=='packing') values[side+'Party']=party;
    }
    if (values.deliveryParty && !values.destination?.trim()) values.destination=values.deliveryParty.city;
  }

  function details(row) {
    return sides.map(side=>{
      const p=row[side+'Party'];
      if (!p) return '';
      const facts=[[types()[p.type],E(p.name)],
        [tr('عنوان الشارع'),E([p.street1,p.street2,p.city,p.state,p.zip,p.country].filter(Boolean).join(' · '))]];
      if (p.ref) facts.push([tr('الفرع أو مستند الطرف'),E(p.ref)]);
      if (p.contact) facts.push([tr('جهة الاتصال'),E(p.contact)]);
      facts.push([tr('رقم الهاتف'),'<bdi dir="ltr">'+E(p.phone)+'</bdi>']);
      if (p.email) facts.push([tr('البريد الإلكتروني'),'<bdi dir="ltr">'+E(p.email)+'</bdi>']);
      if (p.lat!==undefined) facts.push([tr('الإحداثيات'),'<bdi dir="ltr">'+E(p.lat+', '+p.lng)+'</bdi>']);
      return `<section class="shipment-party"><strong>${E(title(side))}</strong>${list(facts)}</section>`;
    }).join('');
  }
  return {html,mount,read,details};
}
