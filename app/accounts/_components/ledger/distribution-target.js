import {baseCurrency,currencyPrecision,currencyStep,moneyScale} from '../../../../public/base-currency.js';
import {budgetMonths,monthAmounts} from '../../../../public/budget-period.js';
import {compatibleDistribution,periodWeights,templateWeights} from '../../../../public/monthly-distribution.js';
import {minorUnits} from '../../../../public/invoice-currency.js';

const kind='distribution-target';
const scopes=tr=>({salesPerson:tr('مندوب المبيعات'),territory:tr('المنطقة'),salesPartner:tr('شريك المبيعات')});
const targets=state=>state.professional.filter(row=>row.kind===kind && !row.deleted);
const years=state=>state.professional.filter(row=>row.kind==='fiscal-year').sort((a,b)=>b.from.localeCompare(a.from));
const quantityText=({F,E},qty)=>E(F(qty/1000,qty%1000?3:0));
const action=(op,scope)=>'acc-mdtarget-'+op+'-'+scope;
const periods=({field,sf,tr})=>field(sf('period',tr('التجميع'),[['monthly',tr('شهري')],['quarterly',tr('ربع سنوي')],
  ['half-yearly',tr('نصف سنوي')],['yearly',tr('سنوي')]],'monthly',false));

export function targetLinks({state,tr,btn},doc) {
  const records=targets(state).filter(row=>row.distribution===doc.code);
  return '<div class="actions">'+Object.entries(scopes(tr)).map(([scope,label])=>{
    const count=records.filter(row=>row.scope===scope).length;
    return btn(label+' · '+count,action('list',scope),doc.code,'small');
  }).join('')+'</div>';
}

// Allocate the indivisible units only once. Changing the presentation to
// quarterly or half-yearly must sum the same rounded monthly quantities.
export function targetPeriods(doc,year,amount,quantity,period) {
  const months=budgetMonths(year.from,year.to);
  const weights=templateWeights(doc);
  const amounts=monthAmounts(months,amount,weights);
  const quantities=monthAmounts(months,quantity,weights);
  if (!amounts || !quantities) return [];
  const sum=(values,start,end)=>values.slice(start,end).reduce((a,b)=>a+b,0);
  return periodWeights(doc,year.from,year.to,period).map(({from,to})=>{
    const start=months.indexOf(from),end=months.indexOf(to)+1;
    return {from,to,amount:sum(amounts,start,end),quantity:sum(quantities,start,end)};
  });
}

function schedule(ctx,doc,year,amount,qty,period) {
  const {tr,table,monthName,E,M}=ctx;
  const parts=targetPeriods(doc,year,amount,qty,period || 'monthly');
  return table([tr('الفترة'),tr('الكمية المستهدفة'),tr('المبلغ المستهدف')],parts.map(part=>[
    E(monthName(part.from)+(part.from===part.to?'':' – '+monthName(part.to))),
    quantityText(ctx,part.quantity),M(part.amount),
  ]),{compact:true,total:[E(tr('الإجمالي')),quantityText(ctx,qty),M(amount)]});
}

function view(ctx,doc,row) {
  const {tr,dialog,btn,state}=ctx;
  const year=years(state).find(y=>y.code===row.fiscalYear);
  dialog(scopes(tr)[row.scope]+' · '+row.name,doc.name+' · '+year.name+' · '+baseCurrency(state),
    '<div class="stax-preview" data-target-details>'+periods(ctx)+'<div data-target-preview></div></div>'+
    '<div class="form-foot">'+btn(tr('رجوع'),action('list',row.scope),doc.code,'ghost')+'</div>');
  const content=document.querySelector('#dialog [data-target-details]');
  const field=content.querySelector('select');
  const refresh=()=>{
    content.querySelector('[data-target-preview]').innerHTML=schedule(ctx,doc,year,row.amount,row.quantity,field.value);
  };
  field.addEventListener('change',refresh);
  refresh();
}

