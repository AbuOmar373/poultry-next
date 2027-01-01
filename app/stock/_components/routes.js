import { stockControls } from './shared.js';
import { planRoute,routeInput } from '../../../public/delivery-route.js';

const id='stock-shipping-route';
const ltr=text=>`<bdi dir="ltr">${text}</bdi>`;

export function createRouteDesk(ui) {
  const {model,i18n:{tr},format:{E,F},fields:{df,tf,nf,sf,field},widgets:{btn,table,pill}}=ui;
  const {attrs,rows}=stockControls(ui);
  const previews=new WeakMap();
  const title=()=>tr('تخطيط المسار');
  const eligible=row=>model.state.mode==='live' && row && !row.departed && !row.delivered && !row.cancelled;
  const actions=row=>eligible(row)?btn(title(),id,row.code,'small'):'';
  const km=metres=>ltr(E(F(metres/1000,metres%1000?2:0)))+' '+E(tr('كم'));
  const minutes=seconds=>ltr(E(F(Math.ceil(seconds/60))))+' '+E(tr('دقيقة'));
  const stamp=value=>ltr(E(value.slice(0,16).replace('T',' ')));
  const local=()=>tr('تقدير محلي');
  const road=()=>tr('شبكة الطرق');
  const localHint=()=>tr('تُقدّر المسافات بخطوط مستقيمة والأوقات بالسرعة المدخلة. لا تشمل التقديرات حركة المرور.');
  const roadHint=()=>tr('عند المعاينة تُرسل الإحداثيات فقط إلى خدمة الطرق المضبوطة على الخادم. تظل المعاينة صالحة لمدة 15 دقيقة.');
  const destination=s=>[s?.deliveryParty?.name,s?.destination].filter(Boolean).join(' · ');
  const invalid=()=>Error(tr('راجع محطات الرحلة وإحداثياتها وموعد الانطلاق.'));

  // A schematic of the stop sequence. Even the road table contains no
  // street geometry, so draw only straight connections between coordinates.
  function sketch(r) {
    const title=tr('رسم تقريبي لترتيب المحطات');
    const points=[r.origin,...r.stops];
    const horizontal=Math.cos(r.origin.lat*Math.PI/180);
    const xs=points.map(p=>((p.lng-r.origin.lng+540)%360-180)*horizontal);
    const ys=points.map(p=>r.origin.lat-p.lat);
    const left=Math.min(...xs),top=Math.min(...ys);
    const width=Math.max(...xs)-left,height=Math.max(...ys)-top;
    if (width+height<1e-9) return '';
    const scale=Math.min(492/width,136/height);
    const coords=points.map((p,i)=>({
      x:Math.round(270+(xs[i]-left-width/2)*scale),
      y:Math.round(90+(ys[i]-top-height/2)*scale),
      priority:i===0?0:p.locked?1:i===points.length-1?2:3,
      i,locked:p.locked,
    }));
    const path=coords.map(p=>p.x+','+p.y);
    if (r.returnHome) path.push(path[0]);
    // Keep the route on its true points. Offset a crowded number and draw
    // a leader to its stop, reserving the origin and pinned numbers first.
    const visible=[];
    const offsets=[[0,0],[38,0],[-38,0],[0,38],[0,-38],[38,38],[-38,38],[38,-38],[-38,-38]];
    const markers=coords.slice().sort((a,b)=>a.priority-b.priority).map(p=>{
      const label=p.i?F(p.i)+' · '+points[p.i].shipment:tr('نقطة الانطلاق');
      const spot=offsets.map(([dx,dy])=>({x:p.x+dx,y:p.y+dy})).find(q=>
        q.x>=18 && q.x<=522 && q.y>=18 && q.y<=162 &&
        !visible.some(v=>Math.hypot(q.x-v.x,q.y-v.y)<36));
      if (spot) visible.push(spot);
      const dx=spot?spot.x-p.x:0,dy=spot?spot.y-p.y:0;
      return `<g transform="translate(${p.x} ${p.y})" class="${p.i===0?'start':p.locked?'pinned':'stop'}">
        <title>${E(label)}</title>
        ${dx||dy?`<line x2="${dx}" y2="${dy}" stroke="currentColor"/><circle r="3"/>`:''}
        <circle cx="${dx}" cy="${dy}" r="${spot?15:4}"/>
        ${spot?`<text x="${dx}" y="${dy+4}" text-anchor="middle">${E(F(p.i))}</text>`:''}</g>`;
    }).reverse().join('');
    return `<figure class="stock-route-sketch">
      <figcaption>${E(title)} · ${E(F(0))} ${E(tr('نقطة الانطلاق'))}</figcaption>
      <svg role="img" aria-label="${E(title)}" viewBox="0 0 540 180" direction="ltr">
        <polyline points="${path.join(' ')}" fill="none" stroke="currentColor" stroke-width="2.5"
          stroke-linecap="round" stroke-dasharray="5 5"/>${markers}
      </svg>
    </figure>`;
  }

  function details(row) {
    if (!row?.route) return '';
    const r=row.route;
    const metric=(label,value)=>`<div><span>${E(label)}</span><strong>${value}</strong></div>`;
    const saved=r.originalDistance-r.distance;
    const shipments=new Map(rows('shipment').map(s=>[s.code,s]));
    const stops=r.stops.map((s,i)=>[
      E(F(i+1))+(s.locked?' '+pill(tr('ثابتة')):''),
      `<bdi>${E(s.shipment)}</bdi><small>${E(destination(shipments.get(s.shipment)))}</small>`,
      ltr(E(s.lat+', '+s.lng)),km(s.distance),minutes(s.duration),stamp(s.estimatedArrival),
    ]);
    if (r.returnHome) stops.push(['—',E(tr('العودة إلى نقطة الانطلاق')),
      ltr(E(r.origin.lat+', '+r.origin.lng)),km(r.returnDistance),minutes(r.returnDuration),stamp(r.endsAt)]);
    return `<section class="stock-route">
      <div class="stock-route-head"><h3>${E(tr('مسار الرحلة'))}</h3>${pill(r.source==='road'?road():local())}</div>
      <div class="stock-route-metrics">
        ${metric(tr('إجمالي المسافة'),km(r.distance))}
        ${metric(tr('مدة الرحلة'),minutes(r.duration))}
        ${metric(tr('نهاية الرحلة المتوقعة'),stamp(r.endsAt))}
      </div>
      ${r.optimize?`<p class="stock-route-delta">${saved?
        E(tr('المسافة قبل التحسين'))+' '+km(r.originalDistance)+' · '+minutes(r.originalDuration)+' · '+
        E(tr('المسافة الموفّرة'))+' '+km(saved):E(tr('لم نجد مسارًا أقصر مع المحطات الثابتة الحالية.'))}</p>`:''}
      <p class="caption">${E(tr('الانطلاق بتوقيت الرياض'))} ${stamp(r.departureDate+'T'+r.departureTime)}
        · ${ltr(E(r.origin.lat+', '+r.origin.lng))} · ${E(tr('مدة التوقف'))} ${minutes(r.stopDelay*60)}</p>
      ${sketch(r)}
      ${table([tr('الترتيب'),tr('الوجهة'),tr('الإحداثيات'),tr('المسافة'),tr('زمن القيادة'),tr('الوصول المتوقع')],stops,{mobileLabels:true})}
      <p class="caption">${E(tr('تشمل مدة الرحلة وقت التوقف في كل محطة.'))}
      ${r.source==='local'?E(localHint()):''}</p>
    </section>`;
  }

  const check=(name,label,checked)=>`<label class="stock-route-choice">
    <input type="checkbox" name="${name}" ${checked?'checked':''}>${E(label)}</label>`;
  const coordinate=(name,label,value,max)=>field({...nf(name,label,value,'any',-max),max});
  function stopFields(shipment,s,index,ref) {
    return `<div class="stock-route-stop" data-route-stop>
      <div class="stock-route-name"><strong><bdi>${E(ref)}</bdi></strong>
        <span>${E(destination(shipment))}</span></div>
      ${field({...nf('order-'+index,tr('الترتيب'),index+1,1,1),max:100})}
      ${coordinate('lat-'+index,tr('خط العرض'),s?.lat,90)}
      ${coordinate('lng-'+index,tr('خط الطول'),s?.lng,180)}
      ${check('locked-'+index,tr('تثبيت'),s?.locked)}
    </div>`;
  }
  function dialog(name,code) {
    const row=rows('trip').find(r=>r.code===code);
    if (!eligible(row)) return;
    const r=row.route,settings=rows('delivery-settings')[0];
    const shipments=new Map(rows('shipment').map(s=>[s.code,s]));
    const saved=new Map(r?.stops.map(s=>[s.shipment,s]));
    const pickup=shipments.get(row.refs[0])?.pickupParty;
    const origin=r?.origin ?? (settings?.originLat!=null && settings.originLng!=null
      ? {lat:settings.originLat,lng:settings.originLng} : pickup);
    const fields=[
      {...df('departureDate',tr('تاريخ الانطلاق'),r?.departureDate ?? row.date),min:row.date},
      {...tf('departureTime',tr('وقت الانطلاق بتوقيت الرياض'),r?.departureTime ?? '08:00'),type:'time'},
      {...nf('stopDelay',tr('مدة التوقف بالدقائق'),r?.stopDelay ?? row.stopDelay ?? settings?.stopDelay ?? 0,1),max:1440},
      {...nf('speed',tr('متوسط السرعة (كم/ساعة)'),r?.speed ?? settings?.speed ?? 40,'any',1),max:200},
    ];
    const source=model.state.roadRouting?field(sf('source',tr('حساب المسافات'),
      [['local',local()],['road',road()]],r?.source ?? 'local')):'';
    const html=`<form id="${id}" ${attrs(row)}>
      <div class="stock-route-head"><h3>${E(tr('نقطة الانطلاق'))}</h3></div>
      <div class="form-grid">
        ${coordinate('originLat',tr('خط العرض'),origin?.lat,90)}
        ${coordinate('originLng',tr('خط الطول'),origin?.lng,180)}
        ${fields.map(field).join('')}
      </div>
      <div class="stock-route-options">${source}
        ${check('returnHome',tr('العودة إلى نقطة الانطلاق'),r?.returnHome ?? true)}
        ${check('optimize',tr('تحسين ترتيب المحطات'),r?.optimize ?? false)}
      </div>
      <p class="caption" data-route-hint></p>
      <div class="stock-route-head"><h3>${E(tr('محطات التسليم'))} · ${E(F(row.refs.length))}</h3></div>
      <p class="caption">${E(tr('عدّل الترتيب يدويًا أو فعّل التحسين. تبقى المحطات المثبّتة في مواضعها.'))}</p>
      <div class="stock-route-stops">${row.refs.map((ref,i)=>{
        const s=shipments.get(ref);
        return stopFields(s,saved.get(ref) ?? s?.deliveryParty,i,ref);
      }).join('')}</div>
      <button type="button" class="btn" data-route-preview>${E(tr('معاينة المسار'))}</button>
      <div data-route-result aria-live="polite">${details(row)}</div>
      <div class="form-error" role="alert"></div>
      <div class="form-foot"><button class="btn primary" type="submit">${E(tr('حفظ المسار'))}</button>
        <button class="btn" type="button" data-action="close-dialog">${E(tr('رجوع'))}</button>
      </div>
    </form>`;
    ui.fields.dialog(title(),[row.code,row.driver,row.vehicle].join(' · '),html);
    const form=document.getElementById(id);
    const result=form.querySelector('[data-route-result]'),error=form.querySelector('.form-error');
    const button=form.querySelector('[data-route-preview]');
    function toggleSource() {
      const byRoad=form.elements.source?.value==='road';
      form.elements.speed.closest('.field').hidden=form.elements.speed.disabled=byRoad;
      form.querySelector('[data-route-hint]').textContent=byRoad?roadHint():localHint();
    }
    toggleSource();
    function edited() {
      toggleSource();
      result.replaceChildren();
      error.textContent='';
      previews.delete(form);
    }
    for (const event of ['input','change','draft-restored']) form.addEventListener(event,edited);
    button.addEventListener('click',async()=>{
      if (!form.reportValidity() || form.inert || form.dataset.stale) return;
      error.textContent='';
      const text=button.textContent;
      try {
        const body=read(form,row);
        form.inert=true;
        button.textContent=tr('جارٍ حساب المسار…');
        const route=body.source==='road'?
          await ui.http.api('inventory/route',{method:'POST',body:{...body,action:'preview'}}):
          planRoute(body.route,row);
        if (!form.isConnected) return;
        previews.set(form,{key:JSON.stringify(body),id:route.previewId});
        result.innerHTML=details({route});
        result.scrollIntoView({block:'nearest'});
      } catch (err) {
        error.textContent=err instanceof RangeError?invalid().message:err.message;
      } finally {
        form.inert=false;
        button.textContent=text;
      }
    });
  }

  function read(form,row) {
    const f=form.elements;
    const number=name=>f.namedItem(name).valueAsNumber;
    const stops=row.refs.map((shipment,i)=>({shipment,order:number('order-'+i),lat:number('lat-'+i),
      lng:number('lng-'+i),locked:f.namedItem('locked-'+i).checked})).sort((a,b)=>a.order-b.order);
    if (new Set(stops.map(s=>s.order)).size!==stops.length)
      throw Error(tr('لا تكرّر ترتيب المحطات.'));
    const source=f.source?.value ?? 'local';
    const input={origin:{lat:number('originLat'),lng:number('originLng')},stops,
      departureDate:f.departureDate.value,departureTime:f.departureTime.value,
      speed:source==='road'?(row.route?.speed ?? 40):number('speed'),stopDelay:number('stopDelay'),
      returnHome:f.returnHome.checked,optimize:f.optimize.checked};
    let route;
    try { route=routeInput(input,row); } catch { throw invalid(); }
    return {code:row.code,version:Number(form.dataset.version),source,route};
  }

  async function submit(form) {
    const row=rows('trip').find(r=>r.code===form.dataset.original);
    if (!eligible(row) || form.inert) return;
    const body=read(form,row);
    const preview=previews.get(form);
    if (body.source==='road') {
      if (!preview?.id || preview.key!==JSON.stringify(body))
        throw Error(tr('عاين مسار الطرق قبل الحفظ.'));
      body.previewId=preview.id;
    }
    form.inert=true;
    try {
      await ui.http.api('inventory/route',{method:'POST',body:{...body,action:'save'}});
      form.closest('dialog')?.close();
      await ui.workspace.refresh();
      ui.widgets.toast(tr('تم الحفظ بنجاح'));
    } finally { form.inert=false; }
  }

  return {actions,details,dialog,submit};
}
