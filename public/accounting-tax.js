// The server derives quantities, totals, taxes, exchange rates and references
// from the posted document. This screen collects only missing fiscal data.
export function menu(tr) {
  return [tr('الفوترة الإلكترونية السعودية'), 'sale', {
    'e-invoicing':tr('إعداد الفواتير والإشعارات الدائنة والمدينة'),
    'zatca-archive':tr('سجل الاعتماد والإبلاغ'),
  }];
}

function labels(tr) {
  return {
    standard:tr('فاتورة ضريبية'), simplified:tr('فاتورة ضريبية مبسطة'), credit:tr('إشعار دائن'), debit:tr('إشعار مدين'),
    draft:tr('مسودة غير موقعة'), signing:tr('جارٍ التوقيع'), ready:tr('موقّع بانتظار الإرسال'),
    sending:tr('جارٍ الإرسال'), cleared:tr('معتمد'), reported:tr('تم الإبلاغ'), rejected:tr('مرفوض'),
    unknown:tr('الاستلام غير مؤكد'),
    review:tr('مستند مكرر لدى الهيئة. راجع حالة الإرسال.'),
  };
}
const parties = tr => ({
  name:tr('الاسم النظامي'),vat:tr('الرقم الضريبي'),crn:tr('السجل التجاري'),street:tr('الشارع'),
  building:tr('رقم المبنى'),district:tr('الحي'),city:tr('المدينة'),postalCode:tr('الرمز البريدي'),
});
const methods = tr => ({'1':tr('أخرى'),'10':tr('نقدًا'),'30':tr('تحويل ائتماني'),'42':tr('حساب بنكي'),'48':tr('بطاقة')});
const live = ctx => ctx.state.mode === 'live';
const env = ctx => live(ctx) ? ctx.tr('بيئة الإنتاج') : ctx.tr('بيئة الاختبار');
const archive = 'zatca-archive';
const documentName = (title,row) => (row.debit ? title.debit+' · ' : row.credit ? title.credit+' · ' : '') + title[row.kind];
const sourceRows = state => {
  const bills = new Map(state.invoices.filter(b=>b.side==='ar').map(b=>[b.ref,b]));
  const notes = new Map([...state.returns,...(state.notes ?? [])].filter(r=>r.side==='ar').map(r=>[r.ref,r]));
  const docs = new Map(state.taxDocuments.rows.filter(d=>d.status!=='rejected').map(d=>[d.ref,d]));
  const external = new Set(state.collections.electronic.map(r=>r.invoice));
  const rows = [];
  for (const event of state.events) {
    const note = notes.get(event.ref);
    if (!note && event.type !== 'sale') continue;
    const bill = bills.get(note?.invoice ?? event.ref);
    if (!bill || external.has(event.ref)) continue;
    const parent = note && docs.get(note.invoice);
    const blocked = note && (!parent || (event.type !== 'return_item' && !['cleared','reported'].includes(parent.status)));
    rows.push({ref:event.ref,date:event.date,note,bill,total:(note ?? bill).total,
      type:note && (event.type==='debit_note' ? 'debit' : 'credit'),current:docs.get(event.ref),parent,blocked});
  }
  return rows.sort((a,b)=>b.date.localeCompare(a.date));
};

