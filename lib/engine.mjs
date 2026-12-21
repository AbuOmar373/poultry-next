import { factorScale, scaledFactor, stockFormulaQuantity } from '../public/conversion-factors.js';
import { decimalRatio, stockByRatio } from '../public/conversion-ratios.js';
import { formulaNeedsRounding } from '../public/conversion-formulas.js';

// All monetary postings are integer halalas. Quantities of materials are in thousandths.
// BigInt is used for multiplication/division, so rounding never depends on binary floats.
export const ACCOUNTS = {
 '111':['البنك والصندوق','asset'], '112':['العملاء','asset'],
 '121':['مخزون الأعلاف','asset'],'122':['مخزون الأدوية','asset'],'123':['مخزون التعبئة','asset'],'125':['مخزون مواد أخرى','asset'],'124':['مخزون البيض','asset'],
 '130':['مشروعات تحت التنفيذ','asset'],'131':['الأرض','asset'],'132':['الحظائر والمباني','asset'],'133':['المعدات','asset'],
 '134':['السيارات','asset'],'135':['أصول ثابتة أخرى','asset'],'139':['مجمع إهلاك الأصول','asset'],
 '141':['قطيع تحت التربية','asset'],'142':['قطيع منتج','asset'],'149':['مجمع تحميل القطيع','asset'],
 '211':['الموردون','liability'],'212':['أجور مستحقة','liability'],'301':['رأس المال','equity'],'302':['حقوق ملكية افتتاحية','equity'],'303':['مسحوبات المالك','equity'],
 '401':['مبيعات البيض','income'],'402':['إيراد السماد','income'],'403':['حصيلة استبعاد القطيع','income'],'404':['زيادة جرد مواد','income'],
 '405':['مبيعات الأصناف','income'],
 '501':['تكاليف إنتاج مجمعة','asset'],'511':['تكلفة مبيعات البيض','expense'],'512':['تلف البيض بعد التخزين','expense'],'513':['الإدارة والتوزيع','expense'],
 '514':['صافي تكلفة القطيع المستبعد','expense'],'515':['تلف وفروق جرد مواد','expense'],'516':['إهلاك غير موزع','expense'],'517':['تكلفة إنتاج غير موزعة','expense'],
 '518':['تكلفة مبيعات الأصناف','expense']
};
export const TYPES={capital:'تمويل المالك',draw:'مسحوبات المالك',asset:'شراء أصل / إنشاء',asset_add:'إضافة تكلفة إنشاء',asset_ready:'اعتماد جاهزية أصل',asset_edit:'تعديل أصل',flock:'استلام قطيع',ready:'بدء الإنتاج',mortality:'نفوق في التربية',daily:'إنتاج يومي ونفوق',purchase:'شراء مواد',consume:'استهلاك فعلي',transfer:'نقل مخزني',waste:'تلف مواد',adjust:'جرد مادة',egg_waste:'تلف بيض مخزن',expense:'استحقاق مصروف',sale:'فاتورة بيع',dispose:'استبعاد كامل القطيع',pay:'سداد مستحق',receive:'قبض فاتورة',open_cash:'افتتاح النقدية',open_stock:'افتتاح مادة',open_flock:'افتتاح قطيع',open_egg:'افتتاح بيض',open_asset:'افتتاح أصل',open_due:'افتتاح ذمة'};
const P={open_cash:0,open_stock:0,open_flock:0,open_asset:0,open_due:0,open_egg:1,capital:2,asset:3,asset_add:4,asset_ready:5,asset_edit:5.5,flock:6,ready:7,purchase:8,transfer:9,consume:10,waste:11,adjust:12,expense:13,mortality:14,daily:15,egg_waste:16,sale:17,dispose:18,receive:19,pay:20,draw:21};
export const STOCK={feed:'121',medicine:'122',packing:'123',other:'125'};
export const FIXED={land:'131',building:'132',equipment:'133',vehicle:'134',other:'135'};
const DAY=86400000;
const MICRO=1000000n;
const MAX=1_000_000_000_000;
// Keep validation structured until the API renders it for the requesting user.
// Dynamic references and names are values, never translation keys.
export const interpolate = (text, values) =>
  values ? text.replace(/\{(\w+)\}/g, (_, key) => values[key]) : text;

export class FarmError extends Error {
  constructor(template, values) {
    super(interpolate(template, values));
    this.template = template;
    this.values = values;
    this.context = '';
  }
  at(event) {
    this.context = event.ref + ' (' + event.date + '): ';
    this.message = this.context + this.message;
    return this;
  }
}
export class AssetConflict extends FarmError {
  constructor() {
    super('تغيّرت بيانات الأصل. افتح آخر نسخة منه وأعد التعديل.');
  }
}
export function fail(message, values){throw new FarmError(message, values)}
export function txt(x,label,max=160,optional=false){if(typeof x!=='string') {if(optional && x==null)return '';fail('أدخل {label}',{label})} const s=x.trim();if((!s&&!optional)||s.length>max)fail('راجع {label}',{label});return s}
export function code(x,label='الرمز'){const s=txt(x,label,50);if(!/^(?:[\p{L}\p{N}]\p{M}*|[_-])+$/u.test(s))fail('{label}: استخدم حروفًا وأرقامًا وشرطة فقط',{label});return s}
export function date(x,label='التاريخ'){const s=txt(x,label,10);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||s<'2000-01-01'||s>'2099-12-31'||!Number.isFinite(Date.parse(s+'T00:00:00Z'))||new Date(s+'T00:00:00Z').toISOString().slice(0,10)!==s)fail('راجع {label}',{label});return s}
export const dayNo=d=>Date.parse(d+'T00:00:00Z')/DAY;
export const fromDay=n=>new Date(n*DAY).toISOString().slice(0,10);
export const nextDay=d=>fromDay(dayNo(d)+1);
export const prevDay=d=>fromDay(dayNo(d)-1);
export function addMonths(d,n){const [y,m,k]=d.split('-').map(Number);const first=new Date(Date.UTC(y,m-1+n,1));const last=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();return new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(k,last))).toISOString().slice(0,10)}
export function monthEnd(m){if(typeof m!=='string'||!/^\d{4}-\d{2}$/.test(m))fail('الشهر غير صالح');date(m+'-01');return prevDay(addMonths(m+'-01',1))}
export function today(){return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Riyadh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())}
export function scale(x,d,label,allowZero=true,limit=MAX){if(typeof x==='number'&&Number.isFinite(x))x=String(x);if(typeof x!=='string')fail('أدخل {label}',{label});const s=x.trim();if(!/^\d+(?:\.\d+)?$/.test(s))fail('راجع {label} (رقم موجب بدون فواصل)',{label});const [a,b='']=s.split('.');if(b.length>d)fail('{label}: الحد الأقصى {d} منازل عشرية',{label,d});const v=BigInt(a)*10n**BigInt(d)+BigInt(b.padEnd(d,'0')||'0');if(v>BigInt(limit)||(!allowZero&&v===0n))fail('راجع قيمة {label}',{label});return Number(v)}
export const money=(x,l='المبلغ',z=true)=>scale(x,2,l,z);
export const quantity=(x,l='الكمية',z=true)=>scale(x,3,l,z);
export const integer=(x,l='العدد',z=true)=>scale(x,0,l,z);
export function divRound(a,b){a=BigInt(a);b=BigInt(b);if(b<=0n||a<0n)fail('قسمة غير صالحة');const r=(a+b/2n)/b;if(r>BigInt(Number.MAX_SAFE_INTEGER))fail('القيمة تتجاوز حدود الحساب');return Number(r)}
const mulDiv=(a,b,c)=>divRound(BigInt(a)*BigInt(b),BigInt(c));
const unitAmount=(q,p)=>mulDiv(q,p,100000);
const rate=(x)=>scale(x,4,'سعر الوحدة');
const min=(a,b)=>a<b?a:b, max=(a,b)=>a>b?a:b;
const sum=a=>a.reduce((s,v)=>s+v,0);
const freshCosts=()=>({feed:0,medicine:0,packing:0,other:0,wages:0,services:0,depreciation:0,flockLoad:0});
const freshRow=(f,m)=>({flock:f.code,barn:f.barn,month:m,openingQty:f.eggQty,openingValue:f.eggValue,collected:0,rejected:0,produced:0,sold:0,waste:0,feedQty:0,birdDays:0,daysRecorded:0,expectedDays:0,missingDaily:[],missingFeed:[],costs:freshCosts(),sales:0,manure:0,admin:0,cogs:0,loss:0,disposalSales:0,disposalCost:0,unallocated:0,productionCost:0,unitCost:null,avgCost:null,closingQty:f.eggQty,closingValue:f.eggValue,birds:f.count,result:0});
const byRef=(m,k,label)=>{const v=m.get(k);if(!v)fail('{label} غير موجود: {key}',{label,key:k});return v};
const safeAdd=(a,b)=>{const v=a+b;if(!Number.isSafeInteger(v))fail('تجاوز حد الدقة الحسابية');return v};
const eSort=(a,b)=>a.date.localeCompare(b.date)||(P[a.type]-P[b.type])||((a.seq??0)-(b.seq??0))||a.ref.localeCompare(b.ref);

