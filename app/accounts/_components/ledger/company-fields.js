import { postingCenterOptions } from '../../../../public/center-options.js';
import {baseCurrencies,baseCurrency,currencyPrecision,moneyScale} from '../../../../public/base-currency.js';
import {companyAccountLabels,companyAccountOptions} from '../../../../public/company-accounts.js';
import {companyLinks,companyWarehouses,countries,abbreviation} from '../../../../public/company-settings.js';

export function companyTabs(tr) {
  return {profile:tr('بيانات الشركة'),branches:tr('الفروع'),accounts:tr('الحسابات'),closing:tr('إقفال الحسابات'),
    trade:tr('البيع والشراء'),stock:tr('المخزون'),dashboard:tr('لوحة القيادة')};
}
const names=type=>new Intl.DisplayNames(globalThis.document?.documentElement.lang || 'ar',{type});
export const countryName=id=>names('region').of(id);
const yesNo=tr=>[['no',tr('لا')],['yes',tr('نعم')]];
const flag=(name,label,value=false)=>({name,label,flag:true,value:value?'yes':'no'});
const text=(name,label,value,maxLength=160)=>({name,label,value,maxLength,required:false});
const pick=(name,label,options,value)=>({name,label,value,options,required:false});
const textarea=(...args)=>({...text(...args),type:'textarea',full:true});
const sources=(state,type)=>state.setup.filter(e=>!e.isGroup && e.type===type && !e.voided).map(e=>[e.ref,e.name+' · '+e.ref]);
const warehouses=state=>state.locations.filter(e=>!e.disabled && !e.isGroup).map(e=>[e.code,e.name+' · '+e.code]);
const contact=(tr,row)=>[
  text('phone',tr('الهاتف'),row.phone,30),{...text('email',tr('البريد الإلكتروني'),row.email),type:'email'},
  textarea('address',tr('العنوان'),row.address,300),
];

