import {baseCurrency,currencyPrecision} from '../../../../public/base-currency.js';
import {chequeLayout,chequeFields,chequeFieldSize,chequeWordInset,chequeDistance,standardCheque} from '../../../../public/cheque-layout.js';
import {chequeWords} from '../../../../public/cheque-words.js';
import {bindChequeScan} from './cheque-scan.js';
import {templateDesk,printTemplates} from './cheque-templates.js';

const dimensions = (tr) => ({
  width:tr('عرض الشيك'),height:tr('ارتفاع الشيك'),offsetTop:tr('المسافة من أعلى ورقة A4'),
  dateLeft:tr('يسار التاريخ'),dateTop:tr('أعلى التاريخ'),
  payeeLeft:tr('يسار المستفيد'),payeeTop:tr('أعلى المستفيد'),
  amountLeft:tr('يسار المبلغ'),amountTop:tr('أعلى المبلغ'),
  wordsLeft:tr('يسار المبلغ بالحروف'),wordsTop:tr('أعلى المبلغ بالحروف'),
  wordsWidth:tr('عرض المبلغ بالحروف'),wordsSpacing:tr('تباعد سطور المبلغ بالحروف'),
  signatureLeft:tr('يسار التوقيع'),signatureTop:tr('أعلى التوقيع'),
  accountLeft:tr('يسار رقم الحساب'),accountTop:tr('أعلى رقم الحساب'),
  crossingLeft:tr('يسار عبارة التسطير'),crossingTop:tr('أعلى عبارة التسطير'),
});

const defaults = {
  paper:'regular',offsetTop:0,width:175,height:80,
  dateLeft:10,dateTop:10,payeeLeft:65,payeeTop:26,amountLeft:10,amountTop:27,
  wordsLeft:10,wordsTop:48,wordsWidth:150,wordsSpacing:5,
  signatureLeft:10,signatureTop:63,accountLeft:85,accountTop:65,crossingLeft:119,crossingTop:8,
};

export function renderTemplates(ctx,exporting) {
  return templateDesk(ctx,exporting,dimensions(ctx.tr));
}

function chequeValue(ctx,cheque,lang) {
  const {state,F} = ctx;
  if (!cheque) return {};
  const precision = cheque.paymentPrecision ?? currencyPrecision(state);
  const currency = cheque.paymentCurrency || baseCurrency(state);
  // A single payment voucher may have several invoice and advance legs.
  const net = cheque.net ?? cheque.paymentNet ?? cheque.value;
  const profile = state.banking.profiles?.find(p=>cheque.fxAccount ?
    p.fxAccount===cheque.fxAccount : cheque.cashAccount && p.cashAccount===cheque.cashAccount);
  return {
    amount:F(net/10**precision,precision)+' '+currency,
    words:chequeWords(net,currency,precision,lang),
    tail:profile?.accountTail || '',
  };
}

// Only normalized dimensions enter style rules. Every label is plain text.
function face(ctx,t,cheque,lang) {
  const {state,E,tr} = ctx;
  const money = chequeValue(ctx,cheque,lang);
  const draft = !cheque || state.mode!=='live';
  const text = {
    date:cheque ? cheque.chequeDate : ctx.today?.() || tr('التاريخ'),payee:cheque?.payee || tr('المستفيد من الشيك'),
    amount:money.amount || ctx.F(1000,currencyPrecision(state)),words:money.words || tr('المبلغ بالحروف'),
    account:!cheque ? tr('رقم الحساب المصرفي') : money.tail ? '•••• '+money.tail : '',
    crossing:t.crossingText,signature:state.professional?.find(p=>p.kind==='company')?.name || state.name || tr('اسم الشركة'),
  };
  const fields = Object.keys(chequeFields).map(key=>{
    if (t[key+'Left']===undefined) return '';
    const [width,height] = chequeFieldSize(t,key);
    const dir = ['account','amount','date'].includes(key) ? 'ltr' : 'auto';
    return '<bdi data-cheque-'+key+' dir="'+dir+'" style="left:'+t[key+'Left']+'mm;top:'+t[key+'Top']+
      'mm;width:'+width+'mm;height:'+height+'mm;line-height:'+(key==='words'?t.wordsSpacing:5)+'mm">'+
      (key==='words'?chequeWordGuard(t):'')+E(text[key])+'</bdi>';
  });
  return '<div class="cp-paper" dir="ltr" style="width:'+t.width+'mm;height:'+t.height+'mm">'+fields.join('')+
    (draft?'<strong>'+E(tr('نموذج للتجربة'))+'</strong>':'')+'</div>';
}

