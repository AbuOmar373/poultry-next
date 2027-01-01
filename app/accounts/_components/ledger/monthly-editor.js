import { baseCurrency, currencyPrecision, currencyStep } from '../../../../public/base-currency.js';
import { budgetMonths, monthAmounts } from '../../../../public/budget-period.js';
import { minorUnits } from '../../../../public/invoice-currency.js';
import { distributionLinks, percentageText, templateWeights, validTotal } from '../../../../public/monthly-distribution.js';

const full=100_000_000;
const equal=Math.round(full/12);
const number=value=>(value || '0').replace(/^\./,'0.').replace(/\.$/,'');
const calendar=budgetMonths('2000-01','2000-12');

export function editor(ctx,doc={}) {
  const {state,field,tf,sf,nf,I,monthName,tr,E,dialog}=ctx;
  const years=(state.professional ?? []).filter(y=>y.kind==='fiscal-year' && !y.deleted &&
    (!y.disabled || (doc.code && y.code===doc.fiscalYear))).sort((a,b)=>b.from.localeCompare(a.from));
  const options=years.map(y=>[y.code,y.name+' · '+monthName(y.from)+' – '+monthName(y.to)]);
  const linked=!!doc.code && distributionLinks(state,doc.code).length>0;
  const title=doc.code ? tr('التوزيع الشهري')+' · '+doc.code : tr('قالب توزيع جديد');
  const settings=field({...tf('name',tr('اسم التوزيع'),doc.name),readOnly:!!doc.code})+
    field({...tf('code',tr('الرمز'),doc.code,false,doc.code?'':tr('اتركه فارغًا للترقيم التلقائي.')),
      readOnly:!!doc.code,maxLength:50})+
    field({...sf('fiscalYear',tr('السنة المالية'),options,doc.fiscalYear,false),emptyLabel:tr('جميع السنوات المالية'),
      disabled:linked})+
    (doc.code ? field(sf('disabled',tr('الحالة'),[['no',tr('نشط')],['yes',tr('معطّل')]],doc.disabled?'yes':'no')) : '');
  const preview=field({...nf('preview',tr('مبلغ المعاينة')+' · '+baseCurrency(state),'12000',currencyStep(state)),required:false});
  const button=(action,label)=>'<button type="button" class="btn small" data-md-op="'+action+'">'+E(label)+'</button>';
  const weights=doc.percentages || doc.weights ? templateWeights(doc) : calendar.map(()=>equal);
  const grid=calendar.map((month,i)=>{
    // Percentages follow calendar months even when a fiscal year spans two years.
    const label=monthName(month).replace(/\p{Nd}+/gu,'').trim();
    return '<div class="md-month">'+field({...nf('percent'+i,label+' (%)',percentageText(weights[i]),'0.000001'),
      required:false,max:100,inputMode:'decimal'})+'<output for="f-percent'+i+' f-preview" data-md-value="'+i+'"></output></div>';
  }).join('');
  dialog(title,state.name,'<form id="acc-pbudget-distribution" class="stax-form md-editor" data-version="'+(doc.version || 0)+'">'+
    '<div class="md-settings">'+settings+'</div><div class="md-head"><div><h3>'+E(tr('نسب التوزيع'))+'</h3>'+
    '<div class="actions">'+button('equal',tr('التوزيع بالتساوي'))+button('balance',tr('إكمال النسبة المتبقية'))+
    button('clear',tr('تصفير النسب'))+'</div></div>'+preview+'</div><div class="md-months">'+grid+'</div>'+
    '<div data-md-total role="status"></div><p class="caption" data-md-note></p>'+
    '<div class="form-error" role="alert"></div><div class="form-foot">'+
    '<button type="submit" class="btn primary">'+I('check')+E(tr('حفظ'))+'</button>'+
    '<button type="button" class="btn ghost" data-action="close-dialog">'+E(tr('رجوع'))+'</button></div></form>');
  bindEditor(ctx,document.getElementById('acc-pbudget-distribution'),years);
}

function bindEditor({state,E,tr,M},form,years) {
  const f=form.elements;
  const fields=calendar.map((_,i)=>f['percent'+i]);
  const outputs=form.querySelectorAll('[data-md-value]');
  const total=form.querySelector('[data-md-total]');
  const note=form.querySelector('[data-md-note]');
  const balance=form.querySelector('[data-md-op=balance]');
  const invalid=tr('أدخل قيمة صحيحة.');
  const sumError=tr('يجب أن يكون مجموع نسب التوزيع 100٪.');
  const parse=el=>minorUnits(number(el.value),6);
  function refresh() {
    const weights=fields.map(parse);
    const sum=weights.reduce((s,n)=>s+(n ?? 0),0);
    const bad=weights.map((n,i)=>n===null || n>full || fields[i].validity.badInput);
    const valid=!bad.includes(true) && validTotal(sum);
    fields.forEach((el,i)=>el.setCustomValidity(bad[i]?invalid:i===11 && !validTotal(sum)?sumError:''));
    balance.disabled=valid || bad.slice(0,11).includes(true) || sum-(weights[11] ?? 0)>full;
    const amount=minorUnits(number(f.preview.value),currencyPrecision(state));
    f.preview.setCustomValidity(amount===null?invalid:'');
    const year=years.find(y=>y.code===f.fiscalYear.value);
    const months=year?budgetMonths(year.from,year.to):calendar;
    const amounts=valid && amount!==null ? monthAmounts(months,amount,weights) : null;
    const byMonth=new Map(months.map((m,i)=>[Number(m.slice(5))-1,amounts?.[i]]));
    outputs.forEach((out,i)=>{out.innerHTML=M(byMonth.get(i));});
    const diff=sum>full?tr('الزيادة'):tr('المتبقي');
    total.classList.toggle('bad',!valid);
    total.innerHTML='<strong>'+E(tr('مجموع النسب'))+' <bdi>'+(valid?'100':percentageText(sum))+'% / 100%</bdi></strong>'+
      (valid?M(amounts?amount:null):bad.includes(true)?E(invalid):
        '<span>'+E(diff)+' <bdi>'+percentageText(Math.abs(full-sum))+'%</bdi></span>');
    note.textContent=months.length<12 ? tr('تُحسب المعاينة بحسب أوزان أشهر السنة المالية المختارة فقط.') :
      tr('يعرض مبلغ المعاينة حصة كل شهر دون تغيير الميزانيات المحفوظة.');
  }
  form.addEventListener('click',event=>{
    const button=event.target.closest('[data-md-op]');
    if (!button) return;
    const op=button.dataset.mdOp;
    if (op==='balance') {
      const prior=fields.slice(0,11).reduce((s,el)=>s+parse(el),0);
      fields[11].value=percentageText(full-prior);
    } else {
      for (const el of fields) el.value=op==='equal'?percentageText(equal):'0';
    }
    const changed=fields[op==='balance'?11:0];
    changed.dispatchEvent(new Event('input',{bubbles:true}));
    changed.select();
  });
  form.addEventListener('input',refresh);
  form.addEventListener('change',refresh);
  form.addEventListener('draft-restored',refresh);
  refresh();
}

export function payload(form,raw) {
  const {name,code,fiscalYear=form.elements.fiscalYear.value,disabled}=raw;
  return ['accounting/professional',{kind:'distribution',code,version:Number(form.dataset.version),values:{
    action:'save',name,fiscalYear,disabled:disabled==='yes',percentages:calendar.map((_,i)=>number(raw['percent'+i])),
  }}];
}