export function render(ctx,exporting) {
  const {state,tr,view,btn,link,E,M,table,panel,csv,pill} = ctx;
  const {rows,configured,issuer} = state.taxDocuments;
  const title = labels(tr);
  const show = row => btn(tr('معاينة'),'acc-tax-view',row.uuid,'small');
  const settings = panel(env(ctx),configured ? issuer.name+' · '+issuer.vat :
    tr('يمكنك إعداد مسودة XML. يتطلب التوقيع والإرسال تهيئة أداة الهيئة وشهادة الجهاز على الخادم.'),
    '',view===archive ? link('e-invoicing',tr('إعداد الفواتير والإشعارات الدائنة والمدينة'),{},'btn') :
    link(archive,tr('سجل الاعتماد والإبلاغ'),{},'btn'));
  if (view !== archive) {
    const sources = sourceRows(state);
    const heads = [tr('التاريخ'),tr('المرجع'),tr('الطرف'),tr('العملية'),tr('الإجمالي'),tr('الحالة')];
    const type = s => s.note ? title[s.type] : tr('فاتورة بيع');
    const status = s => s.current ? title[s.current.status] : tr('بانتظار الإعداد');
    if (exporting) return csv(view,heads,sources.map(s=>[s.date,s.ref,s.bill.party,type(s),s.total/100,status(s)]));
    const prepare = s => {
      if (s.current) return show(s.current);
      if (s.blocked) return E(s.parent ? tr('أكمل اعتماد أو إبلاغ الفاتورة الأصلية أولًا.') : tr('أعدّ الفاتورة الأصلية أولًا.'));
      if (s.note) return btn(type(s),'acc-tax-'+s.type,s.ref,'small');
      return '<div class="actions">'+btn(title.standard,'acc-tax-standard',s.ref,'small')+
        btn(tr('مبسطة'),'acc-tax-simplified',s.ref,'small')+'</div>';
    };
    return settings + panel(tr('المبيعات والمرتجعات والإشعارات'),tr('اختر نوع الفاتورة وراجع بيانات الأطراف قبل الإصدار. المبالغ بالريال.'),
      table([...heads,''],sources.map(s=>[E(s.date),btn(s.ref,'detail',s.ref,'small ghost'),E(s.bill.party),E(type(s)),M(s.total),
        E(status(s)),prepare(s)])),
      ctx.eventBtn('sale',tr('فاتورة بيع'),'primary'));
  }
  const heads = [tr('تاريخ المستند'),tr('المرجع'),tr('النوع'),tr('العدّاد'),tr('الحالة'),tr('آخر تحديث')];
  const kind = r => documentName(title,r);
  if (exporting) return csv(view,[...heads,'UUID',tr('بصمة الفاتورة')],rows.map(r =>
    [r.date,r.ref,kind(r),r.icv || '',title[r.status],r.updated,r.uuid,r.invoiceHash]));
  const actions = r => {
    let buttons = show(r);
    if (r.status==='draft') buttons += btn(tr('حذف المسودة'),'acc-tax-discard',r.uuid,'small danger');
    if (configured && ctx.isOwner) {
      if (r.status==='draft' || (r.status==='signing' && r.stale))
        buttons += btn(tr('توقيع'),'acc-tax-sign',r.uuid,'small primary');
      if (['ready','unknown'].includes(r.status) || (r.status==='sending' && r.stale))
        buttons += btn(r.status==='ready' ? tr('إرسال') : tr('إعادة الإرسال'),'acc-tax-send',r.uuid,'small primary');
    }
    return '<div class="actions">'+buttons+'</div>';
  };
  const warning = r => r.kind==='simplified' && r.icv && !['cleared','reported','rejected'].includes(r.status) &&
    Date.now() - Date.parse(r.issuedAt) >= 86400000;
  return settings + panel(tr('سجل الاعتماد والإبلاغ'),tr('يتولى المالك التوقيع والإرسال. راجع نتيجة الهيئة لكل مستند قبل تسليمه.'),
    table([...heads,''],rows.map(r=>[E(r.date),E(r.ref),E(kind(r)),E(r.icv || '—'),
      pill(title[r.status],['reported','cleared'].includes(r.status)?'closed':'open')+
      (warning(r) ? '<p class="bad">'+E(tr('مرّت 24 ساعة على الإصدار'))+'</p>' : '')+
      (r.messages.length ? '<p class="caption">'+E(tr('راجع رسائل الهيئة'))+'</p>' : ''),
      E(r.updated.slice(0,16).replace('T',' ')+' UTC'),actions(r)])));
}