function fit(container) {
  let fits = true;
  for (const block of container.querySelectorAll('.cp-paper bdi')) {
    let size = 10;
    block.style.fontSize = size+'pt';
    while (block.scrollHeight>block.clientHeight+1 || block.scrollWidth>block.clientWidth+1) {
      if (size<=7) { fits=false;break; }
      block.style.fontSize = (--size)+'pt';
    }
  }
  return fits;
}

function sheet(ctx,t,cheque,lang) {
  const size = t.paper==='A4'?'A4':t.width+'mm '+t.height+'mm';
  return '<style>@page chequeSheet {size:'+size+';margin:0}</style>'+
    '<div class="cp-offset" dir="ltr" style="padding-top:'+(t.offsetTop || 0)+'mm">'+
    face(ctx,t,cheque,lang)+'</div>';
}

const invalid = tr=>tr('راجع مواضع الحقول. يجب أن تتسع لها الورقة دون تداخل.');
const overfull = tr=>tr('لم يتسع القالب لأحد النصوص. راجع المعاينة واختر قالبًا أوسع قبل الطباعة.');

export function preview(ctx,template,cheque=null,publishedOnly=false) {
  const {state,E,tr,btn,dialog} = ctx;
  const lang = globalThis.document?.documentElement.lang || 'ar';
  const labels = {ar:'العربية',en:'English',hi:'हिन्दी'};
  const select = (name,title,options,selected)=>'<label class="field"><span>'+E(title)+'</span>'+
    '<select data-cp-'+name+'>'+options.map(([value,label])=>'<option value="'+E(value)+'"'+
      (value===selected?' selected':'')+'>'+E(label)+'</option>').join('')+'</select></label>';
  // An issued cheque keeps the exact layout used at issue, even with an active format picker.
  const templates = cheque ? printTemplates(state,publishedOnly).map(r=>r.ref===template.ref?template:r) : [template];
  const t = chequeLayout(template);
  if (!t) return ctx.toast?.(invalid(tr),true);
  const controls = (templates.length>1?select('template',tr('اسم القالب'),templates.map(r=>[r.ref,r.name+' · '+r.ref]),template.ref):'')+
    (cheque ? select('lang',tr('لغة المبلغ بالحروف'),Object.entries(labels),lang)+
      '<label class="field" data-cp-account><span>'+E(tr('رقم الحساب لهذه الطباعة فقط'))+'</span>'+
      '<input autocomplete="off" dir="ltr" maxlength="34" type="text">'+
      '<small>'+E(tr('اختياري. يُمسح الرقم عند الإغلاق ولا يُرسل إلى الخادم.'))+'</small></label>':'');
  const markup = '<section class="cp-preview"><div class="cp-controls">'+controls+'</div>'+
    '<article class="acc-invoice cp-scroll">'+sheet(ctx,t,cheque,lang)+'</article>'+
    '<p class="bad" role="alert" data-cp-error></p><div class="form-foot"><small>'+
    E(tr('راجع تطابق الحقول على ورقة تجريبية بحجم 100% ودون هوامش.'))+'</small>'+
    btn(tr('طباعة'),'acc-print','','primary')+'</div></section>';
  dialog(template.name,cheque?.chequeNo || tr('معاينة'),markup);
  const d = globalThis.document?.getElementById('dialog');
  const root = d?.querySelector('.cp-preview');
  if (!root) return;
  const picker = root.querySelector('[data-cp-template]');
  const language = root.querySelector('[data-cp-lang]');
  const account = root.querySelector('[data-cp-account] input');
  const article = root.querySelector('article');
  const error = root.querySelector('[data-cp-error]');
  const print = root.querySelector('[data-action=acc-print]');
  const drawScan = !cheque && bindChequeScan(ctx,root,template.ref);
  const update = ()=>{
    const selected = picker ? templates.find(r=>r.ref===picker.value) : template;
    const layout = selected && chequeLayout(selected);
    let message = '';
    if (!layout) {
      article.replaceChildren();
      message = invalid(tr);
    } else {
      d.querySelector('h2').textContent = selected.name;
      const locale = language?.value || lang;
      article.innerHTML = sheet(ctx,layout,cheque,locale);
      if (language) language.parentElement.hidden = !layout.wordsWidth;
      if (account) {
        const box = article.querySelector('[data-cheque-account]');
        account.parentElement.hidden = !box;
        const value = account.value.replace(/[٠-٩۰-۹]/g,n=>String(n.charCodeAt(0)&15)).trim().toUpperCase();
        if (box && value) {
          const {tail} = chequeValue(ctx,cheque,locale);
          if (!/^[A-Z0-9]{4,34}$/.test(value) || (tail && !value.endsWith(tail.toUpperCase())))
            message = tr('راجع رقم الحساب وتطابقه مع آخر أربعة أرقام مسجلة.');
          else box.textContent = value;
        }
      }
      if (!fit(root)) message = overfull(tr);
    }
    if (drawScan) drawScan(selected?.ref);
    error.textContent = message;
    print.disabled = !!message;
    root.classList.toggle('cp-invalid',!!message);
  };
  update();
  root.querySelector('.cp-controls').addEventListener('input',update);
  d.addEventListener('close',()=>{
    if (account) account.value='';
    article.replaceChildren();
  },{once:true});
}