function assetAllocation(raw, event) {
  const scope = raw.allocationScope;
  if (scope === undefined || scope === 'single') {
    if (raw.allocations !== undefined) fail('تخصيص الأصل غير صالح.');
    // Preserve the serialized shape of previous single-house events on retry.
    event.barn = code(raw.barn, 'الحظيرة');
    if (scope !== undefined) event.allocationScope = scope;
    return;
  }
  if (!['farm', 'multiple'].includes(scope) || (raw.barn !== undefined && raw.barn !== ''))
    fail('تخصيص الأصل غير صالح.');
  event.allocationScope = scope;
  // The store snapshots the farm's houses before saving the event.
  if (scope === 'farm' && raw.allocations === undefined) {
    event.allocations = undefined;
    return;
  }
  if (!Array.isArray(raw.allocations) || raw.allocations.length < (scope === 'farm' ? 1 : 2)) {
    if (scope === 'farm') fail('يجب توزيع أصل المزرعة بالتساوي على جميع الحظائر.');
    fail('اختر حظيرتين على الأقل لتوزيع الأصل.');
  }
  const seen = new Set();
  let total = 0;
  event.allocations = raw.allocations.map((entry) => {
    const barn = code(entry?.barn, 'الحظيرة');
    if (seen.has(barn)) fail('لا يمكن تكرار الحظيرة في توزيع الأصل.');
    seen.add(barn);
    const weight = entry.weight;
    if (scope === 'farm' && weight !== 1) fail('يجب توزيع أصل المزرعة بالتساوي على جميع الحظائر.');
    if (!Number.isSafeInteger(weight) || weight <= 0 || weight > 10000)
      fail('أدخل نسبة موجبة لكل حظيرة بحيث يكون المجموع 100%.');
    total += weight;
    return { barn, weight };
  });
  if (total !== event.allocations.length && total !== 10000)
    fail('أدخل نسبة موجبة لكل حظيرة بحيث يكون المجموع 100%.');
}

export function normalizeEvent(raw){if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('عملية غير صالحة');const type=txt(raw.type,'نوع الحركة',30);if(!Object.hasOwn(TYPES,type))fail('نوع حركة غير مدعوم');const e={type,date:date(raw.date),ref:txt(raw.ref,'رقم المستند',80),note:txt(raw.note??'','الملاحظة',500,true)};
 const s=(k,l=k,optional=false)=>{e[k]=txt(raw[k]??'',l,160,optional)};
 const c=(k,l=k)=>{e[k]=code(raw[k],l)};
 const d=(k,l=k)=>{e[k]=date(raw[k],l)};
 const n=(k,parser,l=k,z=true,def)=>{const v=raw[k]??def;if(v===undefined)fail('أدخل {label}',{label:l});parser(v,l,z);e[k]=String(v)};
 const flag=k=>{const v=raw[k]??'no';if(!['yes','no'].includes(v))fail('اختيار غير صالح');e[k]=v};
 const category=k=>{s(k,'نوع الأصل');if(!Object.hasOwn(FIXED,e[k]))fail('نوع الأصل غير صالح')};
 switch(type){
 case 'capital':case 'draw':case 'open_cash': n('amount',money,'المبلغ',false);break;
 case 'asset': c('code','رمز الأصل');s('name','وصف الأصل');category('category');assetAllocation(raw,e);s('party','المورد');n('amount',money,'التكلفة',false);n('residual',money,'القيمة المتبقية',true,'0');n('lifeMonths',integer,'العمر بالشهور',true,'0');flag('readyNow');break;
 case 'asset_add':c('asset','الأصل');s('party','المورد');n('amount',money,'التكلفة',false);break;
 case 'asset_ready':c('asset','الأصل');break;
 case 'asset_edit':
  c('asset','الأصل');
  e.previousRef=txt(raw.previousRef,'رقم المستند',80);
  if (raw.name !== undefined) s('name','وصف الأصل');
  if (raw.category !== undefined) category('category');
  if (raw.amount !== undefined) n('amount',money,'التكلفة',false);
  if (raw.residual !== undefined) n('residual',money,'القيمة المتبقية');
  if (raw.lifeMonths !== undefined) n('lifeMonths',integer,'العمر بالشهور');
  if (raw.barn !== undefined || raw.allocationScope !== undefined || raw.allocations !== undefined)
   assetAllocation(raw,e);
  if (raw.refreshFarm === true) {
   if (e.allocationScope !== 'farm') fail('تخصيص الأصل غير صالح.');
   e.refreshFarm = true;
  }
  break;
 case 'flock':c('code','رمز القطيع');c('barn','الحظيرة');n('count',integer,'عدد الصيصان',false);n('price',scaleRate,'سعر الصوص');n('freight',money,'النقل',true,'0');s('party','المورد');break;
 case 'ready':c('flock','القطيع');d('lastDay','آخر يوم إنتاج مقدر');n('residual',money,'قيمة الاستبعاد',true,'0');break;
 case 'mortality':c('flock','القطيع');n('count',integer,'عدد النافق',false);if(!e.note)fail('أدخل سبب النفوق');break;
 case 'daily':c('flock','القطيع');for(const [k,l] of [['collected','المجمع'],['rejected','المرفوض'],['dead','النفوق'],['waste','التالف بعد التخزين']])n(k,integer,l,true);break;
 case 'purchase':c('item','الصنف');c('location','المستودع');n('qty',quantity,'الكمية',false);n('price',scaleRate,'سعر الوحدة');n('freight',money,'النقل',true,'0');s('party','المورد');break;
 case 'consume':c('item','الصنف');c('location','المستودع');c('flock','القطيع');n('qty',quantity,'الكمية',true);if(quantity(e.qty)===0&&!e.note)fail('أدخل سبب الاستهلاك الصفري');break;
 case 'transfer':c('item','الصنف');c('location','المصدر');c('to','الوجهة');n('qty',quantity,'الكمية',false);if(e.location===e.to)fail('اختر موقعين مختلفين');break;
 case 'waste':c('item','الصنف');c('location','المستودع');n('qty',quantity,'التالف',false);if(!e.note)fail('أدخل سبب التلف');break;
 case 'adjust':c('item','الصنف');c('location','المستودع');n('qty',quantity,'العدد الفعلي');n('price',scaleRate,'تكلفة الوحدة عند عدم وجود رصيد',true,'0');if(!e.note)fail('أدخل سبب فرق الجرد');break;
 case 'egg_waste':c('flock','القطيع');n('qty',integer,'البيض التالف',false);if(!e.note)fail('أدخل سبب التلف');break;
 case 'expense':s('category','بند المصروف');s('party','المستحق');s('flock','القطيع',true);flag('admin');flag('wages');n('amount',money,'المبلغ',false);if(e.admin==='no'&&!e.flock)fail('حدد القطيع المستفيد');break;
 case 'sale':
  if (raw.product === 'item') {
   c('item','الصنف'); c('location','المستودع'); s('party','العميل'); s('product','نوع البيع');
   n('qty',quantity,'الكمية',false); n('price',scaleRate,'سعر الوحدة');
  } else {
   c('flock','القطيع');s('party','العميل');s('product','نوع البيع');if(!['eggs','manure'].includes(e.product))fail('نوع البيع غير صالح');n('qty',integer,'عدد الوحدات',false);n('price',scaleRate,'سعر الوحدة');n('pack',integer,'عدد البيض في العبوة',false,'1');
  }
  break;
 case 'dispose':c('flock','القطيع');s('party','العميل',true);n('amount',money,'إجمالي حصيلة البيع');if(money(e.amount)>0&&!e.party)fail('حدد العميل');if(!e.note)fail('أدخل سبب الاستبعاد');break;
 case 'pay':case 'receive':s('invoice','مرجع الفاتورة');n('amount',money,'المبلغ',false);break;
 case 'open_stock':c('item','الصنف');c('location','المستودع');n('qty',quantity,'الكمية',false);n('amount',money,'القيمة');break;
 case 'open_due':s('party','الطرف');s('direction','نوع الذمة');if(!['ar','ap','wages'].includes(e.direction))fail('نوع الذمة غير صالح');n('amount',money,'القيمة',false);break;
 case 'open_asset':c('code','رمز الأصل');s('name','وصف الأصل');category('category');assetAllocation(raw,e);n('amount',money,'التكلفة الأصلية',false);n('accumulated',money,'مجمع الإهلاك');n('residual',money,'القيمة المتبقية');n('lifeMonths',integer,'العمر المتبقي بالشهور');break;
 case 'open_flock':c('code','رمز القطيع');c('barn','الحظيرة');n('count',integer,'الطيور',false);n('amount',money,'تكلفة القطيع');n('accumulated',money,'مجمع التحميل',true,'0');flag('producing');n('residual',money,'قيمة الاستبعاد',true,'0');if(e.producing==='yes')d('lastDay','آخر يوم إنتاج مقدر');break;
 case 'open_egg':c('flock','القطيع');n('qty',integer,'عدد البيض',false);n('amount',money,'قيمة المخزون');break;
 }
 if (e.item && raw.uom !== undefined && raw.uom !== '') e.uom = txt(raw.uom, 'الوحدة', 30);
 const eggEntry = ['daily','open_egg','egg_waste'].includes(type);
 if (eggEntry && raw.eggPack !== undefined) {
  const pack = integer(raw.eggPack, 'عدد البيض في العبوة', false);
  if (pack > 1) e.eggPack = String(pack);
 }
 if ((eggEntry || (type === 'sale' && e.product === 'eggs')) && raw.eggUom !== undefined && raw.eggUom !== '')
  e.eggUom = txt(raw.eggUom, 'الوحدة', 30);
 if(raw.seq!==undefined)e.seq=integer(raw.seq,'التسلسل');return e;
}
function scaleRate(x,l,z){return scale(x,4,l,z)}