function partyFields(ctx,prefix,data) {
  const {tr,tf,field,E} = ctx;
  const fields = Object.entries(parties(tr)).map(([k,label])=>field(tf(prefix+k,label,data?.[k] ?? '',
    prefix==='seller' || !['vat','crn'].includes(k))));
  return `<fieldset class="acc-tax-fields"><legend>${E(prefix==='seller'?tr('البائع'):tr('المشتري'))}</legend>
    <div class="form-grid">${fields.join('')}</div></fieldset>`;
}

function supplyFields(ctx,line,index) {
  const {tr,E,state,sf,tf,field} = ctx;
  const item = state.items.find(i=>i.code===line.item);
  const description = item?.name || (line.product==='eggs' ? tr('بيض') : tr('سماد'));
  const entered = line.uom || line.eggUom || item?.unit;
  const unit = state.units?.find(u=>(!line.uom && item?.unitCode && u.code===item.unitCode) ||
    (entered && (u.name===entered || u.aliases?.includes(entered))));
  const codes = ['PCE','KGM','GRM','LTR','EA','C62','H87','XBX','XPK','XBG','XCT','TNE'];
  const suggested = {box:'XBX',pack:'XPK',feedBag20:'XBG',carton:'XCT'}[unit?.code] ?? unit?.commonCode;
  const quantity = [line.qty,entered,line.product==='eggs' && line.pack+' '+tr('بيضة')].filter(Boolean).join(' ');
  const fields = [{...tf('description'+index,tr('وصف التوريد'),description),maxLength:127},
    sf('unitCode'+index,tr('رمز الوحدة'),codes.map(k=>[k,k]),codes.includes(suggested) ? suggested : '',true,quantity)];
  if (!Number(line.taxRate)) fields.push(
    sf('exemptionCode'+index,tr('رمز الإعفاء'),['OOS','29','29-7','30','35','36'].map(k=>['VATEX-SA-'+k,'VATEX-SA-'+k])),
    tf('exemptionReason'+index,tr('سبب الإعفاء')));
  const heading = [index,item?.code || line.flock,description,(line.taxRate ?? '0')+'%'].filter(Boolean).join(' · ');
  return `<fieldset class="acc-tax-fields"><legend>${E(heading)}</legend>
    <div class="form-grid">${fields.map(field).join('')}</div></fieldset>`;
}

function draft(ctx,action,ref) {
  const {state,tr,dialog,formHTML,E,sf} = ctx;
  const row = sourceRows(state).find(r=>r.ref===ref);
  if (!row || row.current || row.blocked) return;
  const {note,bill} = row;
  const type = row.type || action.slice('acc-tax-'.length);
  const source = state.events.find(e=>e.ref===bill.ref);
  const fields = [sf('paymentCode',tr('طريقة دفع'),Object.entries(methods(tr)))];
  const issuer = state.taxDocuments.issuer;
  const lines = note ? null : source.lines;
  let extra;
  if (note) {
    const reason = state.events.find(e=>e.ref===ref)?.note;
    const summary = [tr('الفاتورة الأصلية'),bill.ref,bill.lines && tr('رقم البند')+' '+note.lineNo,reason];
    extra = '<p class="callout">'+E(note.type ? tr('تُستخدم بيانات الفاتورة الأصلية وسبب الإشعار.') :
      tr('تُستخدم بيانات الفاتورة الأصلية وسبب الإرجاع.'))+'</p><p>'+E(summary.filter(Boolean).join(' · '))+'</p>';
  } else {
    extra = '<p class="caption">'+E(tr('يُحفظ المستند للمراجعة دون إرسال. اختر رمز الوحدة المطابق للكمية المبيعة.'))+'</p>' +
      (lines ? lines.map((line,i)=>supplyFields(ctx,line,i+1)).join('') : supplyFields(ctx,source,'')) +
      (issuer ? '<p class="callout">'+E(issuer.name)+' · '+E(issuer.vat)+'</p>' : partyFields(ctx,'seller',{name:state.name})) +
      (type==='standard' ? partyFields(ctx,'buyer',{name:bill.party}) : '');
  }
  dialog(labels(tr)[type],ref+' · '+bill.party+' · '+ctx.F(row.total/100,2)+' '+tr('ريال'),
    formHTML(action,fields,extra,'data-ref="'+E(ref)+'" data-lines="'+(lines?.length ?? 0)+'"'));
}