function chequeWordGuard(t) {
  const inset = chequeWordInset(t);
  return inset ? '<i class="cp-word-inset" aria-hidden="true" style="width:'+inset+'mm"></i>' : '';
}

export function openTemplate(ctx,value='',edit=false) {
  const {state,tr,E,field,formHTML,tf,sf,nf,df,newRef,dialog} = ctx;
  const overlay = value && state.chequeTemplates?.find(c=>c.ref===value);
  const source = value && (overlay?.template || state.banking.templates.find(t=>t.ref===value));
  if ((edit || value) && !source) return;
  const t = {...defaults,...(source?.compact==='yes' ? standardCheque : {}),...source};
  const fields = [
    {...df('date',tr('تاريخ الحركة'),edit?source.date:ctx.defaultDate('cheque_template')),min:state.start,readOnly:edit},
    {...tf('ref',tr('رقم المستند'),edit?source.ref:newRef('cheque_template')),maxLength:80,readOnly:edit},
    {...tf('name',tr('اسم البنك')+' / '+tr('اسم القالب'),t.name || ''),full:true},
  ];
  const initialUnit = t.compact==='yes' ? 'cm' : 'mm';
  const distances = dimensions(tr);
  const bounds = {};
  const measure = (key,max=200,min=0)=>{
    bounds[key] = [min,max];
    const unit = value=>chequeDistance(value,'mm',initialUnit);
    return {...nf(key,distances[key],unit(t[key]),unit(0.1),unit(min)),max:unit(max)};
  };
  const units = '<label class="field"><span>'+E(tr('وحدة القياس'))+'</span>'+
    '<select name="cp_unit" data-cp-unit><option value="mm">'+E(tr('ملليمتر'))+'</option>'+
    '<option value="cm"'+(initialUnit==='cm'?' selected':'')+'>'+E(tr('سنتيمتر'))+'</option></select></label>';
  const paper = sf('paper',tr('نوع الورق'),[['regular',tr('ورق شيكات')],['A4','A4']],t.paper);
  const sizes = '<div class="form-grid cp-sizes">'+field(paper)+units+field(measure('offsetTop',297))+
    field(measure('width',200,1))+field(measure('height',130,1))+'</div>'+
    '<input type="checkbox" hidden name="compact" value="yes"'+(t.compact==='yes'?' checked':'')+'>'+
    '<div class="cp-measures"><p class="caption">'+E(tr('المسافات من حافتي الشيك اليسرى والعليا.'))+'</p>'+
    '<button type="button" class="btn small ghost" data-cp-standard>'+E(tr('تطبيق مقاسات 20 × 9 سم'))+'</button></div>';
  const positions = (key,label,optional=false,extra='')=>{
    const on = !optional || (source ? source[key+'Left']!==undefined : key!=='account');
    return '<fieldset class="cp-positions"'+(on?'':' disabled')+'><legend>'+(optional?
      '<label><input type="checkbox" name="cp_'+key+'" data-cp-enable="'+key+'"'+(on?' checked':'')+'> '+E(label)+'</label>':
      E(label))+'</legend><div class="form-grid">'+field(measure(key+'Left'))+field(measure(key+'Top',130))+extra+'</div></fieldset>';
  };
  const editor = '<div class="cp-editor">'+
    positions('date',tr('التاريخ'))+positions('payee',tr('المستفيد من الشيك'))+
    positions('amount',tr('المبلغ'))+positions('words',tr('المبلغ بالحروف'),true,
      field(measure('wordsWidth',200,35))+field(measure('wordsSpacing',12,4)))+
    positions('signature',tr('اسم الشركة'),true)+positions('account',tr('رقم الحساب المصرفي'),true)+
    positions('crossing',tr('تسطير الشيك'),true,
      field({...tf('crossingText',tr('عبارة التسطير'),t.crossingText || tr('للمستفيد الأول فقط')),maxLength:40,full:true}))+
    '</div>'+field({...ctx.noteField(),value:edit?t.note || '':''});
  const proof = '<div class="cp-scroll" data-cp-proof></div>'+
    '<p class="bad" data-cp-error role="alert"></p>';
  const hint = source && !edit ? '<p class="callout">'+E(tr('تبقى الشيكات السابقة مرتبطة بالقالب الأصلي.'))+'</p>' : '';
  const title = edit ? tr('تعديل قالب طباعة الشيك') : source ? tr('تعديل كنسخة جديدة') : tr('قالب طباعة شيك');
  const attrs = edit ? 'data-cp-edit="1" data-version="'+E(overlay?.version || 0)+'"' : '';
  dialog(title,source?source.name:state.name,formHTML('acc-banking-template',fields,hint+sizes+editor+proof,attrs));
  const form = globalThis.document?.getElementById('acc-banking-template');
  if (!form) return;
  const drawScan = bindChequeScan(ctx,form,edit ? source.ref : '');
  const area = form.querySelector('[data-cp-proof]');
  const error = form.querySelector('[data-cp-error]');
  const controls = form.elements;
  const unit = controls.cp_unit;
  const toggles = form.querySelectorAll('[data-cp-enable]');
  let current = initialUnit;
  const applyBounds = ()=>{
    current = unit.value;
    for (const [key,[min,max]] of Object.entries(bounds)) {
      controls[key].min = chequeDistance(min,'mm',current);
      controls[key].max = chequeDistance(max,'mm',current);
      controls[key].step = chequeDistance(0.1,'mm',current);
    }
  };
  // Named checkboxes participate in draft restoration, but only enabled
  // positions are sent to the event API.
  form.addEventListener('formdata',({formData})=>{
    for (const toggle of toggles) formData.delete(toggle.name);
    formData.delete('cp_unit');
    if (unit.value==='cm') for (const key of Object.keys(distances)) {
      if (formData.has(key)) formData.set(key,chequeDistance(formData.get(key),'cm','mm'));
    }
  });
  const redraw = ()=>{
    const offset = form.elements.offsetTop;
    for (const toggle of toggles)
      toggle.closest('fieldset').disabled = !toggle.checked;
    offset.disabled = offset.closest('.field').hidden = form.elements.paper.value!=='A4';
    const layout = chequeLayout(Object.fromEntries(new FormData(form)));
    area.innerHTML = layout ? face(ctx,layout) : '';
    drawScan();
    const message = !layout ? invalid(tr) : !fit(area) ? overfull(tr) : '';
    error.textContent = message;
    form.querySelector('[type=submit]').disabled = !!(message || form.dataset.stale);
  };
  form.addEventListener('input',({target})=>{
    if (target===unit) {
      const inputs = Object.keys(distances).map(key=>controls[key]);
      const invalid = inputs.find(input=>input.willValidate && (input.validity.stepMismatch || input.validity.badInput));
      if (invalid) {
        unit.value = current;
        invalid.reportValidity();
        return;
      }
      for (const input of inputs) input.value = chequeDistance(input.value,current,unit.value);
      applyBounds();
    }
    redraw();
  });
  form.querySelector('[data-cp-standard]').addEventListener('click',()=>{
    unit.value = 'cm';
    controls.compact.checked = true;
    for (const key of Object.keys(distances)) {
      controls[key].value = key==='offsetTop' ? chequeDistance(controls[key].value,current,'cm') :
        chequeDistance(standardCheque[key],'mm','cm');
    }
    controls.crossingText.value = standardCheque.crossingText;
    for (const toggle of toggles) toggle.checked = true;
    applyBounds();
    redraw();
  });
  redraw();
  // A live refresh may restore a draft in the other unit, including its values.
  queueMicrotask(()=>{ if (form.isConnected) {applyBounds();redraw();} });
}