function list(ctx,doc,scope) {
  const {state,tr,dialog,btn,table,E,M,link}=ctx;
  const label=scopes(tr)[scope];
  const records=targets(state).filter(row=>row.distribution===doc.code && row.scope===scope)
    .sort((a,b)=>a.name.localeCompare(b.name) || b.fiscalYear.localeCompare(a.fiscalYear));
  const groups=new Map(state.itemGroups.map(row=>[row.code,row.name]));
  const fiscal=new Map(years(state).map(row=>[row.code,row.name]));
  const active=years(state).some(row=>!row.disabled && compatibleDistribution(doc,row));
  const create=active ? btn(tr('إضافة هدف'),action('new',scope),doc.code,'primary small','plus')
    : doc.disabled ? '<span class="caption">'+E(tr('معطّل'))+'</span>'
    : link('settings',tr('السنة المالية'),{section:'fiscal-year'},'btn small');
  const rows=records.map(row=>[
    link('customers',row.name,{csMulti:JSON.stringify({[scope]:[
      scope==='salesPartner'?row.name:row.name.split('/').map(level=>level.trim()).join(' / '),
    ]})}),
    E(fiscal.get(row.fiscalYear) || row.fiscalYear),
    E(groups.get(row.itemGroup) || row.itemGroup || tr('الكل')),quantityText(ctx,row.quantity),M(row.amount),
    '<div class="actions">'+btn(tr('عرض التفاصيل'),'acc-mdtarget-view',row.code,'small')+
      btn(tr('تعديل'),'acc-mdtarget-edit',row.code,'small')+
      btn(tr('حذف'),'acc-mdtarget-delete',row.code,'small ghost')+'</div>',
  ]);
  const body=rows.length ? table([label,tr('السنة المالية'),tr('مجموعة الأصناف'),tr('الكمية المستهدفة'),
    tr('المبلغ المستهدف')+' · '+baseCurrency(state),''],rows,{compact:true,mobileLabels:true})
    : '<p class="caption">'+E(tr('لا توجد أهداف مرتبطة بهذا التوزيع.'))+'</p>';
  dialog(tr('أهداف المبيعات')+' · '+label,doc.name,'<div class="actions">'+create+'</div>'+body);
}