async function preview(ctx,uuid) {
  const {api,E,F,btn,dialog,list,table,download} = ctx;
  // Keep the fiscal copy in Arabic when an operator changes the UI language.
  const tr = key => key;
  const d = await api('accounting/tax-document?uuid='+encodeURIComponent(uuid));
  if (!ctx.isCurrent()) return;
  const title = labels(tr);
  const amount = d.foreign || d;
  const money = n => `<bdi>${E(F(n / (10**(amount.precision ?? 2)),amount.precision ?? 2))} ${E(amount.currency || 'SAR')}</bdi>`;
  const address = p => [p.street,p.building,p.district,p.city,p.postalCode,'SA'].filter(Boolean).join(' · ');
  const details = (party,heading) => list([[heading,E(party.name)],
    ...(party.vat ? [[tr('الرقم الضريبي'),E(party.vat)]] : []), ...(party.crn ? [[tr('السجل التجاري'),E(party.crn)]] : []),
    ...(party.street ? [[tr('العنوان الوطني'),E(address(party))]] : [])]);
  const valid = live(ctx) && (d.status==='cleared' || (d.kind==='simplified' && d.qr));
  const notice = !live(ctx) ? tr('وضع التدريب') : tr('للمراجعة فقط');
  const message = d.response.messages?.length ? `<div class="callout">${d.response.messages.map(E).join('<br>')}</div>` : '';
  const label = documentName(title,{kind:d.kind,debit:d.noteType==='debit_note',credit:!!d.originalRef});
  const rows = [[tr('رقم المستند'),E(d.ref)],[tr('وقت الإصدار'),E(d.issuedAt.replace('T',' ').replace('Z',' UTC'))],
    [tr('تاريخ التوريد'),E(d.date)],[tr('طريقة دفع'),E(methods(tr)[d.paymentCode])],
    ...(d.originalRef ? [[tr('الفاتورة الأصلية'),E(d.originalRef)],
      ...(d.lineNo ? [[tr('رقم البند'),E(d.lineNo)]] : []),
      [d.noteType ? tr('سبب الإشعار') : tr('سبب الإرجاع'),E(d.reason)]] : [])];
  const items = (d.lines ?? [d]).map(line => {
    const a = line.foreign ?? line;
    const exemption = line.exemptionCode ? '<br>'+E(line.exemptionCode+' · '+line.exemptionReason) : '';
    const description = d.lines ? line.lineNo+' · '+line.description : line.description;
    return [E(description)+exemption,E(line.qty)+' '+E(line.unitCode),E(line.price),money(a.net),
      E(line.taxRate+'%'),money(a.tax),money(a.total)];
  });
  const totals = [[tr('قبل الضريبة'),money(amount.net)],[tr('الضريبة'),money(amount.tax)],
    [tr('الإجمالي'),money(amount.total)]];
  if (d.foreign) totals.push([tr('سعر الصرف'),E(d.foreign.fxRate)],[tr('الضريبة بالريال'),ctx.M(d.tax)]);
  const file = 'bayyad-'+uuid+(d.status==='draft'?'-draft':'');
  dialog(label,d.ref,`<article class="acc-invoice acc-tax-copy" lang="ar" dir="rtl">
    <div class="rowline"><b>${E(label)}</b>${E(title[d.status])}</div>
    ${valid ? '' : '<p class="callout warning">'+E(notice)+'</p>'}
    ${list(rows)}<div class="acc-tax-parties">${details(d.issuer,tr('البائع'))}${details(d.buyer,tr('المشتري'))}</div>
    ${table([tr('وصف التوريد'),tr('الكمية'),tr('سعر الوحدة'),tr('قبل الضريبة'),tr('نسبة الضريبة'),tr('الضريبة'),tr('الإجمالي')],items)}
    ${list(totals)}
    <small dir="ltr">${E(d.uuid)}</small>
    ${d.qr ? '<img src="'+E(d.qr)+'" alt="QR" width="170" height="170">' : ''}
    </article>${message}<div class="form-foot"><button type="button" class="btn" data-tax-download>XML</button>
    ${d.signedXml ? '<button type="button" class="btn" data-tax-signed>'+E(tr('النسخة الموقعة'))+'</button>':''}
    ${btn(ctx.tr('طباعة'),'acc-print','','primary')}</div>`);
  document.querySelector('[data-tax-download]').onclick = () => download(file+'.xml',d.xml,'application/xml;charset=utf-8');
  if (d.signedXml) document.querySelector('[data-tax-signed]').onclick=()=>download(file+'-signed.xml',d.signedXml,'application/xml;charset=utf-8');
}