// A factor in billionths can exceed Number.MAX_SAFE_INTEGER, even for a
// small stock movement. Keep both the snapshot check and product exact.
const factorValue = (value) => scaledFactor(value) ??
 fail('أدخل معاملًا أكبر من صفر وحتى مليار، بتسع منازل عشرية كحد أقصى.');
function baseQuantity(entered, factor, ratio) {
 if (ratio !== undefined) {
  if (decimalRatio(ratio) !== factor) fail('كمية المخزون لا تطابق معامل التحويل.');
  const amount = stockByRatio(BigInt(quantity(entered)), ratio);
  if (!amount) fail('الكمية المحوّلة غير صالحة للمخزون. راجع الكمية والوحدة ودقة التحويل.');
  return String(amount.result / 1000);
 }
 const product = BigInt(quantity(entered)) * factorValue(factor);
 if (product % factorScale) fail('يجب أن تكون الكمية بالوحدة الأساسية بثلاث منازل عشرية على الأكثر.');
 const stock = product / factorScale;
 if (stock > BigInt(MAX)) fail('كمية كبيرة');
 const digits = String(stock).padStart(4, '0');
 return (digits.slice(0, -3) + '.' + digits.slice(-3)).replace(/\.?0+$/, '');
}

function snapshotFormula(event, formula) {
 const stockQty = stockFormulaQuantity(formula, event.qty, event.type === 'adjust');
 if (stockQty === undefined)
  fail('الكمية المحوّلة غير صالحة للمخزون. راجع الكمية والوحدة ودقة التحويل.');
 event.formula = formula;
 event.stockQty = stockQty;
}

// The server resolves the conversion inside the transaction. A submitted
// expectation can detect stale previews but never selects the calculation.
export function snapshotStock(event, item, expectedFactor, conversion, expectedFormula, expectedRatio) {
 const rule = event.uom ? conversion ?? item.uoms?.find((row) => row.unit === event.uom) : { factor: '1' };
 if (!rule) fail('وحدة القياس غير متاحة لهذا الصنف. اختر الوحدة من جديد.');
 const { formula, factor, ratio } = typeof rule === 'string' ? { factor: rule } : rule;
 if ((expectedFormula !== undefined && expectedFormula !== formula) ||
     (expectedRatio !== undefined && expectedRatio !== ratio) ||
     (expectedFactor !== undefined && (formula || factorValue(expectedFactor) !== factorValue(factor))))
  fail('تغيّر معامل التحويل. اختر الوحدة من جديد.');
 if (formula) snapshotFormula(event, formula);
 else {
  event.factor = String(factor);
  if (ratio) event.ratio = ratio;
  event.stockQty = baseQuantity(event.qty, factor, ratio);
 }
 if (item.wholeUnit && !wholeStock(event))
  fail('يجب أن تكون الكمية بالوحدة الأساسية عددًا صحيحًا.');
}

export function wholeStock(event) {
 if (quantity(event.stockQty) % 1000) return false;
 if (event.formula) return !formulaNeedsRounding(event.formula, event.qty);
 return !event.ratio || !stockByRatio(BigInt(quantity(event.qty)), event.ratio)?.rounded;
}

function eggCount(entered, pack = '1') {
 const count = integer(entered) * integer(pack, 'عدد البيض في العبوة', false);
 if (!Number.isSafeInteger(count) || count > MAX) fail('كمية كبيرة');
 return count;
}