function editor(ctx,doc,scope,row) {
  const {state,month,tr,dialog,field,tf,sf,nf,E,btn}=ctx;
  const names=new Set([...(state.salesOrganization ?? []).map(r=>r[scope]),
    ...targets(state).filter(r=>r.scope===scope).map(r=>r.name)].filter(Boolean));
  const templates=state.professional.filter(r=>r.kind==='distribution' && !r.deleted && !r.disabled);
  const fiscal=years(state).filter(r=>!r.disabled && (row || compatibleDistribution(doc,r)));
  const initialYear=row?.fiscalYear || fiscal.find(y=>y.from<=month && month<=y.to)?.code || fiscal[0]?.code;
  const fields=[
    {...tf('name',scopes(tr)[scope],row?.name),maxLength:120,list:'mdtarget-names'},
    sf('fiscalYear',tr('السنة المالية'),fiscal.map(y=>[y.code,y.name]),initialYear),
    {...sf('itemGroup',tr('مجموعة الأصناف'),state.itemGroups.map(g=>[g.code,g.name]),row?.itemGroup,false),emptyLabel:tr('الكل')},
    sf('distribution',tr('التوزيع الشهري'),templates.map(t=>[t.code,t.name]),doc.code),
    {...nf('quantity',tr('الكمية المستهدفة'),row?.quantity?row.quantity/1000:'','0.001'),required:false},
    {...nf('amount',tr('المبلغ المستهدف')+' · '+baseCurrency(state),row?.amount?row.amount/moneyScale(state):'',currencyStep(state)),required:false},
  ];
  dialog(row?tr('تعديل الهدف'):tr('إضافة هدف'),doc.name,
    '<form id="acc-mdtarget-save" data-code="'+E(row?.code)+'" data-version="'+(row?.version ?? 0)+'" data-scope="'+E(scope)+'">'+
    '<div class="form-grid">'+fields.map(field).join('')+'</div>'+
    '<datalist id="mdtarget-names">'+[...names].map(name=>'<option value="'+E(name)+'"></option>').join('')+'</datalist>'+
    '<section class="stax-preview">'+periods(ctx)+'<div data-target-preview aria-live="polite"></div></section>'+
    '<div class="form-error" role="alert"></div><div class="form-foot"><button type="submit" class="btn primary">'+E(tr('حفظ'))+'</button>'+
    btn(tr('رجوع'),action('list',scope),doc.code,'ghost')+'</div></form>');
  const form=document.getElementById('acc-mdtarget-save'),f=form.elements;
  const preview=form.querySelector('[data-target-preview]');
  const refresh=()=>{
    const year=fiscal.find(y=>y.code===f.fiscalYear.value);
    const available=templates.filter(t=>year && compatibleDistribution(t,year));
    const template=available.find(t=>t.code===f.distribution.value);
    for (const option of f.distribution.options)
      option.disabled=!!option.value && !available.some(t=>t.code===option.value);
    if (!template) f.distribution.value='';
    const amount=minorUnits(f.amount.value || '0',currencyPrecision(state));
    const qty=minorUnits(f.quantity.value || '0',3);
    const missing=!amount && !qty;
    f.amount.setCustomValidity(missing?tr('أدخل الكمية المستهدفة أو المبلغ المستهدف.'):'');
    if (!template || !year || amount==null || qty==null || missing) {
      preview.textContent=missing?tr('أدخل الكمية المستهدفة أو المبلغ المستهدف.'):'';
      return;
    }
    preview.innerHTML=schedule(ctx,template,year,amount,qty,f.period.value);
  };
  form.templateVersion=()=>templates.find(t=>t.code===f.distribution.value)?.version;
  for (const event of ['input','change','draft-restored']) form.addEventListener(event,refresh);
  refresh();
}

export function open(ctx,id,value) {
  const {state,tr,E,dialog,btn}=ctx;
  const [, ,op,scope]=id.split('-');
  const row=targets(state).find(r=>r.code===value);
  const key=op==='list' || op==='new'?value:row?.distribution;
  const doc=state.professional.find(r=>r.kind==='distribution' && !r.deleted && r.code===key);
  if (!doc) return;
  if (op==='list') return list(ctx,doc,scope);
  if (op==='new') return editor(ctx,doc,scope);
  if (op==='view' && row) return view(ctx,doc,row);
  if (op==='edit' && row) return editor(ctx,doc,row.scope,row);
  if (op==='delete' && row) dialog(tr('حذف الهدف'),row.name+' · '+row.fiscalYear,
    '<form id="acc-mdtarget-delete" data-code="'+E(row.code)+'" data-version="'+row.version+'">'+
    '<p>'+E(tr('هل تريد حذف هدف المبيعات؟'))+'</p><div class="form-error" role="alert"></div>'+
    '<div class="form-foot"><button class="btn danger" type="submit">'+E(tr('حذف'))+'</button>'+
    btn(tr('رجوع'),action('list',row.scope),doc.code,'ghost')+'</div></form>');
}

export function payload(form,raw) {
  const {code,version,scope}=form.dataset;
  const values=form.id==='acc-mdtarget-delete'?{action:'delete'}:{
    action:'save',scope,name:raw.name,fiscalYear:raw.fiscalYear,itemGroup:raw.itemGroup,
    distribution:raw.distribution,distributionVersion:form.templateVersion(),amount:raw.amount,quantity:raw.quantity,
  };
  return ['accounting/professional',{kind,code,version:Number(version),values}];
}