export function open(ctx,action,ref) {
  if (action==='acc-tax-view') return preview(ctx,ref);
  if (['acc-tax-standard','acc-tax-simplified','acc-tax-credit','acc-tax-debit'].includes(action)) return draft(ctx,action,ref);
  const {tr,state,E,dialog,formHTML} = ctx;
  const row = state.taxDocuments.rows.find(r=>r.uuid===ref);
  if (!row) return;
  const remove = action==='acc-tax-discard';
  const title = remove ? tr('حذف المسودة') : action==='acc-tax-sign' ? tr('توقيع المستند') :
    row.kind==='standard' ? tr('الإرسال للاعتماد') : tr('الإرسال للإبلاغ');
  const message = remove ? tr('تُحذف المسودة فقط وتبقى حركة المبيعات.') :
    action==='acc-tax-sign' ? tr('سيُحجز رقم تسلسلي وتصبح الفاتورة غير قابلة للحذف بعد توقيعها.') :
    row.status!=='ready' ? tr('تحقق من نتيجة المحاولة السابقة قبل إعادة إرسال المستند نفسه.') :
    live(ctx) ? tr('سيُرسل المستند الموقّع إلى منصة فاتورة في بيئة الإنتاج.') : tr('سيُرسل المستند إلى بيئة المحاكاة فقط.');
  const detail = `<p class="callout warning">${E(message)}</p>
    <p dir="ltr" class="acc-tax-id">${E(row.uuid)}</p>
    <label class="checkbox-row"><input type="checkbox" name="confirm" required>${E(tr('راجعت المستند وأؤكد العملية'))}</label>`;
  dialog(title,env(ctx)+' · '+row.ref,formHTML(action,[],detail,`data-uuid="${E(row.uuid)}" data-environment="${E(state.taxDocuments.environment)}" data-hash="${E(row.invoiceHash)}"`));
}

export function payload(form,raw) {
  const op = form.id.slice('acc-tax-'.length);
  if (['sign','send','discard'].includes(op)) return ['accounting/tax-'+op,{
    uuid:form.dataset.uuid,confirm:!!raw.confirm,environment:form.dataset.environment,invoiceHash:form.dataset.hash,
  }];
  const party = prefix => Object.fromEntries(Object.keys(parties(k=>k)).map(k=>[k,raw[prefix+k]]));
  const supply = index => ({description:raw['description'+index],unitCode:raw['unitCode'+index],
    exemptionCode:raw['exemptionCode'+index],exemptionReason:raw['exemptionReason'+index]});
  const count = Number(form.dataset.lines);
  const data = count ? {lines:Array.from({length:count},(_,i)=>({lineNo:i+1,...supply(i+1)}))} : supply('');
  return ['accounting/tax-draft',{...data,kind:op,ref:form.dataset.ref,paymentCode:raw.paymentCode,issuer:party('seller'),buyer:party('buyer')}];
}