export function compute(data,month,t=interpolate){
 const end=monthEnd(month), start=date(data.start,'بداية التسجيل');if(end<start)fail('الشهر قبل بداية التسجيل');
 const endN=dayNo(end);if(endN-dayNo(start)>36526)fail('الفترة طويلة جدًا');
 const barns=new Map(data.barns.map(x=>[x.code,x])), items=new Map(data.items.map(x=>[x.code,{...x,qty:0,value:0,locations:Object.fromEntries(data.locations.map(l=>[l.code,0]))}])), locations=new Map(data.locations.map(x=>[x.code,x]));
 const events=data.events.filter(e=>!e.voided&&e.date<=end).map(raw => {
  const e = normalizeEvent(raw);
  if (e.item && raw.stockQty !== undefined) {
   // Replaying a stored transaction never consults today's UOM table.
   if (e.uom && raw.formula !== undefined) snapshotFormula(e, raw.formula);
   else {
    e.factor = e.uom ? raw.factor : '1';
    if (raw.ratio !== undefined) e.ratio = raw.ratio;
    e.stockQty = baseQuantity(e.qty, e.factor, e.ratio);
   }
   if (quantity(e.stockQty) !== quantity(raw.stockQty)) fail('كمية المخزون لا تطابق معامل التحويل.');
  } else if (e.uom) snapshotStock(e, byRef(items, e.item, 'الصنف'));
  return e;
 });
 // Keep the historical order of construction and activation. Only documents
 // from an asset's first edit on a given day follow that edit in entry order.
 const firstEdit = new Map(), revisionOrder = new Map();
 const assetDay = e => e.date + ':' + e.asset;
 events.forEach((e, index) => {
  if (e.type !== 'asset_edit') return;
  const key = assetDay(e);
  firstEdit.set(key, Math.min(firstEdit.get(key) ?? Infinity, e.seq ?? index));
 });
 if (firstEdit.size) events.forEach((e, index) => {
  if (!e.asset) return;
  const order = e.seq ?? index;
  if (order >= firstEdit.get(assetDay(e))) revisionOrder.set(e, order);
 });
 events.sort((a,b) => {
  if (a.date === b.date && (revisionOrder.has(a) || revisionOrder.has(b))) {
   const priority = e => revisionOrder.has(e) ? P.asset_edit : P[e.type];
   return priority(a) - priority(b) || revisionOrder.get(a) - revisionOrder.get(b);
  }
  return eSort(a,b);
 });
 const refs=new Set();for(const e of events){if(e.date<start)fail('تاريخ العملية قبل بداية التسجيل: {ref}',{ref:e.ref});if(refs.has(e.ref))fail('رقم مستند مكرر: {ref}',{ref:e.ref});refs.add(e.ref);if(e.type.startsWith('open_')&&e.date!==start)fail('الأرصدة الافتتاحية في تاريخ البداية فقط')}
 const balances=Object.fromEntries(Object.keys(ACCOUNTS).map(k=>[k,0]));
 const flocks=new Map(),assets=new Map(), invoices=new Map(), journal=[], materialMoves=[], dailyRecords=[], records=[], reports=[], warnings=[];
 const purchaseRefs = new Map(), revisions = new Map();
 const depRaw=new Map(), depRounded=new Map();let cursor=0;
 let rows=new Map(), m='', finish='', from='', farmIncome=0, farmExpense=0, itemSales=0, itemCogs=0, currentCashStart=0;
 function j(d,ref,desc,lines,flock=''){
  lines=lines.filter(l=>l[1]||l[2]);if(!lines.length)return;
  let dr=0,cr=0;for(const [a,b,c] of lines){if(!Object.hasOwn(ACCOUNTS,a)||!Number.isSafeInteger(b)||!Number.isSafeInteger(c)||b<0||c<0||(b&&c))fail('قيد غير صالح {ref}',{ref});dr=safeAdd(dr,b);cr=safeAdd(cr,c)}if(dr!==cr)fail('قيد غير متوازن {ref}',{ref});
  for(const [a,b,c] of lines)balances[a]=safeAdd(balances[a],b-c);
  journal.push({date:d,ref,desc,flock,lines:lines.map(([account,debit,credit])=>({account,debit,credit}))});
 }
 function pair(d,r,t,a,b,v,f=''){if(v)j(d,r,t,[[a,v,0],[b,0,v]],f)}
 function row(f){let r=rows.get(f.code);if(!r){r=freshRow(f,m);rows.set(f.code,r)}return r}
 function invoice(e,v,account,party,side){if(v===0)return;invoices.set(e.ref,{ref:e.ref,date:e.date,party,side,account,total:v,paid:0,balance:v})}
 function vendor(e,v,a,party=e.party,liab='211',f=''){pair(e.date,e.ref,t(TYPES[e.type]),a,liab,v,f);invoice(e,v,liab,party,'ap')}
 function customer(e,v,a,party=e.party,f=''){pair(e.date,e.ref,t(TYPES[e.type]),'112',a,v,f);invoice(e,v,'112',party,'ar')}
 function flock(e,active=false){const f=byRef(flocks,e.flock,'القطيع');if(active&&f.disposed)fail('القطيع مستبعد: {code}',{code:f.code});return f}
 function phase(f,d){if(d<f.start||(f.disposed&&d>f.disposed))fail('التاريخ خارج دورة القطيع {code}',{code:f.code});return f.ready&&d>=f.ready?'production':'rearing'}
 function cost(f,d,ref,desc,category,value,credit){const p=phase(f,d);if(p==='rearing'){f.rear=safeAdd(f.rear,value);f.rearParts[category]=safeAdd(f.rearParts[category]??0,value);pair(d,ref,desc,'141',credit,value,f.code)}else{const r=row(f);r.costs[category]=safeAdd(r.costs[category]??0,value);pair(d,ref,desc,'501',credit,value,f.code)}}
 function inventory(e){const i=byRef(items,e.item,'الصنف');byRef(locations,e.location,'المستودع');return i}
 function remove(i,loc,q){if(q>i.locations[loc])fail('رصيد {item} في الموقع {loc} غير كافٍ',{item:i.name,loc,mode:data.mode,itemCode:i.code});const v=q===0?0:q===i.qty?i.value:mulDiv(i.value,q,i.qty);i.qty-=q;i.locations[loc]-=q;i.value-=v;return v}
 function add(i,loc,q,v){i.qty=safeAdd(i.qty,q);i.locations[loc]=safeAdd(i.locations[loc],q);i.value=safeAdd(i.value,v)}
 function movement(e,i,q,v) {
  materialMoves.push({
   date:e.date, ref:e.ref, type:e.type, item:i.code, location:e.location, to:e.to ?? '', flock:e.flock ?? '',
   enteredQty:e.qty, uom:e.uom, ...(e.formula ? {formula:e.formula} : {factor:e.factor ?? '1'}), stockQty:e.stockQty ?? e.qty,
   ...(e.ratio ? {ratio:e.ratio} : {}),
   qty:q, value:v, balance:i.qty, balanceValue:i.value,
  });
 }
 function eggsOut(f,q){if(q>f.eggQty)fail('البيض المتاح لا يكفي في القطيع {code}',{code:f.code});f.eggQty-=q}
 function newFlock(e,opening=false){byRef(barns,e.barn,'الحظيرة');if(flocks.has(e.code))fail('رمز قطيع مكرر');for(const f of flocks.values())if(f.barn===e.barn&&(!f.disposed||f.disposed>=e.date))fail('توجد دورة قطيع نشطة في الحظيرة؛ أنهِ الدورة السابقة أولًا');const count=integer(e.count,'عدد الطيور',false);const f={code:e.code,barn:e.barn,start:e.date,count,initialCount:count,ready:null,lastDay:null,residual:0,rear:0,rearParts:{chicks:0,...freshCosts()},gross:0,loaded:0,loadBase:0,loadStart:null,loadOpening:0,disposed:null,eggQty:0,eggValue:0,readyCount:null};flocks.set(e.code,f);row(f);return f}
 function validateAsset(category, cost, residual, lifeMonths, accumulated) {
  if (lifeMonths > 1200) fail('العمر الأقصى للأصل 1200 شهر');
  if (accumulated + residual > cost) fail('المجمع والقيمة المتبقية يتجاوزان التكلفة');
  if (category === 'land' && (lifeMonths || accumulated || residual !== cost))
   fail('الأرض: العمر والمجمع صفر والمتبقي يساوي التكلفة');
  if (category !== 'land' && cost > accumulated + residual && !lifeMonths) fail('حدد العمر المتبقي للأصل');
 }
 function assignment(e, prior) {
  const allocationScope = e.allocationScope ?? 'single';
  // Saved farm events always carry their own snapshot. Previews can omit it.
  const assigned = allocationScope === 'single'
   ? [{ barn: e.barn, weight: 1 }]
   : e.allocations ?? (prior?.allocationScope === 'farm' && !e.refreshFarm
      ? prior.allocations : data.barns.map(({ code }) => ({ barn: code, weight: 1 })));
  if (!assigned.length) fail('يجب توزيع أصل المزرعة بالتساوي على جميع الحظائر.');
  for (const { barn } of assigned) byRef(barns, barn, 'الحظيرة');
  return { allocationScope, assigned };
 }
 function assignHouses(a, { allocationScope, assigned }) {
  // A house keeps its own posted amounts, even if removed and added again.
  const previous = new Map([...a.allocations, ...a.priorAllocations].map(x => [x.barn, x]));
  a.allocationScope = allocationScope;
  if (allocationScope === 'single') a.barn = assigned[0].barn;
  else delete a.barn;
  a.allocations = assigned.map(({ barn, weight }) => {
   const existing = previous.get(barn);
   previous.delete(barn);
   return { barn, weight, periodDepreciation: existing?.periodDepreciation ?? 0, accumulated: existing?.accumulated ?? 0 };
  });
  a.priorAllocations = [...previous.values()].filter(x => x.accumulated > 0)
   .map(({ barn, accumulated, periodDepreciation }) => ({ barn, accumulated, periodDepreciation }));
 }
 function setVersion(a,e) {
  a.versionRef = e.ref;
  a.versionDate = e.date;
 }
 function newAsset(e, opening = false) {
  if (assets.has(e.code)) fail('رمز أصل مكرر');
  const cost = money(e.amount), residual = money(e.residual), lifeMonths = integer(e.lifeMonths, 'العمر');
  const accumulated = opening ? money(e.accumulated) : 0;
  validateAsset(e.category, cost, residual, lifeMonths, accumulated);
  const a = {
   code: e.code, name: e.name, category: e.category, allocations: [], priorAllocations: [],
   cost, residual, accumulated, openingAccumulated: accumulated, lifeMonths, ready: null, end: null,
  };
  assignHouses(a, assignment(e));
  setVersion(a,e);
  if (!opening) purchaseRefs.set(a, e.ref);
  assets.set(a.code, a);
  return a;
 }
 function editAsset(a, e) {
  if (a.versionRef !== e.previousRef) throw new AssetConflict();
  const category = e.category ?? a.category;
  const cost = e.amount === undefined ? a.cost : money(e.amount);
  const residual = e.residual === undefined ? a.residual : money(e.residual);
  const lifeMonths = e.lifeMonths === undefined ? a.lifeMonths : integer(e.lifeMonths);
  const delta = cost - a.cost;
  const financial = delta !== 0 || residual !== a.residual || lifeMonths !== a.lifeMonths;
  const next = e.allocationScope || e.barn ? assignment(e, a) : null;
  const changed = next && (next.allocationScope !== a.allocationScope ||
   next.assigned.length !== a.allocations.length || next.assigned.some(({ barn, weight }, i) =>
    barn !== a.allocations[i].barn || weight !== a.allocations[i].weight));

  // Post up to (but excluding) the effective day with the old settings.
  // Renames must not restart rounding or change anyone's share.
  if (financial || changed) depreciation(a, prevDay(e.date));
  validateAsset(category, cost, residual, lifeMonths, a.accumulated);
  const end = a.ready && addMonths(a.ready, lifeMonths);
  if (category === 'land' && !a.ready) fail('اعتمد جاهزية الأصل قبل تحويله إلى أرض.');
  if (financial && end && end <= e.date && cost > residual + a.accumulated)
   fail('مدّد عمر الأصل لتوزيع الرصيد المتبقي بعد تاريخ التعديل.');

  const before = a.ready ? FIXED[a.category] : '130', after = a.ready ? FIXED[category] : '130';
  const description = t(TYPES[e.type]);
  if (before !== after) pair(e.date, e.ref, description, after, before, a.cost);
  if (delta) {
   // The initial invoice bears the correction. Later construction invoices
   // and payments remain separate. Opening balances use opening equity.
   const invoice = invoices.get(purchaseRefs.get(a));
   if (invoice) {
    if (invoice.total + delta <= 0 || invoice.balance + delta < 0)
     fail('لا يمكن تخفيض التكلفة بما يتجاوز رصيد فاتورة الشراء أو يلغيها.');
    invoice.total = safeAdd(invoice.total, delta);
    invoice.balance = safeAdd(invoice.balance, delta);
   }
   const offset = invoice ? '211' : '302';
   pair(e.date, e.ref, description, delta > 0 ? after : offset, delta > 0 ? offset : after, Math.abs(delta));
  }
  if (changed) assignHouses(a, next);
  if (financial || changed) {
   const prior = revisions.get(a);
   // A transfer alone keeps the original depreciation curve. Financial
   // changes spread only the remaining book value over the remaining days.
   revisions.set(a, {
    start: e.date,
    scheduleStart: financial ? e.date : prior?.scheduleStart,
    scheduleOpening: financial ? a.accumulated : prior?.scheduleOpening ?? a.openingAccumulated,
    allocationOpening: a.accumulated,
    baseline: new Map(a.allocations.map(x => [x.barn, x.accumulated])),
   });
  }
  Object.assign(a, { name: e.name ?? a.name, category, cost, residual, lifeMonths, end });
  setVersion(a,e);
  return Math.abs(delta);
 }
 function activate(a,d){
  if (a.ready) fail('الأصل جاهز مسبقًا');
  if (a.residual > a.cost) fail('المتبقي يتجاوز تكلفة الأصل');
  if (revisions.has(a)) validateAsset(a.category, a.cost, a.residual, a.lifeMonths, a.accumulated);
  a.ready = d;
  a.end = addMonths(d, a.lifeMonths);
 }
 function apply(e){const q=()=>quantity(e.stockQty ?? e.qty), amt=()=>money(e.amount);let value=0,detail='';
  switch(e.type){
   case 'open_cash':case 'capital':value=amt();pair(e.date,e.ref,t(TYPES[e.type]),'111',e.type==='capital'?'301':'302',value);break;
   case 'draw':value=amt();pair(e.date,e.ref,t(TYPES[e.type]),'303','111',value);break;
   case 'asset': {const a=newAsset(e);if(e.readyNow==='yes'||a.category==='land')activate(a,e.date);value=a.cost;vendor(e,value,a.ready?FIXED[a.category]:'130');detail=a.name;break}
   case 'asset_add':{const a=byRef(assets,e.asset,'الأصل');if(a.ready)fail('لا تضاف تكاليف إنشاء لأصل جاهز');value=amt();a.cost=safeAdd(a.cost,value);setVersion(a,e);vendor(e,value,'130');detail=a.name;break}
   case 'asset_ready':{const a=byRef(assets,e.asset,'الأصل');activate(a,e.date);setVersion(a,e);value=a.cost;pair(e.date,e.ref,t(TYPES[e.type]),FIXED[a.category],'130',value);detail=a.name;break}
   case 'asset_edit':{const a=byRef(assets,e.asset,'الأصل');value=editAsset(a,e);detail=a.name;break}
   case 'open_asset':{const a=newAsset(e,true);activate(a,e.date);value=a.cost;j(e.date,e.ref,t(TYPES[e.type]),[[FIXED[a.category],a.cost,0],['139',0,a.accumulated],['302',0,a.cost-a.accumulated]]);detail=a.name;break}
   case 'flock':{const f=newFlock(e);value=unitAmount(f.count*1000,rate(e.price))+money(e.freight);f.rear=value;f.rearParts.chicks=value;vendor(e,value,'141',e.party,'211',f.code);detail=f.code;break}
   case 'open_flock':{const f=newFlock(e,true);value=amt();const loaded=money(e.accumulated),res=money(e.residual);if(e.producing==='yes'){if(e.lastDay<e.date||loaded+res>value)fail('رصيد أو مدة القطيع الافتتاحي غير صالح');f.ready=e.date;f.lastDay=e.lastDay;f.residual=res;f.gross=value;f.loaded=loaded;f.loadOpening=loaded;f.loadBase=value-loaded-res;f.loadStart=e.date;f.readyCount=null;j(e.date,e.ref,t(TYPES[e.type]),[['142',value,0],['149',0,loaded],['302',0,value-loaded]],f.code)}else{if(loaded||res)fail('قطيع التربية الافتتاحي لا يحتوي مجمع تحميل أو استبعاد');f.rear=value;f.rearParts.opening=value;pair(e.date,e.ref,t(TYPES[e.type]),'141','302',value,f.code)}detail=f.code;break}
   case 'ready':{const f=flock(e,true);if(f.ready)fail('القطيع جاهز مسبقًا');if(e.lastDay<e.date||!f.count)fail('تاريخ النهاية أو عدد الطيور غير صالح');f.ready=e.date;f.lastDay=e.lastDay;f.residual=money(e.residual);f.readyCount=f.count;f.loadStart=e.date;detail=f.code;break}
   case 'mortality':{const f=flock(e,true);if(phase(f,e.date)!=='rearing')fail('نفوق مرحلة الإنتاج يسجل في اليومية');const n=integer(e.count);if(n>f.count)fail('النفوق يتجاوز الطيور');f.count-=n;detail=f.code+' · '+t('{count} طائر',{count:n});break}
   case 'purchase':{const i=inventory(e);value=safeAdd(unitAmount(quantity(e.qty),rate(e.price)),money(e.freight));add(i,e.location,q(),value);vendor(e,value,STOCK[i.group]);movement(e,i,q(),value);detail=i.name;break}
   case 'open_stock':{const i=inventory(e);value=amt();add(i,e.location,q(),value);pair(e.date,e.ref,t(TYPES[e.type]),STOCK[i.group],'302',value);movement(e,i,q(),value);detail=i.name;break}
   case 'consume':{const i=inventory(e),f=flock(e,true);value=remove(i,e.location,q());cost(f,e.date,e.ref,t(TYPES[e.type])+' · '+i.name,i.group,value,STOCK[i.group]);if(i.group==='feed'&&phase(f,e.date)==='production'){const r=row(f);r.feedQty+=q();f.feedDates??=new Set();f.feedDates.add(e.date)}movement(e,i,-q(),-value);detail=i.name+' · '+f.code;break}
   case 'transfer':{const i=inventory(e);byRef(locations,e.to,'الموقع');if(q()>i.locations[e.location])fail('رصيد الموقع لا يكفي للنقل');i.locations[e.location]-=q();i.locations[e.to]+=q();movement(e,i,q(),0);detail=i.name+' · '+e.location+t(' ← ')+e.to;break}
   case 'waste':{const i=inventory(e);value=remove(i,e.location,q());pair(e.date,e.ref,t(TYPES[e.type]),'515',STOCK[i.group],value);farmExpense+=value;movement(e,i,-q(),-value);detail=i.name;break}
   case 'adjust':{const i=inventory(e);const delta=q()-i.locations[e.location];if(delta<0){value=remove(i,e.location,-delta);pair(e.date,e.ref,t(TYPES[e.type]),'515',STOCK[i.group],value);farmExpense+=value;movement(e,i,delta,-value)}else if(delta>0){if(i.qty===0&&rate(e.price)===0)fail('حدد تكلفة موثقة للزيادة عند عدم وجود رصيد');value=i.qty?mulDiv(i.value,delta,i.qty):unitAmount(quantity(e.qty),rate(e.price));add(i,e.location,delta,value);pair(e.date,e.ref,t(TYPES[e.type]),STOCK[i.group],'404',value);farmIncome+=value;movement(e,i,delta,value)}detail=i.name;break}
   case 'expense':{const f=e.flock?flock(e,e.admin!=='yes'):null;value=amt();const liab=e.wages==='yes'?'212':'211';if(e.admin==='yes'){pair(e.date,e.ref,t(TYPES[e.type]),'513',liab,value,f?.code??'');if(f)row(f).admin+=value;else farmExpense+=value}else cost(f,e.date,e.ref,t(TYPES[e.type])+' · '+e.category,e.wages==='yes'?'wages':'services',value,liab);invoice(e,value,liab,e.party,'ap');detail=e.category;break}
   case 'open_egg':{const f=flock(e);value=amt();const count=eggCount(e.qty,e.eggPack);if(!f.ready)fail('مخزون افتتاحي للبيض يتطلب قطيعًا منتجًا');f.eggQty+=count;f.eggValue+=value;const r=row(f);r.openingQty+=count;r.openingValue+=value;pair(e.date,e.ref,t(TYPES[e.type]),'124','302',value,f.code);detail=f.code;break}
   case 'daily':{const f=flock(e,true);if(phase(f,e.date)!=='production')fail('القطيع لم يبدأ الإنتاج');f.dailyDates??=new Set();if(f.dailyDates.has(e.date))fail('يوجد سجل يومي لهذا القطيع والتاريخ');f.dailyDates.add(e.date);const c=eggCount(e.collected,e.eggPack),reject=integer(e.rejected),dead=integer(e.dead),w=integer(e.waste);if(reject>c||dead>f.count||(!f.count&&c))fail('راجع المجمع والمرفوض والنفوق');const r=row(f);const good=c-reject;r.collected+=c;r.rejected+=reject;r.produced+=good;r.birdDays+=f.count;r.daysRecorded++;f.eggQty+=good;eggsOut(f,w);r.waste+=w;dailyRecords.push({date:e.date,ref:e.ref,flock:f.code,birds:f.count,collected:c,rejected:reject,good,dead,waste:w,endBirds:f.count-dead});f.count-=dead;detail=f.code+' · '+t('{count} بيضة',{count:good});break}
   case 'egg_waste':{const f=flock(e);const n=eggCount(e.qty,e.eggPack);eggsOut(f,n);row(f).waste+=n;detail=f.code;break}
   case 'sale': {
    if (e.product === 'item') {
     const i = inventory(e);
     const cost = remove(i, e.location, q());
     value = unitAmount(quantity(e.qty), rate(e.price));
     customer(e, value, '405');
     pair(e.date, e.ref, t('تكلفة مبيعات الأصناف'), '518', STOCK[i.group], cost);
     movement(e, i, -q(), -cost);
     itemSales = safeAdd(itemSales, value);
     itemCogs = safeAdd(itemCogs, cost);
     farmIncome = safeAdd(farmIncome, value);
     farmExpense = safeAdd(farmExpense, cost);
     detail = i.name + ' · ' + e.party;
     break;
    }
    const f=flock(e),r=row(f);value=unitAmount(integer(e.qty)*1000,rate(e.price));if(e.product==='eggs'){const n=integer(e.qty)*integer(e.pack);if(!Number.isSafeInteger(n))fail('كمية كبيرة');eggsOut(f,n);r.sold+=n;r.sales+=value;customer(e,value,'401',e.party,f.code)}else{r.manure+=value;customer(e,value,'402',e.party,f.code)}detail=f.code+' · '+e.party;break}
   case 'dispose':{const f=flock(e,true);if(!f.ready)fail('استبعاد قطيع تحت التربية يحتاج معالجة خاصة خارج هذه النسخة');f.disposed=e.date;f.disposedCount=f.count;f.count=0;value=amt();row(f).disposalSales+=value;customer(e,value,'403',e.party,f.code);detail=f.code;break}
   case 'open_due':{value=amt();const a=e.direction==='ar'?'112':e.direction==='ap'?'211':'212';if(e.direction==='ar'){pair(e.date,e.ref,t(TYPES[e.type]),a,'302',value);invoice(e,value,a,e.party,'ar')}else{pair(e.date,e.ref,t(TYPES[e.type]),'302',a,value);invoice(e,value,a,e.party,'ap')}detail=e.party;break}
   case 'pay':case 'receive':{const inv=byRef(invoices,e.invoice,'الفاتورة');if((e.type==='pay'&&inv.side!=='ap')||(e.type==='receive'&&inv.side!=='ar'))fail('نوع السند لا يطابق الفاتورة');value=amt();if(value>inv.balance)fail('المبلغ يتجاوز رصيد الفاتورة');inv.paid+=value;inv.balance-=value;if(e.type==='pay')pair(e.date,e.ref,t(TYPES[e.type]),inv.account,'111',value);else pair(e.date,e.ref,t(TYPES[e.type]),'111',inv.account,value);detail=inv.party+' · '+e.invoice;break}
  }
  if(balances['111']<0)fail('رصيد النقدية غير كافٍ — راجع التمويل أو تاريخ السداد');records.push({date:e.date,ref:e.ref,type:e.type,detail,value,flock:e.flock??(e.type==='flock'||e.type==='open_flock'?e.code:''),note:e.note});
 }
 function depreciation(onlyAsset = null, through = finish) {
  if (through < from) return;
  const selected = onlyAsset ? [onlyAsset] : [...assets.values()];
  // Within a month the receiving flock or production stage can only change at
  // these boundaries. A disposal day still belongs to the outgoing flock.
  const byBarn = new Map(), changes = new Set();
  for (const f of flocks.values()) {
   if (f.disposed && f.disposed < from) continue;
   if (!byBarn.has(f.barn)) byBarn.set(f.barn, []);
   byBarn.get(f.barn).push(f);
   for (const d of [f.start, f.ready, f.disposed && nextDay(f.disposed)]) {
    if (d && d > from && d <= through) changes.add(prevDay(d));
   }
  }
  const boundaries = [...changes].sort();
  const occupant = (barn, d) => byBarn.get(barn)?.find(f => f.start <= d && (!f.disposed || d <= f.disposed));
  const groups = new Map();
  function group(barn, d) {
   const f = occupant(barn, d);
   const key = f ? f.code + '|' + phase(f, d) : 'idle|' + barn;
   if (!groups.has(key)) groups.set(key, { f, raw: new Map(), posted: 0 });
   const g = groups.get(key);
   g.last = d;
   return g;
  }
  function record(a, share, amount) {
   a.accumulated = safeAdd(a.accumulated, amount);
   share.periodDepreciation += amount;
   share.accumulated += amount;
  }
  // Split the cumulative target, then post only the change in each house's
  // balance. The remaining amount decreases in lockstep with the remaining
  // weights, so every halala is posted once, even across partial periods.
  function distribute(a, target, d, revision) {
   const shares = a.allocations;
   const equal = shares.every(x => x.weight === shares[0].weight);
   let remaining = target, weights = sum(shares.map(x => x.weight));
   let houses = shares.length;
   for (const share of shares) {
    const due = equal
     ? Number((BigInt(remaining) + BigInt(houses - 1)) / BigInt(houses))
     : mulDiv(remaining, share.weight, weights);
    const amount = due - (share.accumulated - (revision?.baseline.get(share.barn) ?? 0));
    if (amount) {
     record(a, share, amount);
     const g = group(share.barn, d);
     g.posted = safeAdd(g.posted, amount);
    }
    remaining -= due;
    weights -= share.weight;
    houses--;
   }
  }

  for (const a of selected) {
   const revision = revisions.get(a);
   const opening = revision?.scheduleOpening ?? a.openingAccumulated;
   const base = a.cost - a.residual - opening;
   if (!a.ready || a.category === 'land' || !a.lifeMonths || !base) continue;
   const origin = max(a.ready, revision?.scheduleStart ?? a.ready);
   const lo = max(max(from, origin), revision?.start ?? origin), hi = min(through, prevDay(a.end));
   if (hi < lo) continue;
   const duration = dayNo(a.end) - dayNo(origin);
   if (duration <= 0) fail('عمر الأصل غير صالح');
   const dailyRaw = (BigInt(base) * MICRO + BigInt(duration) / 2n) / BigInt(duration);
   let first = lo;
   for (const d of [...boundaries, hi]) {
    if (d < first || d > hi) continue;
    if (a.allocationScope === 'single' && !revision) {
     // Preserve the cumulative group rounding of existing single-house assets.
     const g = group(a.barn, d);
     const raw = dailyRaw * BigInt(dayNo(d) - dayNo(first) + 1);
     g.raw.set(a, (g.raw.get(a) ?? 0n) + raw);
    } else {
     const elapsed = dayNo(d) - dayNo(origin) + 1;
     const target = opening + mulDiv(base, elapsed, duration) - (revision?.allocationOpening ?? opening);
     distribute(a, Math.max(0, target), d, revision);
    }
    first = nextDay(d);
   }
  }
  for (const [key, g] of groups) {
   let total = 0n;
   for (const raw of g.raw.values()) total += raw;
   const cumulative = (depRaw.get(key) ?? 0n) + total;
   depRaw.set(key, cumulative);
   const target = divRound(cumulative, MICRO);
   let left = target - (depRounded.get(key) ?? 0), remaining = total;
   depRounded.set(key, target);
   for (const [a, raw] of g.raw) {
    const due = remaining === raw ? left : divRound(BigInt(left) * raw, remaining);
    const amount = Math.min(due, a.cost - a.residual - a.accumulated);
    record(a, a.allocations[0], amount);
    g.posted = safeAdd(g.posted, amount);
    left -= amount;
    remaining -= raw;
   }
   const ref = onlyAsset ? 'DEP-' + through + '-' + onlyAsset.code + '-' + key : 'DEP-' + m + '-' + key;
   if (g.f) cost(g.f, g.last, ref, t('إهلاك الفترة'), 'depreciation', g.posted, '139');
   else {
    pair(through, ref, t('إهلاك أصل دون قطيع'), '516', '139', g.posted);
    farmExpense += g.posted;
   }
  }
  // Shared targets already reach the exact depreciable amount at end of life.
  for (const a of selected) {
   if (revisions.has(a) || a.allocationScope !== 'single' || !a.ready || a.category === 'land' || !a.lifeMonths) continue;
   const d = prevDay(a.end), rem = a.cost - a.residual - a.accumulated;
   if (d < from || d > through || rem <= 0) continue;
   const f = occupant(a.barn, d);
   record(a, a.allocations[0], rem);
   if (f) cost(f, d, 'DEP-END-' + a.code, t('تسوية آخر العمر'), 'depreciation', rem, '139');
   else {
    pair(d, 'DEP-END-' + a.code, t('تسوية آخر العمر'), '516', '139', rem);
    farmExpense += rem;
   }
  }
 }
 for(let first=start.slice(0,7)+'-01';first<=end;first=addMonths(first,1)){
  m=first.slice(0,7);from=max(first,start);finish=monthEnd(m);rows=new Map();farmExpense=0;farmIncome=0;itemSales=0;itemCogs=0;currentCashStart=balances['111'];const js=journal.length;
  for(const f of flocks.values())row(f);
  for (const a of assets.values()) {
   for (const share of a.allocations) share.periodDepreciation = 0;
   for (const share of a.priorAllocations) share.periodDepreciation = 0;
  }
  while(cursor<events.length&&events[cursor].date<=finish){const e=events[cursor++];try{apply(e)}catch(err){throw err instanceof FarmError ? err.at(e) : err}}
  depreciation();
  for(const f of flocks.values()){
   const r=row(f);
   if(f.ready&&f.loadStart===f.ready&&f.gross===0&&f.ready>=from&&f.ready<=finish&&f.rear>=0){if(f.residual>f.rear)fail('قيمة الاستبعاد تتجاوز تكلفة التهيئة للقطيع {code}',{code:f.code});f.gross=f.rear;f.loadBase=f.gross-f.residual;pair(f.ready,'READY-COST-'+f.code,t('نقل تكلفة التهيئة'),'142','141',f.rear,f.code);f.rear=0}
   if(f.ready&&f.ready<=finish){const lo=max(from,f.ready),hi=min(finish,f.disposed??finish);if(hi>=lo){for(let k=dayNo(lo);k<=dayNo(hi);k++){const d=fromDay(k);r.expectedDays++;if(!f.dailyDates?.has(d))r.missingDaily.push(d);if(!f.feedDates?.has(d))r.missingFeed.push(d)}
    const thru=min(hi,f.lastDay),duration=dayNo(f.lastDay)-dayNo(f.loadStart)+1,elapsed=Math.max(0,dayNo(thru)-dayNo(f.loadStart)+1);const target=f.loadOpening+mulDiv(f.loadBase,Math.min(elapsed,duration),duration);const load=target-f.loaded;if(load<0)fail('تحميل القطيع غير صالح');f.loaded+=load;r.costs.flockLoad+=load;pair(finish,'LOAD-'+m+'-'+f.code,t('تحميل تكلفة التهيئة'),'501','149',load,f.code)}
    if(f.disposed===null&&f.count===0)warnings.push({month:m,flock:f.code,message:t('عدد الطيور صفر؛ راجع الاستبعاد الكامل')});
   }
   if(r.missingDaily.length)warnings.push({month:m,flock:f.code,message:t('أيام إنتاج غير مسجلة: {count}',{count:r.missingDaily.length}),dates:r.missingDaily});
   if(r.missingFeed.length)warnings.push({month:m,flock:f.code,message:t('أيام دون استهلاك علف مسجل: {count}',{count:r.missingFeed.length}),dates:r.missingFeed});
   r.productionCost=sum(Object.values(r.costs));let addition=r.productionCost;
   if(r.produced===0&&addition){r.unallocated=addition;pair(finish,'UNALLOC-'+m+'-'+f.code,t('تكلفة إنتاج دون بيض صالح'),'517','501',addition,f.code);addition=0}
   if(r.produced){r.unitCost=r.productionCost/r.produced/100;pair(finish,'EGG-IN-'+m+'-'+f.code,t('تحويل تكلفة البيض المنتج'),'124','501',addition,f.code)}
   const availQ=r.openingQty+r.produced,availV=r.openingValue+addition;
   if(availQ){r.avgCost=availV/availQ/100;r.cogs=mulDiv(availV,r.sold,availQ);r.loss=mulDiv(availV,r.waste,availQ);if(f.eggQty===0){if(r.waste)r.loss=availV-r.cogs;else r.cogs=availV}else if(r.cogs+r.loss>availV)r.loss=availV-r.cogs}
   if(availQ-r.sold-r.waste!==f.eggQty)fail('فرق في مطابقة كمية البيض {code}',{code:f.code});
   f.eggValue=availV-r.cogs-r.loss;pair(finish,'COGS-'+m+'-'+f.code,t('تكلفة البيض المباع'),'511','124',r.cogs,f.code);pair(finish,'LOSS-'+m+'-'+f.code,t('تلف البيض'),'512','124',r.loss,f.code);
   if(f.disposed&&f.disposed>=from&&f.disposed<=finish){r.disposalCost=f.gross-f.loaded;j(finish,'DISPOSE-COST-'+f.code,t('استبعاد رصيد القطيع'),[['514',r.disposalCost,0],['149',f.loaded,0],['142',0,f.gross]],f.code);f.finalGross=f.gross;f.finalLoad=f.loaded;f.gross=0;f.loaded=0}
   r.closingQty=f.eggQty;r.closingValue=f.eggValue;r.birds=f.count;r.result=r.sales+r.manure+r.disposalSales-r.cogs-r.loss-r.admin-r.disposalCost-r.unallocated;
   r.feedPerBird=r.birdDays?r.feedQty/r.birdDays:null;r.layingRate=r.birdDays?r.collected/r.birdDays*100:null;
   r.rearingCost=f.ready?(f.finalGross??f.gross):f.rear;r.rearingParts={...f.rearParts};r.readyCount=f.readyCount;r.flockNet=f.ready?f.gross-f.loaded:f.rear;
  }
  const rlist=[...rows.values()];const jl=journal.slice(js);const periodIncome=sum(jl.flatMap(j=>j.lines).filter(l=>ACCOUNTS[l.account][1]==='income').map(l=>l.credit-l.debit));const periodExpense=sum(jl.flatMap(j=>j.lines).filter(l=>ACCOUNTS[l.account][1]==='expense').map(l=>l.debit-l.credit));const result=periodIncome-periodExpense;
  if(result!==sum(rlist.map(r=>r.result))+farmIncome-farmExpense)fail('فرق في مطابقة نتيجة التشغيل {m}',{m});
  if(balances['501']!==0)fail('حساب تجميع الإنتاج غير مصفر');
  reports.push({month:m,flocks:rlist,result,income:periodIncome,expense:periodExpense,farmIncome,farmExpense,itemSales,itemCogs,cash:balances['111'],cashChange:balances['111']-currentCashStart,receivables:balances['112'],payables:-balances['211']-balances['212'],stockValue:sum([...items.values()].map(i=>i.value)),eggValue:balances['124'],eggQty:sum([...flocks.values()].map(f=>f.eggQty)),productionCost:sum(rlist.map(r=>r.productionCost)),produced:sum(rlist.map(r=>r.produced)),birds:sum(rlist.map(r=>r.birds)),sales:sum(rlist.map(r=>r.sales)),cogs:sum(rlist.map(r=>r.cogs)),wasteCost:sum(rlist.map(r=>r.loss))});
 }
 const trial=Object.entries(balances).map(([account,b])=>({account,name:t(ACCOUNTS[account][0]),group:ACCOUNTS[account][1],debit:Math.max(0,b),credit:Math.max(0,-b)}));const dr=sum(trial.map(x=>x.debit)),cr=sum(trial.map(x=>x.credit));if(dr!==cr)fail('ميزان المراجعة غير متوازن');
 const netAssets=sum(trial.filter(x=>x.group==='asset').map(x=>x.debit-x.credit));const liabilities=sum(trial.filter(x=>x.group==='liability').map(x=>x.credit-x.debit));const earnings=sum(trial.filter(x=>x.group==='income'||x.group==='expense').map(x=>x.credit-x.debit));const equity=sum(trial.filter(x=>x.group==='equity').map(x=>x.credit-x.debit))+earnings;
 if(netAssets!==liabilities+equity)fail('معادلة المركز المالي غير متوازنة');
 if(sum([...items.values()].map(i=>i.value))!==sum(Object.values(STOCK).map(a=>balances[a]))||sum([...flocks.values()].map(f=>f.eggValue))!==balances['124']||sum([...invoices.values()].filter(i=>i.side==='ar').map(i=>i.balance))!==balances['112']||sum([...invoices.values()].filter(i=>i.side==='ap').map(i=>i.balance))!==-balances['211']-balances['212'])fail('فشل مطابقة السجلات الفرعية مع الحسابات');
 const inventoryRows=[...items.values()];const flockRows=[...flocks.values()].map(({dailyDates,feedDates,...f})=>f);
 return {month,report:reports.at(-1),history:reports,trial,trialTotal:dr,netAssets,liabilities,equity,earnings,balances,assets:[...assets.values()],flocks:flockRows,inventory:inventoryRows,invoices:[...invoices.values()],journal:journal.sort((a,b)=>a.date.localeCompare(b.date)),materialMoves,dailyRecords,records,warnings};
}