export function companyFields({state,tr},tab,row,editing=false) {
  const currency=baseCurrency(state);
  const links=companyLinks(state);
  const labels=companyAccountLabels(tr);
  const accounts=section=>labels.filter(r=>r[2]===section).map(([key,label])=>
    pick(key,label,companyAccountOptions(state,key),row[key]));
  const center=(key,label,value=row[key])=>{
    const options=postingCenterOptions(state);
    return pick(key,label,options,editing && !options.some(([ref])=>ref===value)?'':value);
  };
  const role=[['owner',tr('المالك')],['accountant',tr('المحاسب')]];
  const amount=(key,label)=>({...text(key,label,((row[key] || 0)/moneyScale(state)).toFixed(currencyPrecision(state))),
    type:'number',min:0,step:(1/moneyScale(state)).toFixed(currencyPrecision(state))});
  const check=(key,label,defaultValue=false)=>flag(key,label,row[key] ?? defaultValue);
  const sets=[];
  const section=(title,...fields)=>sets.push({title,fields});
  const date=(name,label)=>({...text(name,label,row[name]),type:'date'});
  if (tab==='profile') {
    const code=names('currency'),region=names('region');
    const choices=editing && !state.currencyLocked?baseCurrencies:[currency];
    const regions=editing?countries:[row.country || 'SA'];
    section(tr('الهوية القانونية'),
      {...text('name',tr('الاسم القانوني'),row.name || state.name),required:true},
      {...text('abbr',tr('اختصار الشركة'),row.abbr || abbreviation(state.name),12),required:true,readOnly:!!row.abbr},
      {...pick('country',tr('الدولة'),regions.map(id=>[id,region.of(id)]),row.country || 'SA'),required:true},
      {...pick('currency',tr('العملة الأساسية'),choices.map(id=>[id,id+' · '+code.of(id)+' · '+(1).toFixed(currencyPrecision(id))]),currency),
        required:true,disabled:!!state.currencyLocked,
        help:state.currencyLocked?tr('العملة ثابتة لوجود حركات أو مبالغ مسجلة أو تقارير مؤرشفة.'):
          tr('اختر العملة قبل تسجيل المبالغ. يوضح المثال دقة كل عملة. تتطلب الفوترة الإلكترونية السعودية دفاتر بعملة SAR.')},
      {...text('reportingCurrency',tr('عملة التقارير'),currency),disabled:true},
      text('domain',tr('مجال النشاط'),row.domain,100),text('registration',tr('السجل التجاري'),row.registration,50),
      text('taxId',tr('الرقم الضريبي'),row.taxId,32),
      date('dateOfEstablishment',tr('تاريخ الإنشاء')),date('dateOfIncorporation',tr('تاريخ التأسيس القانوني')),
      date('dateOfCommencement',tr('تاريخ بدء النشاط')),text('defaultHolidayList',tr('قائمة العطلات'),row.defaultHolidayList,120));
    section(tr('العنوان والاتصال'),...contact(tr,row),text('fax',tr('الفاكس'),row.fax,30),
      {...text('website',tr('الموقع الإلكتروني'),row.website,254),type:'url'});
    section(tr('بيانات التسجيل والطباعة'),textarea('description',tr('وصف الشركة'),row.description,1500),
      textarea('registrationDetails',tr('تفاصيل التسجيل'),row.registrationDetails,2000),
      textarea('defaultLetterHead',tr('ترويسة المستندات'),row.defaultLetterHead,500),
      textarea('defaultLetterHeadReport',tr('ترويسة التقارير'),row.defaultLetterHeadReport,500));
  } else if (tab==='accounts') {
    section(tr('الحسابات الافتراضية'),...accounts('accounts'),
      center('costCenter',tr('مركز التكلفة'),links.costCenter),
      pick('defaultFinanceBook',tr('الدفتر المالي'),sources(state,'finance_book'),links.defaultFinanceBook));
    section(tr('الأرباح والخسائر من الصرف'),...accounts('exchange'),
      check('autoExchangeRateRevaluation',tr('إعادة تقييم العملات تلقائيًا')),
      pick('autoErrFrequency',tr('دورية التقييم'),[['Daily',tr('يومي')],['Weekly',tr('أسبوعي')],['Monthly',tr('شهري')]],row.autoErrFrequency || 'Monthly'),
      check('submitErrJv',tr('اعتماد قيد إعادة التقييم تلقائيًا')));
    section(tr('التقريب والتأجيل'),...accounts('round'),center('roundOffCostCenter',tr('مركز تكلفة التقريب')),...accounts('deferred'));
    section(tr('الدفعات المقدمة'),check('bookAdvancePaymentsInSeparatePartyAccount',tr('حسابات مستقلة للدفعات المقدمة')),
      ...accounts('advances'),pick('reconciliationTakesEffectOn',tr('تسري المطابقة في'),
        [['Advance Payment Date',tr('تاريخ الدفعة المقدمة')],['Oldest Of Invoice Or Advance',tr('أسبق تاريخ للفاتورة أو الدفعة')],
          ['Reconciliation Date',tr('تاريخ المطابقة')]],row.reconciliationTakesEffectOn || 'Oldest Of Invoice Or Advance'));
    section(tr('الأصول الثابتة'),...accounts('assets'),center('depreciationCostCenter',tr('مركز تكلفة الإهلاك')),
      text('seriesForDepreciationEntry',tr('بادئة قيود الإهلاك'),row.seriesForDepreciationEntry,24));
    section(tr('الميزانية'),{...pick('exceptionRole',tr('صلاحية تجاوز الميزانية'),role,links.exceptionRole),emptyLabel:tr('بدون استثناء')});
  } else if (tab==='closing') {
    section(tr('تجميد الحسابات'),{...date('frozenThrough',tr('تجميد القيود حتى')),min:'2000-01-01',max:'2099-12-31'},
      {...pick('frozenRole',tr('الدور المسموح له بتجاوز التجميد'),role,row.frozenRole),emptyLabel:tr('بدون استثناء')});
  } else if (tab==='trade') {
    const terms=sources(state,'payment_term');
    section(tr('المبيعات'),amount('monthlySalesTarget',tr('هدف المبيعات الشهري')),amount('creditLimit',tr('حد الائتمان')),
      text('defaultSalesContact',tr('مسؤول المبيعات'),row.defaultSalesContact),
      pick('saleTerm',tr('شرط سداد المبيعات'),terms,links.saleTerm),
      textarea('defaultSellingTerms',tr('شروط وأحكام البيع'),row.defaultSellingTerms,500));
    section(tr('المشتريات'),pick('purchaseTerm',tr('شرط سداد المشتريات'),terms,links.purchaseTerm),
      textarea('defaultBuyingTerms',tr('شروط وأحكام الشراء'),row.defaultBuyingTerms,500),...accounts('purchase'));
  } else if (tab==='stock') {
    section(tr('تقييم المخزون'),
      {...pick('valuationMethod',tr('طريقة التقييم'),[['Moving Average',tr('المتوسط المتحرك')],['FIFO',tr('الوارد أولًا يصرف أولًا')+' · FIFO'],
        ['LIFO',tr('الوارد أخيرًا يصرف أولًا')+' · LIFO'],['Standard Cost',tr('التكلفة المعيارية')]],
        row.valuationMethod || 'Moving Average'),required:true,disabled:!!state.valuationLocked},
      flag('enablePerpetualInventory',tr('الجرد المستمر'),!state.accountingSettings?.periodicFrom),
      {...date('periodicFrom',tr('بداية الجرد الدوري للمواد')),min:state.start,value:state.accountingSettings?.periodicFrom || ''},
      check('enableItemWiseInventoryAccount',tr('حساب المخزون لكل صنف')),
      check('enableProvisionalAccountingForNonStockItems',tr('المحاسبة المؤقتة للأصناف غير المخزنية')),
      check('enableStockDeliveredButNotBilled',tr('تتبع المخزون المسلّم دون فاتورة')),
      check('disableSdbnbInSr',tr('استثناء مرتجعات المبيعات')));
    section(tr('حسابات المخزون'),...accounts('stock'));
    const titles=[tr('المستودع الافتراضي'),tr('مستودع العينات'),tr('مستودع البضاعة بالطريق'),tr('مستودع مرتجعات البيع'),
      tr('مستودع العمل تحت التنفيذ'),tr('مستودع الإنتاج التام'),tr('مستودع الخردة')];
    section(tr('المستودعات'),...companyWarehouses.map((key,i)=>pick(key,titles[i],warehouses(state),row[key])));
  }
  for (const {fields} of sets) for (const spec of fields) {
    if (spec.flag) spec.options=yesNo(tr);
    if (spec.options && spec.value && !spec.options.some(([key])=>key===spec.value)) spec.options.push([spec.value,spec.value]);
  }
  return sets;
}

export function branchFields({tr,state},branch={},primary=false) {
  return [{...text('code',tr('رمز الفرع'),branch.code,50),required:true,readOnly:!!branch.code},
    {...text('name',tr('اسم الفرع'),branch.name),required:true},
    pick('center',tr('مركز التكلفة'),postingCenterOptions(state),branch.center),
    pick('warehouse',tr('المستودع'),warehouses(state),branch.warehouse),...contact(tr,branch),
    pick('primary',tr('الفرع الافتراضي'),yesNo(tr),primary?'yes':'no'),
    pick('disabled',tr('معطّل'),yesNo(tr),branch.disabled?'yes':'no')];
}
