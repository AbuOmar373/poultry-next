import { dimensionPostings } from './stock-dimension-posting.mjs';
import { returnDiscount } from '../public/installment-settlement.js';
import { installmentPlan, recordInstallmentPayment } from './installment-payments.mjs';
import { paymentTermIndex, projectPaymentSchedules } from '../public/stock-payment-terms.js';
import { factorScale, scaledFactor, stockFormulaQuantity } from '../public/conversion-factors.js';
import { STOCK, materialAccounts, periodicExpense, stockDifferences, periodicEntries } from '../public/periodic-inventory.js';
import { decimalRatio, stockByRatio } from '../public/conversion-ratios.js';
import { formulaNeedsRounding } from '../public/conversion-formulas.js';
import * as fx from './finance-fx.mjs';
import { discountedRate } from '../public/sales-discount.js';
import { priceLines } from '../public/invoice-lines.js';
import { purchaseAdjustment } from '../public/purchase-adjustment.js';
import { postedTemplate, postedTemplates } from '../public/item-tax.js';
import { invoiceItemCode } from '../public/sale-products.js';
import { toHalalas } from '../public/invoice-currency.js';
import * as shares from './finance-shares.mjs';
import * as accruals from './finance-accruals.mjs';
import * as collections from './finance-collections.mjs';
import * as banking from './finance-banking.mjs';
import { baseCurrency as companyCurrency, currencyPrecision } from '../public/base-currency.js';
import * as setup from './finance-setup.mjs';
import { lineScope } from '../public/accounting-dimensions.js';
import { dimensionOffsetLines } from './dimension-postings.mjs';
import { taxAddressFields, taxGroupField, taxRuleFields } from '../public/tax-rule-details.js';
import { cashMovementKey } from '../public/bank-fx.js';
import { withholdingPosting } from './withholding-posting.mjs';
import { journalWithholding, withholdingRows } from '../public/journal-withholding.js';
import { flockCostCards } from './flock-cost-card.mjs';
import { landedCharges, standardRates, stockLayers, valuationMethod } from './stock-valuation.mjs';

// Each book is rebuilt from this farm's dated events in the same transaction
// as inventory and invoices. No balances are shared between replays.
const books = { fx, shares, accruals, collections, banking, setup };
const bookFor = new Map();
for (const [name, book] of Object.entries(books))
 for (const type of Object.keys(book.types)) bookFor.set(type, name);

// All postings use integer minor units of the company's currency. Quantities of materials are in thousandths.
// BigInt is used for multiplication/division, so rounding never depends on binary floats.
export const ACCOUNTS = {
 ...fx.accounts, ...shares.accounts, ...accruals.accounts, ...collections.accounts,
 '111':['البنك والصندوق','asset'], '112':['العملاء','asset'], '113':['ضريبة المدخلات','asset'],
 '121':['مخزون الأعلاف','asset'],'122':['مخزون الأدوية','asset'],'123':['مخزون التعبئة','asset'],'125':['مخزون مواد أخرى','asset'],'124':['مخزون البيض','asset'],
 '130':['مشروعات تحت التنفيذ','asset'],'131':['الأرض','asset'],'132':['الحظائر والمباني','asset'],'133':['المعدات','asset'],
 '134':['السيارات','asset'],'135':['أصول ثابتة أخرى','asset'],'139':['مجمع إهلاك الأصول','asset'],
 '141':['قطيع تحت التربية','asset'],'142':['قطيع منتج','asset'],'149':['مجمع تحميل القطيع','asset'],
 '211':['الموردون','liability'],'212':['أجور مستحقة','liability'],'213':['ضريبة المخرجات','liability'],'301':['رأس المال','equity'],'302':['حقوق ملكية افتتاحية','equity'],'303':['مسحوبات المالك','equity'],
 '401':['مبيعات البيض','income'],'402':['إيراد السماد','income'],'403':['حصيلة استبعاد القطيع','income'],'404':['زيادة جرد مواد','income'],
 '405':['مبيعات الأصناف','income'],'406':['إيرادات أخرى','income'],
 '501':['تكاليف إنتاج مجمعة','asset'],'511':['تكلفة مبيعات البيض','expense'],'512':['تلف البيض بعد التخزين','expense'],'513':['الإدارة والتوزيع','expense'],
 '514':['صافي تكلفة القطيع المستبعد','expense'],'515':['تلف وفروق جرد مواد','expense'],'516':['إهلاك غير موزع','expense'],'517':['تكلفة إنتاج غير موزعة','expense'],
 '518':['تكلفة مبيعات الأصناف','expense'],'519':['مصروفات أخرى','expense'],
 '5200':['فرق تكلفة مردودات المشتريات','expense'],
 'GRNI':['مخزون مستلم غير مفوتر','liability'],
 'SDNB':['مخزون مسلّم دون فاتورة','asset'],
 'PN1':['فروق أسعار المشتريات','expense']
};
export const TYPES={capital:'تمويل المالك',draw:'مسحوبات المالك',asset:'شراء أصل / إنشاء',asset_add:'إضافة تكلفة إنشاء',asset_ready:'اعتماد جاهزية أصل',asset_edit:'تعديل أصل',flock:'استلام قطيع',ready:'بدء الإنتاج',mortality:'نفوق في التربية',daily:'إنتاج يومي ونفوق',purchase:'شراء مواد',consume:'استهلاك فعلي',transfer:'نقل مخزني',waste:'تلف مواد',adjust:'جرد مادة',egg_waste:'تلف بيض مخزن',expense:'استحقاق مصروف',sale:'فاتورة بيع',dispose:'استبعاد كامل القطيع',pay:'سداد مستحق',receive:'قبض فاتورة',open_cash:'افتتاح النقدية',open_stock:'افتتاح مادة',open_flock:'افتتاح قطيع',open_egg:'افتتاح بيض',open_asset:'افتتاح أصل',open_due:'افتتاح ذمة',
 stock_issue:'صرف مواد',stock_receipt:'استلام مواد',
 journal:'قيد يومية', reverse_journal:'عكس قيد يومية', clearance:'مطابقة بنكية', return_item:'مرتجع صنف',
 credit_note:'إشعار دائن', debit_note:'إشعار مدين',
 ...fx.types, ...shares.types, ...accruals.types, ...collections.types, ...banking.types, ...setup.types};
const P={open_cash:0,open_stock:0,open_flock:0,open_asset:0,open_due:0,open_egg:1,capital:2,asset:3,asset_add:4,asset_ready:5,asset_edit:5.5,flock:6,ready:7,purchase:8,transfer:9,consume:10,waste:11,adjust:12,expense:13,mortality:14,daily:15,egg_waste:16,sale:17,dispose:18,return_item:18.5,receive:19,journal:19.5,reverse_journal:19.5,pay:20,draw:21,clearance:22};
P.credit_note = P.debit_note = 18.75;
P.stock_receipt=8.5;
P.stock_issue=9.5;
for (const [type, name] of bookFor) P[type] = name === 'setup' || ['fx_account','fx_rate'].includes(type) ? 1.5 :
 ['collections','banking'].includes(name) ? 20.5 : 19.5;
P.fx_clearance = P.clearance;
export { STOCK };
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
const thousandths=(x,l='المبلغ',z=true)=>scale(x,3,l,z,MAX*10);
// Precision belongs to the current ledger, never to process-wide settings.
export const moneyFor = data => currencyPrecision(data) === 3 ? thousandths : money;
export const quantity=(x,l='الكمية',z=true)=>scale(x,3,l,z);
export const integer=(x,l='العدد',z=true)=>scale(x,0,l,z);
export function divRound(a,b){a=BigInt(a);b=BigInt(b);if(b<=0n||a<0n)fail('قسمة غير صالحة');const r=(a+b/2n)/b;if(r>BigInt(Number.MAX_SAFE_INTEGER))fail('القيمة تتجاوز حدود الحساب');return Number(r)}
const mulDiv=(a,b,c)=>divRound(BigInt(a)*BigInt(b),BigInt(c));
function postingHelpers(baseCurrency) {
 const money = moneyFor(baseCurrency);
 const basePrecision = currencyPrecision(baseCurrency);
 return { fail, txt, code, date, money, integer, scale, mulDiv, accountCode, addMonths, monthEnd, dayNo,
  baseCurrency, basePrecision, moneyScale:10 ** basePrecision,
  journalLines:(raw, ref) => journalLines(raw, ref, money) };
}
const rate=(x)=>scale(x,4,'سعر الوحدة');
const min=(a,b)=>a<b?a:b, max=(a,b)=>a>b?a:b;
const sum=a=>a.reduce((s,v)=>s+v,0);
const freshCosts=()=>({feed:0,medicine:0,packing:0,other:0,wages:0,services:0,depreciation:0,flockLoad:0});
const freshRow=(f,m)=>({flock:f.code,barn:f.barn,month:m,openingQty:f.eggQty,openingValue:f.eggValue,collected:0,rejected:0,produced:0,sold:0,waste:0,feedQty:0,birdDays:0,daysRecorded:0,expectedDays:0,missingDaily:[],missingFeed:[],costs:freshCosts(),sales:0,manure:0,admin:0,cogs:0,loss:0,disposalSales:0,disposalCost:0,unallocated:0,productionCost:0,unitCost:null,avgCost:null,closingQty:f.eggQty,closingValue:f.eggValue,birds:f.count,result:0});
const byRef=(m,k,label)=>{const v=m.get(k);if(!v)fail('{label} غير موجود: {key}',{label,key:k});return v};
const safeAdd=(a,b)=>{const v=a+b;if(!Number.isSafeInteger(v))fail('تجاوز حد الدقة الحسابية');return v};
const priority = e => e.opening ? 1.75 : e.type === 'return_item' && e.refundAmount ? 20.5 : P[e.type];
const bankClearanceTypes = new Set(['clearance','fx_clearance','cheque_clearance']);

// A clearance consumes account minor units, never the base value of an FX
// settlement. Only the last dated allocation marks the voucher as cleared.
function allocateBankAmount(target, event, signedAmount) {
 const { ref, date, allocatedAmount, postedBankAmount } = event;
 if (target.clearance || !Number.isSafeInteger(signedAmount) || !signedAmount ||
     (postedBankAmount !== undefined && postedBankAmount !== signedAmount))
  fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
 // An older whole-voucher instruction cannot silently change into a request
 // to match the balance remaining after a later, backdated allocation.
 if (allocatedAmount === undefined) {
  if (target.allocations) fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
  return true;
 }
 const remaining = target.remainingAmount ?? Math.abs(signedAmount);
 if (allocatedAmount > remaining) fail('مبلغ المطابقة يتجاوز المتبقي من السند.');
 (target.allocations ??= []).push({ ref, date, allocatedAmount });
 target.remainingAmount = remaining - allocatedAmount;
 target.allocatedAmount = Math.abs(signedAmount) - target.remainingAmount;
 return target.remainingAmount === 0;
}

// New control accounts must explicitly opt in. A manual entry must never
// bypass flock, fixed-asset, inventory or party subledgers.
const manualAccounts = new Set(['111', '113', '213', '301', '303', '406', '513', '519']);
const invoiceTypes = new Set(['sale', 'purchase', 'asset', 'asset_add', 'flock', 'expense', 'dispose', 'open_due']);
const cashTypes = new Set(['open_cash', 'capital', 'draw', 'pay', 'receive']);
const isNote = e => ['credit_note','debit_note'].includes(e.type);
export const isLineInvoice = e => (e.type === 'sale' || e.type === 'purchase') && Array.isArray(e.lines);
const invalidLine = () => fail('راجع بند الفاتورة والكمية والسعر ونسبة الضريبة.');
const maxInvoiceLines = 50, maxPackagingRows = 2;
const maxBundleRows = 100;

// Bundle moves share the invoice reference. Keep stable line identities
// for traceability, after the physical invoice and packing material lines.
// Quantities are in thousandths per whole bundle, so no rounding is needed.
export function bundleComponents(line) {
 const recipe = line.postedBundle;
 if (!recipe || !Number.isSafeInteger(recipe.version) || recipe.version<1 ||
     !Array.isArray(recipe.lines) || !recipe.lines.length || recipe.lines.length>maxBundleRows ||
     !line.item || !line.location || line.uom || line.postedPackaging) invalidLine();
 const count = quantity(line.qty,'الكمية',false)/1000;
 if (!Number.isInteger(count)) fail('يلزم بيع الحزمة أو إرجاعها بعدد صحيح.');
 const saleLineNo = line.lineNo ?? 1;
 const offset = maxInvoiceLines * (maxPackagingRows+1) + (saleLineNo-1) * maxBundleRows;
 const seen = new Set();
 return recipe.lines.map((row,index)=>{
  const item = code(row?.item,'الصنف');
  if (item===line.item || seen.has(item)) invalidLine();
  seen.add(item);
  const units = quantity(row.qty,'الكمية',false)*count;
  if (!Number.isSafeInteger(units) || units>MAX) fail('كمية كبيرة');
  return {item, unit:row.unit, units, qty:String(units/1000), location:line.location,
   bundle:line.item, saleLineNo, lineNo:offset+index+1};
 });
}

function normalizeLines(e, raw, baseCurrency) {
 if (!Array.isArray(raw.lines) || !raw.lines.length || raw.lines.length > maxInvoiceLines ||
     ['item','product','qty','price','freight','taxRate','taxTemplate','taxRule','itemTaxTemplate','flock','eggItem','manureItem','eggUom','pack','uom','location'].some(k => raw[k] != null && raw[k] !== ''))
  invalidLine();
 e.party = txt(raw.party,e.type === 'sale' ? 'العميل' : 'المورد');
 e.lines = raw.lines.map((line,index) => {
  if (!line || typeof line !== 'object' || Array.isArray(line) || line.lines !== undefined || line.branch !== undefined ||
      (line.invoiceRateRef && line.invoiceRateRef !== raw.invoiceRateRef) ||
      (e.type === 'purchase' && line.product && line.product !== 'item')) invalidLine();
  // Apply the same unit, price and percentage rules as the single-line editor.
  // Only the header chooses the party, date, direction and currency.
  const {type,date,ref,party} = e;
  const normalized = normalizeEvent({...line,type,date,ref,party,product:line.product ?? 'item',
   note:'',invoiceRateRef:raw.invoiceRateRef}, baseCurrency);
  const row = {lineNo:index+1, ...setup.lineDimensions(line,txt,fail)};
  for (const k of ['listRate','discountRate','product','item','location','flock','qty','price','taxRate','taxTemplate','taxRule','itemTaxTemplate','freight','uom','eggItem','manureItem','eggUom','pack'])
   if (normalized[k] !== undefined) row[k] = normalized[k];
  return row;
 });
}

function accountCode(value) {
 if (typeof value !== 'string' || !/^\d{1,12}$/.test(value)) fail('أدخل رمز حساب من رقم واحد إلى 12 رقمًا.');
 return value;
}

// Validate a new leaf or group against the current tree. The importer and
// the interactive editor share the same permanent numeric posting keys.
export function normalizeAccount(raw, existing) {
 const id = accountCode(raw.code);
 if (Object.hasOwn(ACCOUNTS, id) || existing.some(row => row.code === id || row.number === id)) fail('الرمز مستخدم');
 const name = txt(raw.name, 'الاسم');
 const { group, parent = '', isGroup = false, cash = false } = raw;
 if (!['asset', 'liability', 'equity', 'income', 'expense'].includes(group) ||
     typeof isGroup !== 'boolean' || typeof cash !== 'boolean' || (cash && (isGroup || group !== 'asset')))
  fail('راجع نوع الحساب. النقدية تتطلب حساب أصول فرعيًا.');
 if (parent !== '' && !existing.some(row => row.code === parent && row.isGroup && !row.disabled && row.group === group))
  fail('اختر مجموعة رئيسية من نفس نوع الحساب.');
 return { code: id, name, group, parent, isGroup, cash };
}

export function chart(custom = [], t = interpolate) {
 // A built-in can have user-visible metadata without changing the target of
 // automatic postings, manual posting permissions or the original root type.
 const overrides = new Map(custom.filter(a => Object.hasOwn(ACCOUNTS, a.code)).map(a => [a.code,a]));
 const builtIn = Object.entries(ACCOUNTS).map(([code, [name, group]]) => {
  const row = overrides.get(code);
  return { parent: '', ...row, code, name:row?.name ?? t(name), group, isGroup:false, cash:code === '111',
   builtIn:true, manual:manualAccounts.has(code) };
 });
 return [...builtIn, ...custom.filter(a => !overrides.has(a.code))
  .map(account => ({ ...account, builtIn:false, manual:!account.isGroup }))];
}

function journalLines(raw, ref, money) {
 if (!Array.isArray(raw) || raw.length < 2 || raw.length > 100) fail('أدخل من سطرين إلى 100 سطر للقيد.');
 let balance = 0;
 const rows = raw.map(line => {
  const account = accountCode(line?.account);
  const debit = line.debit === '' || line.debit === undefined ? '0' : line.debit;
  const credit = line.credit === '' || line.credit === undefined ? '0' : line.credit;
  const dr = money(debit), cr = money(credit);
  if ((dr === 0) === (cr === 0)) fail('أدخل مبلغًا مدينًا أو دائنًا واحدًا لكل سطر.');
  balance = safeAdd(balance, dr - cr);
  return { account, debit: String(debit), credit: String(credit), ...setup.lineDimensions(line,txt,fail) };
 });
 if (balance !== 0) fail('قيد غير متوازن {ref}', { ref });
 return rows;
}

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

const taxAddressLimits = {
 taxCategory:160, useForShoppingCart:3, withholdingCategory:50, withholdingGroup:160,
 ...Object.fromEntries(taxAddressFields.map(key=>[key,120])),
};
export const saleTextLimits = {
 branch:50, contactName:120, contactPhone:50, customerOrder:80, billingAddress:300, shippingAddress:300, terms:500,
 customerGroup:120, ...taxAddressLimits,
};
export const purchaseTextLimits = {
 branch:50, supplierBill:80, billDate:10, purchaseOrder:80, contactName:120, contactPhone:50,
 billingAddress:300, shippingAddress:300, terms:500,
 supplierGroup:120, ...taxAddressLimits,
};

function checkTaxContext(raw,type) {
 const other = type==='sale' ? raw.supplierGroup : raw.customerGroup;
 const group = raw[taxGroupField(type)];
 if ((other!=null && other!=='') || (raw.useForShoppingCart!=null && !['','yes','no'].includes(raw.useForShoppingCart)))
  fail('اختيار غير صالح');
 if (typeof group==='string' && group.trim() && group.split('/').some(part=>!part.trim())) invalidLine();
}

// A client may identify its preview by revision. The rule itself belongs
// exclusively to the server's selection, including on quick-entry invoices.
export function checkInvoiceTaxInput(raw) {
 if (raw.type!=='sale' && raw.type!=='purchase') return;
 checkTaxContext(raw,raw.type);
 if (raw.taxRule!==undefined || (Array.isArray(raw.lines) && raw.lines.some(line=>line?.taxRule!==undefined))) invalidLine();
 const limits = raw.type==='sale' ? saleTextLimits : purchaseTextLimits;
 for (const key of taxRuleFields(raw.type)) {
  if (raw[key]==null || raw[key]==='') continue;
  if (typeof raw[key]!=='string' || raw[key].includes('\0') || raw[key].length>limits[key]) invalidLine();
 }
}

export function normalizeEvent(raw, baseCurrency = 'SAR'){if(!raw||typeof raw!=='object'||Array.isArray(raw))fail('عملية غير صالحة');const type=txt(raw.type,'نوع الحركة',30);if(!Object.hasOwn(TYPES,type))fail('نوع حركة غير مدعوم');const e={type,date:date(raw.date),ref:txt(raw.ref,'رقم المستند',80),note:txt(raw.note??'','الملاحظة',500,true)};
 const money = moneyFor(baseCurrency);
 const s=(k,l=k,optional=false)=>{e[k]=txt(raw[k]??'',l,160,optional)};
 const c=(k,l=k)=>{e[k]=code(raw[k],l)};
 const d=(k,l=k)=>{e[k]=date(raw[k],l)};
 const n=(k,parser,l=k,z=true,def)=>{const v=raw[k]??def;if(v===undefined)fail('أدخل {label}',{label:l});parser(v,l,z);e[k]=String(v)};
 const flag=k=>{const v=raw[k]??'no';if(!['yes','no'].includes(v))fail('اختيار غير صالح');e[k]=v};
 const category=k=>{s(k,'نوع الأصل');if(!Object.hasOwn(FIXED,e[k]))fail('نوع الأصل غير صالح')};
 const assetDetails=()=>{
  c('code','رمز الأصل');
  if(raw.assetItem!==undefined)c('assetItem','الصنف');
  s('name','وصف الأصل');category('category');assetAllocation(raw,e);
 };
 if (raw.withholdingCategory || raw.withholdingGroup) {
  if (!['sale','purchase','pay'].includes(type) || !raw.withholdingCategory ||
      (type==='pay' && (raw.taxTemplate || Number(raw.withholdingRate)))) fail('راجع مبلغ الاستقطاع وحساب المورد.');
  e.withholdingCategory=code(raw.withholdingCategory);
  if (raw.withholdingGroup) e.withholdingGroup=txt(raw.withholdingGroup,'المجموعة',160);
 }
 if (type==='sale' || type==='purchase') {
  checkTaxContext(raw,type);
  if (raw.taxRule) e.taxRule = code(raw.taxRule);
  if (raw.amendedFrom !== undefined) e.amendedFrom = txt(raw.amendedFrom,'رقم المستند',80);
  for (const [key,limit] of Object.entries(type==='sale' ? saleTextLimits : purchaseTextLimits)) {
   const text = txt(raw[key],'بيانات الفاتورة',limit,true);
   if (text) e[key] = text;
  }
  if (e.branch) e.branch=code(e.branch);
  if (e.billDate) e.billDate = date(e.billDate,'تاريخ فاتورة المورد');
 }
 if (raw.installmentNo!=null && raw.installmentNo!=='') {
  if (!['receive','pay','allocate_advance'].includes(type)) fail('تعريف غير صالح');
  e.installmentNo=scale(raw.installmentNo,0,'رقم القسط',false,12);
 }
 if (['purchase','sale'].includes(type) && raw.lines !== undefined) normalizeLines(e,raw,baseCurrency);
 else switch(type){
 default:
  if (bookFor.has(type)) books[bookFor.get(type)].normalize(e, raw, postingHelpers(baseCurrency));
  break;
 case 'journal':
  if (!e.note) fail('أدخل بيان القيد.');
  e.lines = journalLines(raw.lines, e.ref, money);
  if (raw.transfer === true) e.transfer = true;
  if (raw.opening === true) e.opening = true;
  break;
 case 'reverse_journal':
  if (!e.note) fail('أدخل بيان القيد.');
  e.journalRef = txt(raw.journalRef, 'رقم المستند', 80);
  break;
 case 'clearance':
  e.transactionRef = txt(raw.transactionRef, 'رقم المستند', 80);
  e.cashAccount = accountCode(raw.cashAccount);
  if (raw.lineNo !== undefined) e.lineNo = scale(raw.lineNo, 0, 'رقم البند', false, 100);
  break;
 case 'credit_note':case 'debit_note':
  e.invoice = txt(raw.invoice, 'مرجع الفاتورة', 80);
  if (!e.note) fail('أدخل سبب الإشعار.');
  n('amount', paymentAmount, 'المبلغ', false);
  break;
 case 'return_item':
  e.invoice = txt(raw.invoice, 'مرجع الفاتورة', 80);
  n('qty', quantity, 'الكمية', false);
  if (raw.refundAmount !== undefined && raw.refundAmount !== '') {
   n('refundAmount', paymentAmount, 'المبلغ المسترد', false);
   e.cashAccount = accountCode(raw.cashAccount);
  }
  if (!e.note) fail('أدخل سبب الإرجاع.');
  break;
 case 'capital':case 'draw':case 'open_cash': n('amount',money,'المبلغ',false);break;
 case 'asset':assetDetails();s('party','المورد');n('amount',money,'التكلفة',false);n('residual',money,'القيمة المتبقية',true,'0');n('lifeMonths',integer,'العمر بالشهور',true,'0');flag('readyNow');break;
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
 case 'purchase':c('item','الصنف');c('location','المستودع');n('qty',quantity,'الكمية',false);n('price',scaleRate,'سعر الوحدة');n('freight',raw.invoiceRateRef ? quantity : money,'النقل',true,'0');s('party','المورد');break;
 case 'consume':c('item','الصنف');c('location','المستودع');c('flock','القطيع');n('qty',quantity,'الكمية',true);if(quantity(e.qty)===0&&!e.note)fail('أدخل سبب الاستهلاك الصفري');break;
 case 'transfer':c('item','الصنف');c('location','المصدر');c('to','الوجهة');n('qty',quantity,'الكمية',false);if(e.location===e.to)fail('اختر موقعين مختلفين');break;
 case 'stock_issue': case 'stock_receipt':{
  c('item','الصنف');c('location','المستودع');n('qty',quantity,'الكمية',false);
  if (raw.conversion!==undefined) {
   const {voucher,purpose,share}=raw.conversion ?? {};
   if (!['repack','disassemble','manufacture','subcontract'].includes(purpose) || raw.amount!==undefined) fail('تعريف غير صالح');
   e.conversion={voucher:code(voucher),purpose};
   const manufacturing=purpose==='manufacture' || purpose==='subcontract';
   const {allocation,balance,closeLoss}=raw.conversion;
   if ((allocation || balance || closeLoss) && !manufacturing) fail('تعريف غير صالح');
   if (closeLoss===true) e.conversion.closeLoss=true;
   if (type==='stock_receipt' && allocation) {
    const {mode,type:outputType}=allocation;
    if (!['percent','manual','rate'].includes(mode) || !['co-product','by-product','scrap','additional'].includes(outputType) ||
        share!==undefined || raw.conversion.extra!==undefined || balance) fail('تعريف غير صالح');
    const a={mode,type:outputType};
    if (mode==='percent') a.share=scale(allocation.share,0,'النسبة',true,100000);
    else {
     rate(allocation.rate);
     a.rate=String(allocation.rate);
     if (mode==='manual') {
      quantity(allocation.prior);
      a.prior=String(allocation.prior);
     }
    }
    e.conversion.allocation=a;
   } else if (type==='stock_receipt') {
    if (balance===true) e.conversion.balance=true;
    if (!Number.isSafeInteger(share) || share<=0 || share>100000) fail('تعريف غير صالح');
    e.conversion.share=share;
    if (raw.conversion.extra!==undefined) {
     if (!['manufacture','subcontract'].includes(purpose)) fail('تعريف غير صالح');
     money(raw.conversion.extra,'المبلغ',false);
     e.conversion.extra=String(raw.conversion.extra);
     e.conversion.expenseAccount=code(raw.conversion.expenseAccount);
    }
   }
  } else if (type==='stock_receipt') n('amount',money,'القيمة',!!raw.postedStockNote);
  break;
 }
 case 'waste':c('item','الصنف');c('location','المستودع');n('qty',quantity,'التالف',false);if(!e.note)fail('أدخل سبب التلف');break;
 case 'adjust':
  c('item','الصنف');c('location','المستودع');n('qty',quantity,'العدد الفعلي');
  n('price',scaleRate,'تكلفة الوحدة عند عدم وجود رصيد',true,'0');
  if (raw.revaluationRate!==undefined) n('revaluationRate',scaleRate,'سعر الوحدة',false);
  if(!e.note)fail('أدخل سبب فرق الجرد');
  break;
 case 'egg_waste':c('flock','القطيع');n('qty',integer,'البيض التالف',false);if(!e.note)fail('أدخل سبب التلف');break;
 case 'expense':
  if(raw.costItemId!==undefined)c('costItemId','بند التكلفة');
  if(raw.expenseItem!==undefined)c('expenseItem','الصنف');
  if(raw.supplierBill) e.supplierBill=txt(raw.supplierBill,'رقم فاتورة المورد',purchaseTextLimits.supplierBill);
  s('category','بند المصروف');
  s('party','المستحق');s('flock','القطيع',true);flag('admin');flag('wages');n('amount',money,'المبلغ',false);
  if(e.admin==='no'&&!e.flock)fail('حدد القطيع المستفيد');
  break;
 case 'sale':
  if ((raw.eggItem !== undefined || raw.eggUom) && raw.product !== 'eggs') invalidLine();
  if (raw.manureItem !== undefined && raw.product !== 'manure') invalidLine();
  if (raw.product === 'item') {
   if (raw.pack) invalidLine();
   c('item','الصنف'); c('location','المستودع'); s('party','العميل'); s('product','نوع البيع');
   if (raw.flock !== undefined && raw.flock !== '') c('flock','القطيع');
   n('qty',quantity,'الكمية',false); n('price',scaleRate,'سعر الوحدة');
  } else {
   c('flock','القطيع');s('party','العميل');s('product','نوع البيع');
   if(!['eggs','manure'].includes(e.product))fail('نوع البيع غير صالح');
   if (raw.item || raw.location || (raw.uom && !raw.manureItem)) invalidLine();
   if (raw.eggItem !== undefined) {
    c('eggItem','الصنف');
    if (!raw.eggUom) invalidLine();
   }
   if (raw.manureItem !== undefined) {
    c('manureItem','الصنف');
    if (raw.pack) invalidLine();
   }
   n('qty',invoiceItemCode(e) ? quantity : integer,'عدد الوحدات',false);
   n('price',scaleRate,'سعر الوحدة');
   if (!e.manureItem) n('pack',integer,'عدد البيض في العبوة',false,'1');
  }
  break;
 case 'dispose':c('flock','القطيع');s('party','العميل',true);n('amount',money,'إجمالي حصيلة البيع');if(money(e.amount)>0&&!e.party)fail('حدد العميل');if(!e.note)fail('أدخل سبب الاستبعاد');break;
 case 'pay':case 'receive':
  e.invoice = txt(raw.invoice, 'مرجع الفاتورة', 80);
  n('amount', paymentAmount, 'المبلغ', false);
  if (raw.settlementRateRef) e.settlementRateRef = txt(raw.settlementRateRef, 'مرجع سعر الصرف', 80);
  if (raw.paymentRateRef) e.paymentRateRef = txt(raw.paymentRateRef, 'مرجع سعر الصرف', 80);
  if (raw.fxAccount) e.fxAccount = txt(raw.fxAccount,'حساب العملة',80);
  if (type === 'receive' && raw.withholdingRate && Number(raw.withholdingRate) !== 0)
   fail('راجع مبلغ الاستقطاع وحساب المورد.');
  break;
 case 'open_stock':c('item','الصنف');c('location','المستودع');n('qty',quantity,'الكمية',false);n('amount',money,'القيمة');break;
 case 'open_due':s('party','الطرف');s('direction','نوع الذمة');if(!['ar','ap','wages'].includes(e.direction))fail('نوع الذمة غير صالح');n('amount',money,'القيمة',false);break;
 case 'open_asset':assetDetails();n('amount',money,'التكلفة الأصلية',false);n('accumulated',money,'مجمع الإهلاك');n('residual',money,'القيمة المتبقية');n('lifeMonths',integer,'العمر المتبقي بالشهور');break;
 case 'open_flock':c('code','رمز القطيع');c('barn','الحظيرة');n('count',integer,'الطيور',false);n('amount',money,'تكلفة القطيع');n('accumulated',money,'مجمع التحميل',true,'0');flag('producing');n('residual',money,'قيمة الاستبعاد',true,'0');if(e.producing==='yes')d('lastDay','آخر يوم إنتاج مقدر');break;
 case 'open_egg':c('flock','القطيع');n('qty',integer,'عدد البيض',false);n('amount',money,'قيمة المخزون');break;
 }
 if (bankClearanceTypes.has(type)) {
  if (type !== 'clearance' && raw.lineNo !== undefined)
   fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
  if (raw.allocatedAmount !== undefined) {
   if (!Number.isSafeInteger(raw.allocatedAmount) || raw.allocatedAmount <= 0)
    fail('أدخل مبلغ مطابقة موجبًا بأجزاء عملة الحساب.');
   e.allocatedAmount = raw.allocatedAmount;
  }
 }
 if ((type === 'return_item' || isNote(e)) && raw.lineNo !== undefined)
  e.lineNo = scale(raw.lineNo,0,'رقم البند',false,50);
 if (['purchase','sale'].includes(type) && raw.invoiceRateRef)
  e.invoiceRateRef = txt(raw.invoiceRateRef, 'مرجع سعر الصرف', 80);
 // The single-item and nested-line paths both validate the entered net
 // price. A second discount on the header would make pricing ambiguous.
 if (['sale','purchase'].includes(type) && (raw.discountRate !== undefined || raw.listRate !== undefined)) {
  if (e.lines) invalidLine();
  const netRate = discountedRate(raw.listRate,raw.discountRate);
  if (!netRate || !rate(netRate) || rate(netRate)!==rate(e.price))
   fail(type==='sale' ? 'سعر البيع لا يطابق الخصم المحدد للبند.' : 'سعر الشراء لا يطابق الخصم المحدد للبند.');
  e.listRate = raw.listRate;
  e.discountRate = raw.discountRate;
 }
 if (invoiceTypes.has(type) && raw.dueDate !== undefined && raw.dueDate !== '') {
  d('dueDate', 'تاريخ الاستحقاق');
  if (type !== 'open_due' && e.dueDate < (e.billDate ?? e.date)) fail('لا يمكن أن يسبق الاستحقاق تاريخ المستند.');
 }
 if ((type==='purchase' || type==='sale') && raw.itemTaxTemplate) {
  if (!invoiceItemCode(e)) invalidLine();
  e.itemTaxTemplate=code(raw.itemTaxTemplate);
 }
 if ((type === 'purchase' || type === 'sale') && raw.taxRate !== undefined && raw.taxRate !== '') {
  scale(raw.taxRate, 2, 'نسبة الضريبة', true, 10000);
  e.taxRate = String(raw.taxRate);
 }
 if (cashTypes.has(type) && raw.cashAccount !== undefined && raw.cashAccount !== '')
  e.cashAccount = accountCode(raw.cashAccount);
 if (type === 'pay' && raw.withholdingRate !== undefined && raw.withholdingRate !== '') {
  scale(raw.withholdingRate, 2, 'نسبة الاستقطاع', true, 9999);
  e.withholdingRate = String(raw.withholdingRate);
 }
 if ((e.item || e.manureItem) && raw.uom !== undefined && raw.uom !== '') e.uom = txt(raw.uom, 'الوحدة', 30);
 const eggEntry = ['daily','open_egg','egg_waste'].includes(type);
 if (eggEntry && raw.eggPack !== undefined) {
  const pack = integer(raw.eggPack, 'عدد البيض في العبوة', false);
  if (pack > 1) e.eggPack = String(pack);
 }
 if ((eggEntry || (type === 'sale' && e.product === 'eggs')) && raw.eggUom !== undefined && raw.eggUom !== '')
  e.eggUom = txt(raw.eggUom, 'الوحدة', 30);
 setup.dimensions(e, raw, txt, fail);
 if(raw.seq!==undefined)e.seq=integer(raw.seq,'التسلسل');return e;
}
function scaleRate(x,l,z){return scale(x,4,l,z)}
// The invoice determines the actual number of monetary decimals on replay.
// Preserve the original maximum SAR amount when admitting a third decimal.
function paymentAmount(x,label,allowZero){return scale(x,3,label,allowZero,MAX*10)}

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

// The original invoice fixes the item, warehouse and conversion. Reusing the
// posted ratio also prevents a later change to a unit from changing prior returns.
export function snapshotReturn(e, source) {
 if (source && isLineInvoice(source)) {
  if (!source.lines[e.lineNo-1]) invalidLine();
  source = { ...source.lines[e.lineNo-1], date:source.date, type:source.type };
 } else if (e.lineNo && e.lineNo !== 1 && source?.lineNo !== e.lineNo) invalidLine();
 if (!source?.item || !['sale', 'purchase'].includes(source.type) || source.date > e.date)
  fail('اختر فاتورة بيع أو شراء صنف سابقة للإرجاع.');
 const qty = quantity(e.qty), full = quantity(source.qty);
 if (qty > full) fail('كمية المرتجع تتجاوز كمية الفاتورة.');
 if (source.formula && qty !== full) fail('تتطلب هذه المعادلة إرجاع الكمية كاملة.');
 const scaled = BigInt(quantity(source.stockQty ?? source.qty)) * BigInt(qty);
 if (!scaled || scaled % BigInt(full)) fail('الكمية المحوّلة غير صالحة للمخزون. راجع الكمية والوحدة ودقة التحويل.');
 e.item = source.item;
 e.location = source.location;
 if (source.postedBundle) e.postedBundle=source.postedBundle;
 e.stockQty = String(Number(scaled / BigInt(full)) / 1000);
 for (const key of ['uom', 'factor', 'formula', 'ratio']) if (source[key] !== undefined) e[key] = source[key];
}

function eggCount(entered, pack = '1') {
 const count = integer(entered) * integer(pack, 'عدد البيض في العبوة', false);
 if (!Number.isSafeInteger(count) || count > MAX) fail('كمية كبيرة');
 return count;
}

// Preserve the amount allocated to a debt and the original currency amount
// on a posted voucher. A backdated transaction may otherwise move the last
// halala to a different voucher or change a withholding certificate.
export function settlementAllocation(row, baseCurrency = 'SAR') {
 const { applied, value, paymentAmount, paymentTax, tax, originalAmount } = row;
 return { applied, value, paymentAmount, paymentTax, tax, originalAmount,
  ...(row.installmentAllocations && {installmentNo:row.installmentNo,discounted:row.discounted ?? 0,
    baseDiscount:row.baseDiscount ?? 0,discountAccount:row.discountAccount,
    installments:JSON.stringify(row.installmentAllocations.map(r=>[r.installmentNo,r.amount,r.discounted]))}),
  ...(row.foreign && {currency:row.foreign.currency, amount:row.foreign.amount}),
  ...(row.cross && {advanceCurrency:row.advanceForeign?.currency ?? baseCurrency, advanceAmount:row.advanceAmount,
    invoiceAmount:row.invoiceAmount, paymentRateRef:row.paymentRateRef, settlementRateRef:row.settlementRateRef}) };
}

export function compute(data,month,t=interpolate){
 return calculate(data,month,t);
}

// Use the actual asset ledger through the requested day, including any
// changes in cost or allocations. A preview only touches in-memory balances.
export function previewDisposal(data,request) {
 return calculate(data,request.date.slice(0,7),interpolate,request);
}

function calculate(data,month,t,preview){
 const baseCurrency = companyCurrency(data);
 const helpers = postingHelpers(baseCurrency);
 const { money, basePrecision, moneyScale } = helpers;
 // Quantity is in thousandths and unit prices in ten-thousandths.
 const unitAmount = (q,p) => mulDiv(q,p,10_000_000 / moneyScale);
 const end=monthEnd(month), start=date(data.start,'بداية التسجيل');if(end<start)fail('الشهر قبل بداية التسجيل');
 const endN=dayNo(end);if(endN-dayNo(start)>36526)fail('الفترة طويلة جدًا');
 const barns=new Map(data.barns.map(x=>[x.code,x])), items=new Map(data.items.map(x=>[x.code,{...x,qty:0,value:0,locations:Object.fromEntries(data.locations.map(l=>[l.code,0]))}])), locations=new Map(data.locations.map(x=>[x.code,x]));
 function restoreStock(e,raw,type=e.type) {
  if (type==='sale' && raw.postedBundle!==undefined) {
   if (e.product!=='item' || e.flock || e.uom || raw.postedPackaging) invalidLine();
   e.postedBundle=raw.postedBundle;
  }
  // Only replay the server's frozen base quantities. Editing the product's
  // packaging or its UOMs must never change an earlier sale.
  if (type === 'sale' && raw.postedPackaging !== undefined) {
   if (!Array.isArray(raw.postedPackaging) || raw.postedPackaging.length > maxPackagingRows) invalidLine();
   e.postedPackaging = raw.postedPackaging.map(row => {
    if (typeof row?.qty !== 'string') invalidLine();
    return {item:code(row.item,'الصنف'),location:code(row.location,'المستودع'),
     qty:String(integer(row.qty,'الكمية',false))};
   });
  }
  if (e.eggItem) {
   // The frozen pack remains authoritative after an item or unit edit.
   e.stockQty = baseQuantity(e.qty,e.pack);
   if (!wholeStock(e)) fail('يجب أن تكون الكمية بالوحدة الأساسية عددًا صحيحًا.');
   if (raw.stockQty !== undefined && quantity(e.stockQty) !== quantity(raw.stockQty))
    fail('كمية المخزون لا تطابق معامل التحويل.');
   return;
  }
  if ((e.item || e.manureItem) && raw.stockQty !== undefined) {
   // Replaying a stored transaction never consults today's UOM table.
   if (e.uom && raw.formula !== undefined) snapshotFormula(e, raw.formula);
   else {
    e.factor = e.uom ? raw.factor : '1';
    if (raw.ratio !== undefined) e.ratio = raw.ratio;
    e.stockQty = baseQuantity(e.qty, e.factor, e.ratio);
   }
   if (quantity(e.stockQty) !== quantity(raw.stockQty)) fail('كمية المخزون لا تطابق معامل التحويل.');
  } else if (e.uom) snapshotStock(e, byRef(items, invoiceItemCode(e), 'الصنف'));
 }
 const events=data.events.filter(e=>!e.voided&&e.date<=end).map((raw, index) => {
  const e = normalizeEvent(raw, baseCurrency);
  // Only persisted cost centers carry server revisions and merge links.
  if (e.type === 'cost_center') {
   if (Number.isSafeInteger(raw.centerVersion)) e.centerVersion = raw.centerVersion;
   if (raw.mergedInto) e.mergedInto = raw.mergedInto;
  }
  // This signed voucher snapshot is written by the store, never by the client.
  if (bankClearanceTypes.has(e.type) && raw.postedBankAmount !== undefined)
   e.postedBankAmount = raw.postedBankAmount;
  if (e.type === 'cheque_issue' && raw.printTemplate) e.printTemplate = raw.printTemplate;
  if (raw.centerAllocation && e.center) e.centerAllocation = raw.centerAllocation;
  if (isLineInvoice(e) || e.type === 'journal') e.lines.forEach((line, i) => {
   if (line.center && raw.lines[i].centerAllocation) line.centerAllocation = raw.lines[i].centerAllocation;
  });
  if (raw.postedCompanyAccounts) e.postedCompanyAccounts = raw.postedCompanyAccounts;
  if (raw.paymentReferenceDate && ['receive','pay'].includes(e.type)) e.paymentReferenceDate=date(raw.paymentReferenceDate);
  if (raw.postedStockNote) e.postedStockNote=raw.postedStockNote;
  if (raw.postedStockBilling) e.postedStockBilling=raw.postedStockBilling;
  if (raw.customFields) Object.assign(e,{customFields:raw.customFields,customFieldMeta:raw.customFieldMeta,customFieldVersion:raw.customFieldVersion,customFieldTarget:raw.customFieldTarget});
  if (raw.postedOrderSource && e.type==='return_item') e.postedOrderSource=raw.postedOrderSource;
  if (e.type==='transfer' && raw.postedProductionTransfer) e.postedProductionTransfer=true;
  if (e.type === 'subscription' && raw.postedSubscription) e.postedSubscription = raw.postedSubscription;
  if (e.type === 'sale' && raw.postedSalesTax) e.postedSalesTax=raw.postedSalesTax;
  if (e.type === 'purchase' && raw.postedPurchaseTax) e.postedPurchaseTax=raw.postedPurchaseTax;
  if (['sale','purchase'].includes(e.type) && raw.postedItemTax) e.postedItemTax=raw.postedItemTax;
  if (['sale','purchase'].includes(e.type) && raw.postedTaxRules) e.postedTaxRules=raw.postedTaxRules;
  if (e.type === 'journal' && raw.postedWriteOff) e.postedWriteOff = raw.postedWriteOff;
  if (e.type === 'journal' && raw.postedDimensionOffsets !== undefined)
   e.postedDimensionOffsets = raw.postedDimensionOffsets;
  if ((e.type === 'journal' || e.withholdingCategory) && raw.postedWithholding) e.postedWithholding = raw.postedWithholding;
  if (e.type === 'journal' && raw.postedPeriodic) e.postedPeriodic = raw.postedPeriodic;
  if (e.type === 'journal' && raw.postedDisposal) e.postedDisposal = raw.postedDisposal;
  if (e.type === 'journal' && raw.postedClosing===true) e.postedClosing = true;
  // Only persisted notices carry this server-computed amount in halalas.
  if (raw.issuedAmount !== undefined && ['payment_request','payment_order','dunning'].includes(e.type))
   e.issuedAmount = raw.issuedAmount;
  if (isNote(e) && raw.postedNote) e.postedNote = raw.postedNote;
  // Only the server-side importer may stamp the source of a published quote.
  if (e.type === 'fx_rate' && raw.provider === 'Frankfurter') {
   e.provider = raw.provider;
   e.sourceDate = date(raw.sourceDate);
   if (e.purpose !== 'market' || e.sourceDate > e.date || dayNo(e.date)-dayNo(e.sourceDate) > 7)
    fail('تاريخ نشر سعر الصرف غير صالح.');
  }
  if (e.conversion || e.postedProductionTransfer || bookFor.has(e.type) || isNote(e) || ['journal', 'reverse_journal', 'return_item'].includes(e.type)) e.seq ??= index;
  if (isLineInvoice(e)) e.lines.forEach((line,i) => restoreStock(line,raw.lines[i],e.type));
  else restoreStock(e,raw);
  return e;
 });
 // Keep the historical order of construction and activation. Only documents
 // from an asset's first edit on a given day follow that edit in entry order.
 const firstEdit = new Map(), revisionOrder = new Map();
 // Preserve legacy day ordering up to the first settlement. From there on
 // receipts, payments and credits must see earlier requests and allocations.
 const firstSettlement = new Map(), settlementOrder = new Map();
 const directSales=new Set(events.filter(e=>e.type==='sale' && e.postedStockBilling?.direct).map(e=>e.ref));
 const firstOrderCredit=new Map();
 const settlements = new Set(events.filter(e=>e.postedWriteOff || e.type==='journal' && e.postedWithholding).map(e=>e.ref));
 const assetDay = e => e.date + ':' + e.asset;
 events.forEach((e, index) => {
  if (e.postedOrderSource && directSales.has(e.invoice))
   firstOrderCredit.set(e.date,Math.min(firstOrderCredit.get(e.date) ?? Infinity,e.seq ?? index));
  if (bookFor.get(e.type) === 'collections' || e.refundAmount || isNote(e) || settlements.has(e.ref) ||
      (e.type === 'reverse_journal' && settlements.has(e.journalRef)) ||
      (e.fxAccount && ['pay','receive'].includes(e.type)))
   firstSettlement.set(e.date, Math.min(firstSettlement.get(e.date) ?? Infinity, e.seq ?? index));
  if (e.type !== 'asset_edit') return;
  const key = assetDay(e);
  firstEdit.set(key, Math.min(firstEdit.get(key) ?? Infinity, e.seq ?? index));
 });
 if (firstEdit.size) events.forEach((e, index) => {
  if (!e.asset) return;
  const order = e.seq ?? index;
  if (order >= firstEdit.get(assetDay(e))) revisionOrder.set(e, order);
 });
 if (firstSettlement.size) events.forEach((e, index) => {
  if (priority(e) >= P.return_item && priority(e) <= 20.5 &&
      (e.seq ?? index) >= firstSettlement.get(e.date)) settlementOrder.set(e, e.seq ?? index);
 });
 // A replacement delivery can draw on goods returned against a direct
 // invoice earlier the same day. Keep the note, its later invoice and
 // further credits in entry order, including after a cash refund.
 const afterCredit=e=>e.seq>firstOrderCredit.get(e.date) &&
  (e.postedStockNote?.kind==='stock-delivery-note' || e.postedStockBilling?.kind==='stock-delivery-note');
 const rank = e => afterCredit(e)?(e.seq>=firstSettlement.get(e.date)?20.5:P.return_item):
  e.postedStockNote?.phase==='contract-credit' ?
  (e.postedStockNote.supplierCredit===undefined ? P.credit_note : 20.5) :
  e.postedStockNote?.kind==='stock-subcontract-order' ? 9.25 :
  e.postedStockNote?.source ? P.return_item :
  e.postedStockNote?.phase==='delivery' ? P.sale :
  e.postedStockBilling?.direct ? (e.type==='purchase' ? P.purchase : P.sale-0.25) :
  e.postedStockBilling ? (e.type==='purchase' ? 8.75 : P.sale+0.25) :
  e.conversion || e.postedProductionTransfer ? 9.25 : revisionOrder.has(e) ? P.asset_edit : settlementOrder.has(e) ? 20.5 : priority(e);
 const order = e => revisionOrder.get(e) ?? settlementOrder.get(e) ?? e.seq ?? 0;
 events.sort((a,b) => a.date.localeCompare(b.date) || rank(a)-rank(b) || order(a)-order(b) || a.ref.localeCompare(b.ref));
 const refs=new Set();for(const e of events){if(e.date<start)fail('تاريخ العملية قبل بداية التسجيل: {ref}',{ref:e.ref});if(refs.has(e.ref))fail('رقم مستند مكرر: {ref}',{ref:e.ref});refs.add(e.ref);if(e.type.startsWith('open_')&&e.date!==start)fail('الأرصدة الافتتاحية في تاريخ البداية فقط')}
 const chartOfAccounts = chart(data.customAccounts, t);
 const withholding=withholdingPosting(data,events,chartOfAccounts,basePrecision);
 const ledgers = chartOfAccounts.filter(account => !account.isGroup);
 const accounts = Object.fromEntries(ledgers.map(a => [a.code, [a.name, a.group]]));
 const postable = new Set(ledgers.filter(a => a.manual).map(a => a.code));
 const cashAccounts = new Set(ledgers.filter(a => a.cash).map(a => a.code));
 const balances = Object.fromEntries(ledgers.map(a => [a.code, 0]));
 const periodicFrom = data.accountingSettings?.periodicFrom;
 const openMaterials = periodicFrom && new Set(events.filter(e=>e.type==='open_stock').map(e=>e.ref));
 const periodicSources = periodicFrom && new Set(events.filter(e=>e.date>=periodicFrom &&
  ['purchase','stock_issue','stock_receipt','sale','consume','waste','adjust','return_item'].includes(e.type)).map(e=>e.ref));
 const pendingStock = Object.fromEntries(materialAccounts.map(code=>[code,0]));
 const stockSettlements = new Map(materialAccounts.map(code=>[code,[]]));
 function stockValues() {
  const values = {};
  for (const item of items.values()) if (bookValue(item)) {
   const account = STOCK[item.group];
   values[account] = safeAdd(values[account] || 0,bookValue(item));
  }
  return values;
 }
 const cashBalance = () => [...cashAccounts].reduce((total, id) => safeAdd(total, balances[id]), 0);
 const reversible = new Map(), cashLines = new Map(), clearances = [];
 const returnable = new Map(), returns = [], notes = [];
 const originals = new Map(events.filter(e => ['sale','purchase'].includes(e.type)).map(e => [e.ref,e]));
 const lineKey = (ref,n) => JSON.stringify([ref,n ?? 1]);
 const chargesByReceipt = landedCharges(data,preview?.date ?? end,refs,lineKey);
 const flocks=new Map(),assets=new Map(), invoices=new Map(), journal=[], materialMoves=[], dailyRecords=[], records=[], reports=[], warnings=[];
 const purchaseRefs = new Map(), revisions = new Map(), depreciationRefs = new Map();
 const depRaw=new Map(), depRounded=new Map(), depreciationMoves=[];let cursor=0;
 let rows=new Map(), m='', finish='', from='', farmIncome=0, farmExpense=0, itemSales=0, itemCogs=0, currentCashStart=0;
 let dimensions;
 const posting=dimensionPostings(data,valuationMethod(data),{
  items,moves:materialMoves,refs,add:safeAdd,
  post(info) {
   const {date,ref,stock,amount,account,location,dimension,tag}=info;
   const debit=Math.max(0,amount),credit=Math.max(0,-amount);
   const scope={location,inventoryDimensions:tag?{[dimension]:tag}:{}};
   j(date,ref,t('تسوية تقييم المخزون حسب الأبعاد'),[[stock,debit,credit,scope],[account,credit,debit,scope]],'',info);
   farmExpense=safeAdd(farmExpense,-amount);
  }
 });
 const bookValue=item=>posting?posting.value(item):item.value;
 function j(d,ref,desc,lines,flock='',dimensionPosting){
  lines=lines.filter(l=>l[1]||l[2]);if(!lines.length)return;
  // From the opt-in date purchases go to expense first. Keep the actual
  // item valuation and every production, waste and COGS posting unchanged.
  // Opening stock is already on the balance sheet and is never expensed.
  if (!dimensionPosting && periodicFrom && d>=periodicFrom) lines = lines.map(line=>{
   const [account,debit,credit,scope] = line;
   if (!Object.hasOwn(pendingStock,account)) return line;
   if (periodicSources.has(ref)) {
    pendingStock[account] = safeAdd(pendingStock[account],debit-credit);
    farmExpense = safeAdd(farmExpense,debit-credit);
    return [periodicExpense,debit,credit,scope];
   }
   if (d!==start || !openMaterials.has(ref))
    pendingStock[account] = safeAdd(pendingStock[account],credit-debit);
   return line;
  });
  let dr=0,cr=0;for(const [a,b,c] of lines){if(!Object.hasOwn(accounts,a)||!Number.isSafeInteger(b)||!Number.isSafeInteger(c)||b<0||c<0||(b&&c))fail('قيد غير صالح {ref}',{ref});dr=safeAdd(dr,b);cr=safeAdd(cr,c)}if(dr!==cr)fail('قيد غير متوازن {ref}',{ref});
  const cashCounts = new Map();
  for (const [account, debit, credit] of lines) {
   balances[account] = safeAdd(balances[account], debit - credit);
   if (cashAccounts.has(account)) cashCounts.set(account, (cashCounts.get(account) ?? 0) + 1);
  }
  // A journal posts atomically. Reordering its cash lines cannot affect solvency.
  for (const account of cashCounts.keys()) {
   if (balances[account] < 0) fail('رصيد النقدية غير كافٍ — راجع التمويل أو تاريخ السداد');
  }
  const posted = lines.map(([account, debit, credit, scope], index) => {
   const line = { account, debit, credit, ...scope };
   if (cashCounts.has(account)) {
    // Keep historical single-account clearances valid. Number repeated legs
    // by their position in the complete entry, including non-cash lines.
    if (cashCounts.get(account) > 1) line.lineNo = index + 1;
    cashLines.set(cashMovementKey(account, ref, line.lineNo), { amount:debit-credit });
   }
   return line;
  });
  journal.push({date:d,ref,desc,flock,...(dimensionPosting?{dimensionPosting}:dimensions),lines:posted});
 }
 const exchangeLines=fx.exchangePostings(events);
 function post(d, ref, desc, lines) {
  lines=exchangeLines(ref,lines);
  j(d, ref, desc, lines);
  for (const [account, debit, credit] of lines) {
   const group = accounts[account][1];
   if (group === 'income') farmIncome = safeAdd(farmIncome, credit - debit);
   if (group === 'expense') farmExpense = safeAdd(farmExpense, debit - credit);
  }
 }
 // Opening cash predates the first bank statement. A compound opening
 // journal can include several cash accounts or repeat the same account.
 function recordOpening(entry) {
  for (const {account,debit,credit,lineNo} of entry.lines) if (cashAccounts.has(account)) {
   currentCashStart = safeAdd(currentCashStart, debit - credit);
   cashLines.delete(cashMovementKey(account,entry.ref,lineNo));
  }
 }
 const payments = new Map(),installmentPayments=[];
 const context = { ...helpers, t, post, balances, accounts, cashAccounts, invoices, postable, payments, allocateBankAmount, journal,
  fromDay, liveThrough: today(),
  fxWallet: ref => ledgersByBook.fx.wallet(ref),
  fxRate: ref => ledgersByBook.fx.rate(ref),
  transferWallet: (...args) => ledgersByBook.fx.transferWallet(...args),
  advanceAdjustments: () => ledgersByBook.collections.adjustments(),
  sourceTypes: new Map(events.map(e => [e.ref, e.type])),
  paymentTerms: paymentTermIndex(events),
  partyKey: e => data.partyKeys?.get(e.ref) ?? e.party };
 const ledgersByBook = Object.fromEntries(Object.entries(books).map(([key, book]) => [key, book.create(context)]));
 function pair(d,r,t,a,b,v,f=''){if(v)j(d,r,t,[[a,v,0],[b,0,v]],f)}
 function row(f){let r=rows.get(f.code);if(!r){r=freshRow(f,m);rows.set(f.code,r)}return r}
 // The entered price and purchase freight are tax-exclusive. Round once per
 // invoice in halalas. VAT affects the party balance, not stock value or P&L.
 // Keep each posted control account, including one superseded by a later
 // company default, in the trial balance and subledger reconciliation.
 const controls={ar:new Set(['112']),ap:new Set(['211','212'])};
 const controlTotal=side=>sum([...controls[side]].map(account=>balances[account]));
 function partyAccount(e,side) {
  const saved=e.postedCompanyAccounts;
  return side==='ar' ? saved?.defaultReceivableAccount || '112' : saved?.defaultPayableAccount || '211';
 }
 function invoice(e, net, account, party, side, pricing) {
  const tax = pricing?.tax ?? (e.taxRate === undefined ? 0 : mulDiv(net, scale(e.taxRate, 2, 'نسبة الضريبة'), 10000));
  const total = safeAdd(net, tax);
  if (total && !e.lineNo) controls[side].add(account);
  if (total && !e.lineNo) invoices.set(e.ref, {
   ref: e.ref, date: e.date, dueDate: e.dueDate ?? e.billDate ?? e.date, party, side, account, total, paid: 0, balance: total,
   ...(pricing ? {foreign:pricing.foreign} : {}),
   ...(e.customFields && {customFields:e.customFields,customFieldMeta:e.customFieldMeta,customFieldVersion:e.customFieldVersion,customFieldTarget:e.customFieldTarget}),
   ...(e.type === 'sale' || e.type === 'purchase' ? { net, tax, taxRate: e.taxRate } : {}),
  });
  return { total, tax };
 }
 function vendor(e, net, a, party=e.party, liab='211', f='', pricing) {
  if (liab==='211') liab=partyAccount(e,'ap');
  const { total, tax } = invoice(e, net, liab, party, 'ap', pricing);
  const extras=pricing?.charges ? purchaseChargeLines(pricing.template,pricing.charges,1,true) : [['113',tax,0]];
  if (!e.lineNo && pricing?.charges && total)
   Object.assign(invoices.get(e.ref),{charges:pricing.charges,valuation:pricing.valuation});
  j(e.date, e.ref, t(TYPES[e.type]), [[a,safeAdd(net,pricing?.valuation ?? 0),0], ...extras, [liab, 0, total]], f);
 }
 function customer(e, net, a, party=e.party, f='', pricing) {
  const receivable=partyAccount(e,'ar');
  if (e.type==='sale') a=e.postedCompanyAccounts?.defaultIncomeAccount || a;
  const { total, tax } = invoice(e, net, receivable, party, 'ar', pricing);
  const extras=pricing?.charges ? chargeLines(pricing.template,pricing.charges,1) : [['213',0,tax]];
  if (!e.lineNo && pricing?.charges && total) invoices.get(e.ref).charges=pricing.charges;
  j(e.date, e.ref, t(TYPES[e.type]), [[receivable, total, 0], [a, 0, net], ...extras], f);
 }
 function chargePosting(row,value) {
   const group=accounts[row.account]?.[1];
   if (group==='income') farmIncome=safeAdd(farmIncome,value);
   if (group==='expense') farmExpense=safeAdd(farmExpense,-value);
   const scope=lineScope(dimensions,row);
   return [row.account,Math.max(0,-value),Math.max(0,value),scope];
 }
 function chargeLines(template, amounts, sign) {
  return template.rows.map((row,i)=>chargePosting(row,sign*amounts[i]));
 }
 // The supplier leg and the offset to capitalized cost are distinct.
 // A combined charge debits and credits its own account, preserving the
 // dimensions of each leg without counting freight as an expense twice.
 function purchaseChargeLines(template,amounts,sign,stock) {
  return template.rows.flatMap((row,i)=>{
   const value=sign*amounts[i]*(row.addDeductTax==='Deduct'?-1:1);
   const result=[];
   if (row.category!=='Valuation') result.push(chargePosting(row,-value));
   if (stock && row.category!=='Total') result.push(chargePosting(row,value));
   return result;
  });
 }
 // Reversals use the same frozen accounts and dimensions as the invoice.
 // Allocate cumulatively so the last partial credit clears each rounding unit.
 function adjustCharges(source,line,tax,sign) {
  const template=postedTemplate(source,line);
  if (!template) return [['213',sign<0?tax:0,sign>0?tax:0]];
  const before=remainingTax(line),after=safeAdd(before,sign*tax);
  if (after<0) invalidLine();
  let base=line.tax,old=before,next=after;
  const changes=line.charges.map((amount,i)=>{
   // Split from the remaining budget. Independent rounded cumulative
   // weights could credit one account in the middle of a partial refund.
   if (i===line.charges.length-1) return sign*(next-old);
   if (!amount) return 0;
   const a=mulDiv(amount,old,base),b=mulDiv(amount,next,base);
   base-=amount;
   old-=a;
   next-=b;
   return sign*(b-a);
  });
  return chargeLines(template,changes,sign);
 }
 function flock(e,active=false){const f=byRef(flocks,e.flock,'القطيع');if(active&&f.disposed)fail('القطيع مستبعد: {code}',{code:f.code});return f}
 function phase(f,d){if(d<f.start||(f.disposed&&d>f.disposed))fail('التاريخ خارج دورة القطيع {code}',{code:f.code});return f.ready&&d>=f.ready?'production':'rearing'}
 const costMoves = [];
 function traceCost(f, phase, costItemId, amount, date, ref, journalRef, lineNo) {
  if (m === month && amount) costMoves.push({flock:f.code, phase, costItemId, amount, date, ref,
   ...(journalRef && {journalRef}), ...(lineNo && {lineNo})});
 }
 function cost(f,d,ref,desc,category,value,credit,source) {
  const p=phase(f,d);
  // Depreciation is traced from the individual allocated shares, never again
  // from the group total posted here.
  if (source) traceCost(f,p,source.costItemId ?? category,value,d,ref,undefined,source.lineNo);
  if (p==='rearing') {
   f.rear=safeAdd(f.rear,value);
   f.rearParts[category]=safeAdd(f.rearParts[category]??0,value);
   pair(d,ref,desc,'141',credit,value,f.code);
  } else {
   const r=row(f);
   r.costs[category]=safeAdd(r.costs[category]??0,value);
   pair(d,ref,desc,'501',credit,value,f.code);
  }
 }
 function inventory(e){const i=byRef(items,e.item,'الصنف');byRef(locations,e.location,'المستودع');return i}
 const layers=stockLayers(data,mulDiv);
 // Rejected goods are in physical custody, outside the owned valuation pool.
 const owned=i=>i.qty-(i.rejectedQty || 0);
 function checkOwnedBin(i,loc) {
  if (i.rejected?.[loc]) fail('مستودع المرفوضات محجوز لإرجاع الكمية إلى المورد.');
 }
 // Rebuild production costs on every replay, including when a new landed
 // charge changes the value of a previously consumed material.
 const conversions=new Map();
 function conversionValue(e,issued,output) {
  const {voucher,purpose,share,allocation,balance,closeLoss}=e.conversion;
  let entry=conversions.get(voucher);
  if (issued!==undefined && !entry) {
   entry={date:e.date,purpose,total:0,allocated:0,weight:0};
   conversions.set(voucher,entry);
  }
  if (!entry || entry.date!==e.date || entry.purpose!==purpose) fail('تعريف غير صالح');
  if (issued!==undefined) {
   if (entry.weight || entry.hasOutput) fail('تعريف غير صالح');
   entry.total=safeAdd(entry.total,issued);
   if (closeLoss) conversions.delete(voucher);
   return issued;
  }
  // Fixed-value and inventory-rate by-products take their cost first.
  // Percentages split the remaining material pool, before operating costs.
  if (allocation) {
   const {mode}=allocation;
   const qty=quantity(e.qty);
   entry.hasOutput=true;
   let value;
   if (mode==='percent') {
    entry.weight+=allocation.share;
    if (entry.weight>100000) fail('تعريف غير صالح');
    value=mulDiv(entry.total,entry.weight,100000)-entry.allocated;
    entry.allocated=safeAdd(entry.allocated,value);
   } else {
    if (entry.weight) fail('تعريف غير صالح');
    const prior=quantity(allocation.prior ?? '0');
    value=mode==='rate' && owned(output)>0 ? mulDiv(output.value,qty,owned(output)) :
     unitAmount(safeAdd(prior,qty),rate(allocation.rate))-unitAmount(prior,rate(allocation.rate));
    if (value>entry.total) fail('قيمة المخرجات الثانوية تتجاوز تكلفة المواد المستهلكة.');
    entry.total-=value;
   }
   if (closeLoss) conversions.delete(voucher);
   return value;
  }
  if (balance) {
   if (!entry.hasOutput || share!==100000) fail('تعريف غير صالح');
   conversions.delete(voucher);
   return entry.total-entry.allocated;
  }
  entry.weight+=share;
  if (entry.weight>100000) fail('تعريف غير صالح');
  const amount=mulDiv(entry.total,entry.weight,100000)-entry.allocated;
  entry.allocated+=amount;
  if (entry.weight===100000) conversions.delete(voucher);
  return amount;
 }
 const standards=valuationMethod(data)==='Standard Cost' ? new Map() : null;
 const schedule=standardRates(data);
 let rateCursor=0;
 function standard(i) {
  const active=standards.get(i.code);
  if (!active) fail('حدّد التكلفة المعيارية للصنف {item} قبل أول حركة مخزون.',{item:i.name});
  return active;
 }
 function variance(e,i,delta,account) {
  if (!delta) return;
  const debit=Math.max(0,delta), credit=Math.max(0,-delta);
  j(e.date,e.ref,t(e.revaluation?'إعادة التقييم بالتكلفة المعيارية':'فروق التكلفة المعيارية'),
    [[STOCK[i.group],debit,credit],[account,credit,debit]]);
  if (accounts[account][1]==='income') farmIncome=safeAdd(farmIncome,delta);
  else farmExpense=safeAdd(farmExpense,-delta);
 }
 // Rates take effect before the first transaction of the day. Revalue the
 // farm pool once, including months without any new quantity movements.
 function revalueThrough(day) {
  while (rateCursor<schedule.length && schedule[rateCursor].date<=day) {
   const row=schedule[rateCursor++];
   posting?.through(row.date);
   const i=byRef(items,row.item,'الصنف');
   const ref=row.revaluationRef ?? 'ISC-'+row.code;
   if (refs.has(ref)) fail('رقم مستند مكرر: {ref}',{ref});
   refs.add(ref);
   standards.set(i.code,row);
   const delta=mulDiv(owned(i),row.rate,1000)-i.value;
   if (!delta) continue;
   const location=Object.keys(i.locations).find(loc=>i.locations[loc]>0 && !i.rejected?.[loc]);
   const e={date:row.date,ref,type:'adjust',item:i.code,location,qty:'0',revaluation:true};
   dimensions=undefined;
   periodicSources?.add(ref);
   variance(e,i,delta,row.stockAdjustmentAccount || '515');
   i.value=safeAdd(i.value,delta);
   movement(e,i,0,delta);
  }
 }
 function remove(i,loc,q,purchase) {
  checkOwnedBin(i,loc);
  if(q>i.locations[loc]) fail('رصيد {item} في الموقع {loc} غير كافٍ',{item:i.name,loc,mode:data.mode,itemCode:i.code});
  const v=standards ? i.value-mulDiv(owned(i)-q,standard(i).rate,1000)
   : layers ? layers.take(i,loc,q,purchase) : q===0?0:q===owned(i)?i.value:mulDiv(i.value,q,owned(i));
  i.qty-=q;
  i.locations[loc]-=q;
  i.value-=v;
  return v;
 }
 function add(i,loc,q,v,purchase) {
  checkOwnedBin(i,loc);
  i.qty=safeAdd(i.qty,q);
  i.locations[loc]=safeAdd(i.locations[loc],q);
  i.value=safeAdd(i.value,v);
  layers?.add(i,loc,q,v,purchase);
 }
 function movement(e,i,q,v,transferValue,landedCost) {
  if (!e.postedStockNote && (e.type === 'purchase' || e.type === 'sale' && !e.bundle))
   returnable.set(lineKey(e.ref,e.lineNo), { source: e, cost: -v });
  const cost=standards && !e.rejected && standard(i);
  const acquisitionValue=v;
  if (cost && e.type==='transfer') transferValue=mulDiv(q,cost.rate,1000);
  else if (cost && q>0) {
   // Keep the invoice and landed charges at acquisition cost. Only stock
   // and the corresponding variance are adjusted to the approved rate.
   const delta=mulDiv(owned(i),cost.rate,1000)-i.value;
   const account=e.type==='purchase'
    ? e.postedCompanyAccounts?.defaultPurchasePriceVarianceAccount || cost.varianceAccount || '5200'
    : e.postedCompanyAccounts?.stockAdjustmentAccount || cost.stockAdjustmentAccount || '515';
   variance(e,i,delta,account);
   i.value=safeAdd(i.value,delta);
   v=safeAdd(v,delta);
  }
  materialMoves.push({
   ...(cost && {standardRate:cost.rate}),
   ...(cost && ['purchase','stock_receipt'].includes(e.type) && {acquisitionValue}),
   ...(e.revaluation && {revaluation:true}),
   ...(e.valuationReset && {valuationReset:true,resetValue:e.resetValue}),
   ...(e.conversion && {conversion:e.conversion}),
   ...(e.postedStockNote && {stockNote:{kind:e.postedStockNote.kind,code:e.postedStockNote.code,phase:e.postedStockNote.phase}}),
   ...(e.recoveredFrom && {recoveredFrom:e.recoveredFrom}),
   ...(e.originNote && {originNote:e.originNote}),
   ...(e.rejected && {rejected:true}),
   ...(e.deliveryValue!==undefined && {deliveryValue:e.deliveryValue}),
   date:e.date, ref:e.ref, type:e.type, item:i.code, location:e.location, to:e.to ?? '', flock:e.flock ?? '',
   ...(e.type === 'return_item' ? {invoice:e.invoice} : {}),
   ...(e.lineNo ? {lineNo:e.lineNo} : {}),
   ...(e.saleLineNo ? {saleLineNo:e.saleLineNo,...(e.bundle ? {bundle:e.bundle} : {packaging:true})} : {}),
   enteredQty:e.qty, uom:e.uom, ...(e.formula ? {formula:e.formula} : {factor:e.factor ?? '1'}), stockQty:e.stockQty ?? e.qty,
   ...(e.ratio ? {ratio:e.ratio} : {}),
   ...(transferValue !== undefined ? {transferValue} : {}),
   ...(landedCost ? {landedCost} : {}),
   qty:q, value:v, balance:i.qty, balanceValue:i.value,
  });
  posting?.movement(materialMoves.at(-1));
 }
 const availableTotal = row => row.total - (row.returned ?? 0) + (row.adjusted ?? 0);
 const remainingTax = r => r.tax + (r.adjustedTax ?? 0) - (r.returnedTax ?? 0);
 const remainingNet = r => availableTotal(r) - remainingTax(r);
 function recordSaleIssue(e,i,qty,cost) {
  pair(e.date,e.ref,t('تكلفة مبيعات الأصناف'),'518',STOCK[i.group],cost,e.flock);
  movement(e,i,-qty,-cost);
  itemCogs = safeAdd(itemCogs,cost);
  farmExpense = safeAdd(farmExpense,cost);
 }
 function postPackaging(e) {
  // Traceability uses (ref,lineNo). Keep these issues outside the invoice
  // line range and out of the returnable goods map. Voiding skips both.
  const saleLineNo = e.lineNo ?? 1;
  e.postedPackaging?.forEach((row,index) => {
   const lineNo = maxInvoiceLines + (saleLineNo-1)*maxPackagingRows + index+1;
   const issue = {...row,type:'consume',saleLineNo,lineNo,date:e.date,ref:e.ref,flock:e.flock};
   const i = inventory(issue), qty = quantity(issue.qty);
   recordSaleIssue(issue,i,qty,remove(i,issue.location,qty));
  });
 }
 function postLandedCharges(e,i,qty,receiptValue) {
   const key = lineKey(e.ref,e.lineNo);
   let landedCost = 0;
   for (const {line,voucher} of chargesByReceipt.get(key) ?? []) {
    if (line.item !== i.code || line.location !== e.location || line.date !== e.date ||
        line.qty !== qty || line.value !== receiptValue)
     fail('تغيّرت بيانات الاستلام المرتبط بسند تكلفة الوصول.');
    const {journalRef} = voucher;
    landedCost = safeAdd(landedCost,line.amount);
    if (periodicSources) periodicSources.add(journalRef);
    const credits = voucher.charges
     ? voucher.charges.map((charge,index)=>[charge.account,0,line.shares[index]])
     : [[voucher.account,0,line.amount]];
    j(e.date,journalRef,t('سند تكلفة الوصول'),[[STOCK[i.group],line.amount,0],...credits]);
    for (const [account,,amount] of credits) if (accounts[account][1] === 'expense')
     farmExpense = safeAdd(farmExpense,-amount);
   }
   chargesByReceipt.delete(key);
   return landedCost;
 }
 // A physical line has one value pool. Both subsequent bills and unbilled
 // returns draw from it. Cumulative rounding settles the last minor unit.
 const physicalNotes=new Map();
 const orderBills=new Map();
 // A subcontract return follows its receipt, including revaluations from
 // backdated raw receipts. Quantity and value limits are independent per
 // main product, secondary product and consumed component.
 const contractLegs=new Map();
 function allocateContract(e,qty,output) {
  const {source,code}=e.postedStockNote;
  const leg=contractLegs.get(source);
  if (!leg || leg.event.conversion.voucher.slice(0,-7)!=='SC-'+code ||
      leg.event.type!==(output?'stock_receipt':'stock_issue') || e.item!==leg.event.item ||
      e.location!==leg.event.location || e.date<leg.event.date || qty>leg.qty-leg.used) invalidLine();
  const before=mulDiv(leg.value,leg.used,leg.qty);
  leg.used+=qty;
  return {original:leg.event,portion:mulDiv(leg.value,leg.used,leg.qty)-before};
 }
 function allocateNote(e,ref,units,phase) {
  const entry=physicalNotes.get(ref),marker=e.postedStockNote ?? e.postedStockBilling;
  const original=entry?.event, note=original?.postedStockNote;
  if (!note || note.code!==marker.code || note.kind!==marker.kind || note.phase!==phase ||
      e.item!==original.item || e.location!==original.location || e.date<original.date ||
      units<=0 || units>entry.qty-entry.used) invalidLine();
  entry.used+=units;
  const total=mulDiv(entry.value,entry.used,entry.qty), portion=total-entry.released;
  entry.released=total;
  return {portion,original};
 }
 const accruedReceipt=e=>e.postedCompanyAccounts?.stockReceivedButNotBilled || 'GRNI';
 function recognizeDelivery(e,original,portion) {
  const deferred=original.postedCompanyAccounts?.stockDeliveredButNotBilled;
  if (!deferred || !portion) return;
  pair(e.date,e.ref,t('تكلفة مبيعات الأصناف'),'518',deferred,portion);
  itemCogs=safeAdd(itemCogs,portion);
  farmExpense=safeAdd(farmExpense,portion);
 }
 // A direct invoice establishes the party balance and taxes only. Each
 // physical note subsequently settles a non-overlapping share of its lines.
 function matchOrderBill(e,purchase) {
  const note=e.postedStockNote;
  for (const part of note.prebilled ?? []) {
   const bill=orderBills.get(lineKey(part.ref,part.lineNo)),units=quantity(part.qty);
   const source=bill?.source,marker=source?.postedStockBilling;
   if (!marker || marker.code!==note.order || marker.index!==note.orderLine ||
       source.type!==(purchase?'purchase':'sale') || source.item!==e.item || source.location!==e.location ||
       source.date>e.date || units<=0 || units>bill.qty-bill.used || bill.matches.has(e.ref)) invalidLine();
   const {portion}=allocateNote(e,e.ref,units,purchase?'receipt':'delivery');
   const before=mulDiv(bill.value,bill.used,bill.qty);
   bill.used+=units;
   const invoiced=mulDiv(bill.value,bill.used,bill.qty)-before;
   bill.matches.set(e.ref,{original:e,qty:units,cost:portion,returned:0});
   if (purchase) {
    // Settle the exact account selected on each document even if company
    // defaults changed between posting the bill and receiving the goods.
    if (accruedReceipt(e)!==accruedReceipt(source) && invoiced)
     pair(e.date,e.ref,t('إشعار استلام'),accruedReceipt(e),accruedReceipt(source),invoiced);
    receiptDifference(e,invoiced-portion,e);
   } else recognizeDelivery(e,e,portion);
  }
 }
 function receiptDifference(e,diff,original) {
  if (!diff) return;
  const variance=e.postedCompanyAccounts?.defaultPurchasePriceVarianceAccount || original.postedCompanyAccounts?.defaultPurchasePriceVarianceAccount || 'PN1';
  const accrual=accruedReceipt(original);
  pair(e.date,e.ref,t('فروق أسعار المشتريات'),diff>0?variance:accrual,diff>0?accrual:variance,Math.abs(diff));
  if (accounts[variance][1]==='income') farmIncome=safeAdd(farmIncome,-diff);
  else farmExpense=safeAdd(farmExpense,diff);
 }
 function postPhysicalNote(e,i,qty) {
  const {phase,source,amount}=e.postedStockNote,loc=e.location,stock=STOCK[i.group];
  const register=value=>physicalNotes.set(e.ref,{event:e,qty,value,used:0,released:0});
  if (phase==='rejected' || phase==='rejected-return') {
   if ((i.rejected?.[loc] || 0)!==i.locations[loc]) fail('اختر مستودعًا مستقلًا للمرفوضات.');
   if (source) allocateNote(e,source,qty,'rejected');
   else register(0);
   const delta=source?-qty:qty;
   i.qty=safeAdd(i.qty,delta);
   i.locations[loc]=safeAdd(i.locations[loc],delta);
   i.rejected ??= {};
   i.rejected[loc]=i.locations[loc];
   i.rejectedQty=safeAdd(i.rejectedQty || 0,delta);
   movement({...e,rejected:true,type:source?'return_item':'stock_receipt',invoice:source},i,delta,0);
   return 0;
  }
  if (e.postedStockNote.kind==='stock-subcontract-order') {
   if (phase==='contract-return') {
    const {original,portion}=allocateContract(e,qty,true);
    const service=money(e.postedStockNote.serviceCredit ?? '0');
    const adjustment=original.postedCompanyAccounts?.stockAdjustmentAccount || '515';
    const expense=original.conversion.expenseAccount || '513';
    // Track the specific layer under FIFO/LIFO. On a moving-average pool
    // use the original receipt's cost unless intervening issues exhausted it.
    const held=owned(i),balance=i.value;
    let actual=remove(i,loc,qty,original);
    if (!layers && !standards && qty<held && portion<=balance) {
     i.value=balance-portion;
     actual=portion;
    }
    j(e.date,e.ref,t('مرتجع صنف'),[[stock,0,actual],[expense,service,0],
      [adjustment,Math.max(0,actual-service),Math.max(0,service-actual)]]);
    farmExpense=safeAdd(farmExpense,actual);
    movement({...e,type:'return_item',invoice:source},i,-qty,-actual);
    return actual;
   }
   if (phase!=='contract-recovery' && phase!=='contract-restock') invalidLine();
   const {original,portion}=allocateContract(e,qty,false);
   const value=phase==='contract-recovery'?0:portion;
   add(i,loc,qty,value);
   pair(e.date,e.ref,t('مرتجع صنف'),stock,original.postedCompanyAccounts?.stockAdjustmentAccount || '515',value);
   farmExpense=safeAdd(farmExpense,-value);
   movement({...e,recoveredFrom:source},i,qty,value);
   return value;
  }
  if (phase==='receipt') {
   const value=money(e.amount),receipt={...e,type:'purchase'};
   register(value);
   pair(e.date,e.ref,t('إشعار استلام'),stock,accruedReceipt(e),value);
   matchOrderBill(e,true);
   const landed=postLandedCharges(receipt,i,qty,value),gross=safeAdd(value,landed);
   // Layers identify a purchase by object identity. Keep the same key for
   // both an unbilled return and a later invoice credit against this line.
   add(i,loc,qty,gross,e);
   movement(receipt,i,qty,gross,undefined,landed);
   return gross;
  }
  if (phase==='delivery') {
   const value=remove(i,loc,qty);
   register(value);
   const delivery={...e,type:'sale',deliveryValue:money(amount)};
   const deferred=e.postedCompanyAccounts?.stockDeliveredButNotBilled;
   if (deferred) {
    pair(e.date,e.ref,t('مخزون مسلّم دون فاتورة'),deferred,stock,value);
    movement(delivery,i,-qty,-value);
   } else recordSaleIssue(delivery,i,qty,value);
   matchOrderBill(e,false);
   return value;
  }
  const purchase=phase==='purchase-return';
  const {portion,original}=allocateNote(e,source,qty,purchase?'receipt':'delivery');
  const reversal={...e,type:'return_item',invoice:source};
  if (purchase) {
   const actual=remove(i,loc,qty,original);
   pair(e.date,e.ref,t('مرتجع مشتريات'),accruedReceipt(original),stock,actual);
   receiptDifference(e,actual-portion,original);
   movement(reversal,i,-qty,-actual);
   return actual;
  }
  add(i,loc,qty,portion);
  const deferred=original.postedCompanyAccounts?.stockDeliveredButNotBilled;
  pair(e.date,e.ref,t('مرتجع مبيعات'),stock,deferred || '518',portion);
  if (!deferred) {
   farmExpense=safeAdd(farmExpense,-portion);
   itemCogs=safeAdd(itemCogs,-portion);
  }
  movement(reversal,i,qty,portion);
  return portion;
 }
 function postLine(e, net, pricing) {
  const qty = e.item && quantity(e.stockQty ?? e.qty);
  if (e.postedStockBilling?.direct) {
   const i=inventory(e),purchase=e.type==='purchase';
   const value=safeAdd(net,pricing?.valuation ?? 0);
   orderBills.set(lineKey(e.ref,e.lineNo),{source:e,qty,value,used:0,matches:new Map()});
   if (purchase) vendor(e,net,accruedReceipt(e),e.party,'211','',pricing);
   else {
    customer(e,net,'405',e.party,'',pricing);
    itemSales=safeAdd(itemSales,net);
    farmIncome=safeAdd(farmIncome,net);
   }
   return i.name;
  }
  if (e.postedSource) {
   const purchase=e.type==='purchase',i=inventory(e);
   const {portion,original}=allocateNote(e,e.postedSource,qty,purchase?'receipt':'delivery');
   if (purchase) {
    vendor(e,net,accruedReceipt(original),e.party,'211','',pricing);
    receiptDifference(e,safeAdd(net,pricing?.valuation ?? 0)-portion,original);
   } else {
    recognizeDelivery(e,original,portion);
    customer(e,net,'405',e.party,'',pricing);
    itemSales=safeAdd(itemSales,net);
    farmIncome=safeAdd(farmIncome,net);
   }
   returnable.set(lineKey(e.ref,e.lineNo),{source:e,cost:purchase?-portion:portion,original});
   return i.name;
  }
  if (e.type === 'purchase') {
   const i = inventory(e);
   const receiptValue = safeAdd(net,pricing?.valuation ?? 0);
   vendor(e,net,STOCK[i.group],e.party,'211','',pricing);
   const landedCost=postLandedCharges(e,i,qty,receiptValue);
   const cost = safeAdd(receiptValue,landedCost);
   add(i,e.location,qty,cost,e);
   movement(e,i,qty,cost,undefined,landedCost);
   return i.name;
  }
  if (e.product === 'item') {
   const source = e.flock ? flock(e).code : '';
   let name;
   if (e.postedBundle) {
    // A virtual parent earns the sale once. Each component is picked from
    // its own valuation layers, and follows its own inventory account.
    name = e.postedBundle.name;
    const costs = bundleComponents(e).map(part=>{
     const issue = {...part,type:'sale',date:e.date,ref:e.ref};
     const item = inventory(issue);
     return {issue,item,cost:remove(item,issue.location,part.units)};
    });
    customer(e,net,'405',e.party,source,pricing);
    for (const {issue,item,cost} of costs) recordSaleIssue(issue,item,issue.units,cost);
    returnable.set(lineKey(e.ref,e.lineNo),{source:e,components:costs});
   } else {
    const i = inventory(e);
    name = i.name;
    const cost = remove(i,e.location,qty);
    customer(e,net,'405',e.party,source,pricing);
    recordSaleIssue(e,i,qty,cost);
    postPackaging(e);
   }
   itemSales = safeAdd(itemSales,net);
   farmIncome = safeAdd(farmIncome,net);
   return name + ' · ' + e.party;
  }
  const f = flock(e), r = row(f);
  if (e.product === 'eggs') {
   const n = e.eggItem ? Number(e.stockQty) : eggCount(e.qty,e.pack);
   eggsOut(f,n);
   r.sold = safeAdd(r.sold,n);
   r.sales = safeAdd(r.sales,net);
   customer(e,net,'401',e.party,f.code,pricing);
  } else {
   r.manure = safeAdd(r.manure,net);
   customer(e,net,'402',e.party,f.code,pricing);
  }
  postPackaging(e);
  return f.code + ' · ' + e.party;
 }
 function linePrice(e) {
  if (e.invoiceRateRef) return ledgersByBook.fx.priceInvoice(e);
  const base = unitAmount(invoiceItemCode(e) ? quantity(e.qty) : integer(e.qty)*1000,rate(e.price));
  return {net:e.type === 'purchase' ? safeAdd(base,money(e.freight)) : base};
 }
 function postInvoice(e) {
  if (!isLineInvoice(e) && !e.postedSalesTax && !e.postedPurchaseTax && !e.postedItemTax && !e.itemTaxTemplate) {
   const pricing = linePrice(e);
   return postLine(e,pricing.net,pricing.foreign ? pricing : undefined);
  }
  const templates=postedTemplates(e);
  const rows = (e.lines ?? [e]).map((line,i) => {
   if (line.itemTaxTemplate && !e.postedItemTax?.some(t=>t.code===line.itemTaxTemplate)) invalidLine();
   const item = {...line,type:e.type,date:e.date,party:e.party,ref:e.ref,invoiceRateRef:e.invoiceRateRef};
   if (e.postedCompanyAccounts) item.postedCompanyAccounts=e.postedCompanyAccounts;
   if (e.postedStockBilling?.direct) {
    const {kind,code,orderLines}=e.postedStockBilling,index=orderLines?.[i];
    if (!code || !Number.isSafeInteger(index) || index<0 || !Array.isArray(e.lines) ||
        kind!==(e.type==='sale'?'stock-sales-order':'stock-purchase-order')) invalidLine();
    item.postedStockBilling={direct:true,kind,code,index};
   } else if (e.postedStockBilling) {
    item.postedSource=e.postedStockBilling.sources[i];
    const {kind,code,sourceCodes}=e.postedStockBilling;
    if (sourceCodes && (!Array.isArray(sourceCodes) || sourceCodes.length!==e.lines.length || !sourceCodes[i])) invalidLine();
    item.postedStockBilling={kind,code:sourceCodes?.[i] ?? code};
    if (!item.postedSource) invalidLine();
   }
   const price = linePrice(item);
   return {item,foreign:price.foreign,net:price.foreign?.net ?? price.net,vat:scale(line.taxRate ?? 0,2,'نسبة الضريبة'),
    qty:line.qty,template:templates[i]};
  });
  const f = rows[0].foreign;
  const priced = priceLines(rows,f?.precision ?? basePrecision,scale(f?.fxRate ?? 1,6,'سعر الصرف',false),basePrecision);
  if (!priced || priced.lines.some(row => (!row.net || !row.bookNet) &&
    (e.lines || f || row.tax || Number(e.price)))) invalidLine();
  // A percentage-only default must not block a free domestic delivery.
  // A discount that consumes a positive payable is a different case.
  if (e.type==='purchase' && (e.postedPurchaseTax || e.postedItemTax) && priced.lines.some(row=>(row.net || row.charges?.some(Boolean)) &&
      (row.total<=0 || row.bookNet+row.bookTax<=0))) invalidLine();
  if (!e.lines) {
   const line=priced.lines[0];
   const foreign=f && {...f,net:line.net,tax:line.tax,total:line.total,balance:line.total,charges:line.charges,
    ...(line.valuation!==undefined && {valuation:line.valuation})};
   return postLine(e,line.bookNet,{tax:line.bookTax,charges:line.bookCharges,valuation:line.bookValuation,template:rows[0].template,foreign});
  }
  const header = dimensions;
  const lines = priced.lines.map((amount,i) => {
   const {item,foreign} = rows[i];
   const {net,tax,total,bookNet,bookTax} = amount;
   dimensions = lineScope(header,item);
   postLine(item,bookNet,{tax:bookTax,charges:amount.bookCharges,valuation:amount.bookValuation,template:rows[i].template});
   return {...e.lines[i],net:bookNet,tax:bookTax,total:bookNet+bookTax,
    ...(amount.bookCharges && {charges:amount.bookCharges}),
    ...(amount.bookValuation!==undefined && {valuation:amount.bookValuation}),
    ...(foreign ? {foreign:{currency:foreign.currency,precision:foreign.precision,fxRate:foreign.fxRate,
      rateRef:foreign.rateRef,freight:foreign.freight,net,tax,total,...(amount.charges && {charges:amount.charges}),
      ...(amount.valuation!==undefined && {valuation:amount.valuation})}} : {})};
  });
  dimensions = header;
  const foreign = f ? {...f,net:priced.net,tax:priced.tax,total:priced.total,balance:priced.total,
   ...(priced.valuation!==undefined && {valuation:priced.valuation}),
   freight:rows.reduce((n,r) => safeAdd(n,r.foreign.freight),0)} : undefined;
  const sale = e.type === 'sale';
  invoice(e,priced.bookNet,partyAccount(e,sale?'ar':'ap'),e.party,sale ? 'ar' : 'ap',{tax:priced.bookTax,foreign});
  invoices.get(e.ref).lines = lines;
  if (priced.bookValuation!==undefined) invoices.get(e.ref).valuation=priced.bookValuation;
  return t('بنود الفاتورة') + ' · ' + lines.length;
 }

 // A value note changes the open receivable/payable without changing physical
 // quantities. The issuer is the seller, including for notes from suppliers.
 function postNote(e) {
  const bill = byRef(invoices,e.invoice,'الفاتورة');
  if (e.postedStockNote?.phase==='contract-credit') {
   const {code,source,kind}=e.postedStockNote;
   const leg=contractLegs.get(source);
   const credit=money(e.amount);
   if (kind!=='stock-subcontract-order' || e.type!=='credit_note' || source+'-FEE'!==e.invoice ||
       leg?.event.conversion.voucher!==source || source.slice(0,-7)!=='SC-'+code ||
       bill.side!=='ap' || !leg.event.conversion.expenseAccount || bill.date>e.date) invalidLine();
   const paid=money(e.postedStockNote.supplierCredit ?? '0');
   if (paid>bill.paid || paid!==Math.max(0,credit-bill.balance))
    fail('تغيّر توزيع أجرة المقاول بين الفاتورة ورصيد المورّد. راجع السداد والمرتجع.');
   const applied=credit-paid;
   bill.balance-=applied;
   bill.adjusted=safeAdd(bill.adjusted ?? 0,-credit);
   const lines=[[bill.account,applied,0],[leg.event.conversion.expenseAccount,0,credit]];
   if (paid) {
    bill.paid-=paid;
    bill.supplierCredit=safeAdd(bill.supplierCredit ?? 0,paid);
    lines.push([ledgersByBook.collections.supplierCredit(e,bill,paid),paid,0]);
   }
   j(e.date,e.ref,t('إشعار دائن')+' · '+e.invoice,lines);
   farmExpense=safeAdd(farmExpense,-credit);
   notes.push({ref:e.ref,date:e.date,type:e.type,invoice:e.invoice,note:e.note,lineNo:1,side:'ap',
    party:bill.party,net:credit,total:credit,tax:0,taxRate:'0',...(paid && {supplierCredit:paid})});
   return credit;
  }
  const source = originals.get(e.invoice);
  const lineNo = e.lineNo ?? 1;
  const line = bill.lines ? bill.lines[e.lineNo-1] : lineNo === 1 && bill;
  if (!source || !line || source.date > e.date) invalidLine();
  const item = bill.lines ? line : source;
  const credit = e.type === 'credit_note', sign = credit ? -1 : 1;
  const f = line.foreign, amounts = f ?? line;
  const taxRate = line.taxRate ?? '0';
  const originalNet = scale(e.amount,f?.precision ?? basePrecision,'المبلغ',false,MAX*10);
  if (credit && originalNet > remainingNet(amounts)) fail('قيمة الإشعار تتجاوز المتبقي من البند أو رصيد الفاتورة.');
  const last = credit && originalNet === remainingNet(amounts);
  const template=bill.side==='ap' ? postedTemplate(source,line) : undefined;
  const original=purchaseAdjustment(template,amounts,originalNet,credit);
  const originalTax = original ? original.tax : last ? remainingTax(amounts) : line.charges ?
   mulDiv(originalNet,credit?remainingTax(amounts):amounts.tax,credit?remainingNet(amounts):amounts.net) :
   mulDiv(originalNet,scale(taxRate,2,'نسبة الضريبة'),10000);
  const originalTotal = safeAdd(originalNet,originalTax);
  const micros = f && scale(f.fxRate,6,'سعر الصرف',false);
  const net = last ? remainingNet(line) : f ? toHalalas(originalNet,f.precision,micros,basePrecision) : originalNet;
  if (!net || net<0) invalidLine();
  const change=f ? purchaseAdjustment(template,line,net,credit) : original;
  const tax = change ? change.tax : last ? remainingTax(line) : f && line.charges && credit && remainingTax(amounts) ?
   mulDiv(originalTax,remainingTax(line),remainingTax(amounts)) :
   f ? toHalalas(originalTax,f.precision,micros,basePrecision) : originalTax;
  if (tax == null || (change ? !change.valid || !original.valid : tax < 0 || originalTax < 0)) invalidLine();
  const total = safeAdd(net,tax);
  if (total<=0 || originalTotal<=0) invalidLine();
  // A backdated return or a void must never redistribute the last cent of a
  // previously issued note. Offsetting charges can change while tax stays
  // unchanged, so compare their individual amounts in both currencies.
  const changed=(saved,current)=>saved && (saved.length!==current?.length || saved.some((n,i)=>current[i]!==n));
  if (e.postedNote && (e.postedNote.net !== net || e.postedNote.tax !== tax ||
      changed(e.postedNote.charges,change?.charges) || changed(e.postedNote.originalCharges,original?.charges) ||
      e.postedNote.originalNet !== originalNet || e.postedNote.originalTax !== originalTax))
   fail('ستغيّر الحركة قيمة إشعار سابق. راجع ترتيب الإشعارات والمرتجعات.');
  const applyAdjustment = (row,sourceLine,total,tax) => {
   if (credit && (total > row.balance || (!change && tax > remainingTax(sourceLine)) || total-tax > remainingNet(sourceLine)))
    fail('قيمة الإشعار تتجاوز المتبقي من البند أو رصيد الفاتورة.');
   row.balance = safeAdd(row.balance,sign*total);
   for (const target of new Set([row,sourceLine])) {
    target.adjusted = safeAdd(target.adjusted ?? 0,sign*total);
    target.adjustedTax = safeAdd(target.adjustedTax ?? 0,sign*tax);
   }
  };
  const extras=bill.side==='ar' ? adjustCharges(source,line,tax,sign) :
   change ? purchaseChargeLines(template,change.charges,sign,false) : [['113',credit?0:tax,credit?tax:0]];
  if (change) {
   line.chargeBalances=change.balances;
   if (f) f.chargeBalances=original.balances;
  }
  applyAdjustment(bill,line,total,tax);
  if (f) {
   applyAdjustment(bill.foreign,f,originalTotal,originalTax);
   if ((bill.balance === 0) !== (bill.foreign.balance === 0)) invalidLine();
  }
  const desc = t(TYPES[e.type]) + ' · ' + e.invoice;
  const sale = bill.side === 'ar';
  const saved=source.postedCompanyAccounts;
  const account = !sale ? saved?.defaultPurchasePriceVarianceAccount || 'PN1' :
   saved?.defaultIncomeAccount || (item.product === 'item' ? '405' : item.product === 'eggs' ? '401' : '402');
  const direction = (a,n) => [a,Math.max(0,n),Math.max(0,-n)];
  const factor = sale ? sign : -sign;
  j(e.date,e.ref,desc,[direction(bill.account,factor*total),...extras,
   direction(account,-factor*net)],item.flock ?? '');
  if (!sale) farmExpense = safeAdd(farmExpense,sign*net);
  else if (item.product === 'item') {
   itemSales = safeAdd(itemSales,sign*net);
   farmIncome = safeAdd(farmIncome,sign*net);
  } else {
   const r = row(flock(item)), key = item.product === 'eggs' ? 'sales' : 'manure';
   r[key] = safeAdd(r[key],sign*net);
  }
  const {ref,date,type,invoice,note} = e;
  notes.push({ref,date,type,invoice,note,lineNo,side:bill.side,party:bill.party,net,tax,total,taxRate,
   ...(line.charges && {charges:change?.charges ?? extras.map(([,d,c])=>d+c)}),
   ...(f ? {foreign:{currency:f.currency,precision:f.precision,fxRate:f.fxRate,rateRef:f.rateRef,
    net:originalNet,tax:originalTax,total:originalTotal,...(original && {charges:original.charges})}} : {})});
  return total;
 }
 function postReturn(e) {
  const id=lineKey(e.invoice,e.lineNo),direct=orderBills.get(id);
  const match=direct?.matches.get(e.postedOrderSource);
  if (direct && !match) invalidLine();
  const { source, cost, components, original: physical } = direct ?
    {source:direct.source,original:match.original}:returnable.get(id) ?? {};
  if (source?.lineNo && !e.lineNo) invalidLine();
  snapshotReturn(e, source);
  if (physical) e.originNote=physical.ref;
  const bill = byRef(invoices, e.invoice, 'الفاتورة');
  const item = components ? undefined : inventory(e), stock = item && STOCK[item.group];
  const line = bill.lines ? bill.lines[e.lineNo-1] : bill;
  const full = quantity(source.qty), before = quantity(line.returnedQty ?? '0');
  const after = safeAdd(before, quantity(e.qty)), units = quantity(e.stockQty);
  let matchedCost;
  if (match) {
   if (units>match.qty-match.returned) invalidLine();
   const prior=mulDiv(match.cost,match.returned,match.qty);
   match.returned+=units;
   matchedCost=mulDiv(match.cost,match.returned,match.qty)-prior;
  }
  if (after > full) fail('كمية المرتجع تتجاوز كمية الفاتورة.');
  // Round cumulative shares, so the final credit includes every last halala
  // of the original tax, price, freight and cost even across several returns.
  const share = value => mulDiv(value, after, full) - mulDiv(value, before, full);
  const template=bill.side==='ap' ? postedTemplate(originals.get(e.invoice),line) : undefined;
  const net=share(line.net);
  const change=purchaseAdjustment(template,line,net,true,share);
  const tax=change?.tax ?? share(line.tax), total=safeAdd(net,tax);
  if (total<=0 || (after < full && total + (line.returned ?? 0) === line.total) ||
      net > remainingNet(line) || (change ? !change.valid : tax > remainingTax(line)))
   fail('راجع كمية المرتجع ودقة قيمة الفاتورة.');
  const original=line.foreign && purchaseAdjustment(template,line.foreign,share(line.foreign.net),true,share);
  if (line.foreign && (share(line.foreign.net) > remainingNet(line.foreign) ||
      (original ? !original.valid : share(line.foreign.tax) > remainingTax(line.foreign))))
   fail('راجع كمية المرتجع ودقة قيمة الفاتورة.');
  const foreign = bill.foreign ? ledgersByBook.fx.creditInvoice(e, bill, share, total, line.foreign,original?.tax) : null;
  if (change) line.chargeBalances=change.balances;
  if (original) {
   line.foreign.chargeBalances=original.balances;
   Object.assign(foreign,{charges:original.charges,valuation:original.valuation});
  }
  const refund = foreign?.bookRefund ?? (e.refundAmount ? money(e.refundAmount) : 0);
  if (refund > bill.paid-(bill.discounted ?? 0) || refund > total) fail('المبلغ يتجاوز الرصيد المتاح.');
  const discountReversal=foreign ? (foreign.bookDiscountReversal ?? 0) : returnDiscount(bill,total,refund);
  const cleared=refund+discountReversal;
  if (total - cleared > bill.balance) fail('قيمة المرتجع تتجاوز الرصيد غير المسدد للفاتورة.');
  const extras=bill.side==='ar' ? adjustCharges(originals.get(e.invoice),line,tax,-1) :
   change ? purchaseChargeLines(template,change.charges,-1,true) : [['113',0,tax]];
  line.returnedQty = String(after / 1000);
  if (line !== bill) {
   line.returned = safeAdd(line.returned ?? 0,total);
   line.returnedTax = safeAdd(line.returnedTax ?? 0,tax);
   if (foreign) {
    if (foreign.total > availableTotal(line.foreign)) invalidLine();
    line.foreign.returned = safeAdd(line.foreign.returned ?? 0,foreign.total);
    line.foreign.returnedTax = safeAdd(line.foreign.returnedTax ?? 0,foreign.tax);
   }
  }
  if (foreign) bill.foreign.returnedTax = safeAdd(bill.foreign.returnedTax ?? 0,foreign.tax);
  bill.returned = safeAdd(bill.returned ?? 0, total);
  bill.returnedTax = safeAdd(bill.returnedTax ?? 0, tax);
  bill.balance -= total - cleared;
  bill.paid -= cleared;
  const discountLines=[];
  if (discountReversal) {
   const amounts=new Map();
   for (const {discountAccount,baseDiscounted} of bill.paymentAllocations) {
    if (baseDiscounted) amounts.set(discountAccount,safeAdd(amounts.get(discountAccount) ?? 0,baseDiscounted));
   }
   for (const [account,value] of amounts) {
    const credit=bill.side==='ar'?value:-value;
    discountLines.push([account,Math.max(0,-credit),Math.max(0,credit)]);
    if (accounts[account][1]==='income') farmIncome=safeAdd(farmIncome,credit);
    if (accounts[account][1]==='expense') farmExpense=safeAdd(farmExpense,-credit);
   }
   delete bill.discounted;
   delete bill.paymentAllocations;
  }
  if (refund) bill.refunded = safeAdd(bill.refunded ?? 0, refund);
  const desc = t(TYPES[e.type]) + ' · ' + e.invoice;
  if (bill.side === 'ar') {
   const credits = [];
   let restored = 0;
   const parts = components ? bundleComponents(e) : [e];
   for (const [index,part] of parts.entries()) {
    const component = components?.[index];
    const target = component?.item ?? item;
    const amount = matchedCost ?? share(component?.cost ?? cost);
    const received = component ? part.units : units;
    add(target,e.location,received,amount);
    restored = safeAdd(restored,amount);
    credits.push([STOCK[target.group],amount,0]);
    movement(component ? {...part,ref:e.ref,date:e.date,type:e.type,invoice:e.invoice} : e,
      target,received,amount);
   }
   j(e.date, e.ref, desc, [
    [originals.get(e.invoice).postedCompanyAccounts?.defaultIncomeAccount || '405', net, 0], ...extras, [bill.account, 0, total-cleared], ...discountLines, ...credits, ['518', 0, restored],
    ...(refund ? [[e.cashAccount,0,refund]] : []),
   ]);
   itemSales = safeAdd(itemSales, -net);
   farmIncome = safeAdd(farmIncome, -net);
   itemCogs = safeAdd(itemCogs, -restored);
   farmExpense = safeAdd(farmExpense, -restored);
  } else {
   // Supplier credit uses invoice cost. The inventory method determines the cost released.
   const removed = remove(item, e.location, units, physical ?? source), variance = removed - net - (change?.valuation ?? 0);
   j(e.date, e.ref, desc, [
    [bill.account, total-cleared, 0], ...discountLines, ...extras, [stock, 0, removed],
    ...(refund ? [[e.cashAccount,refund,0]] : []),
    [originals.get(e.invoice).postedCompanyAccounts?.defaultPurchasePriceVarianceAccount || '5200', Math.max(variance, 0), Math.max(-variance, 0)],
   ]);
   movement(e, item, -units, -removed);
   farmExpense = safeAdd(farmExpense, variance);
  }
  const { ref, date, invoice, location, qty, stockQty } = e;
  returns.push({ ref, date, invoice, item: e.item, location, qty, stockQty, net, tax, total, side: bill.side,
    ...(line.charges && {charges:change?.charges ?? extras.map(([,d,c])=>d+c)}),
    ...(change && {valuation:change.valuation}),
    ...(e.lineNo ? {lineNo:e.lineNo} : {}),
    ...(discountReversal && {discountReversal}),
    ...(foreign ? {foreign} : {}), ...(refund ? {refund, cashAccount:e.cashAccount} : {}) });
  return total;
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
 function setVersion(a,e,affectsDepreciation = true) {
  a.versionRef = e.ref;
  a.versionDate = e.date;
  // A rename advances the edit version, but it never starts a new schedule.
  // Month-end shares, including earlier phases, keep their financial source.
  if (affectsDepreciation) depreciationRefs.set(a, e.ref);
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
  for (const key of ['capitalWorkInProgressAccount','accumulatedDepreciationAccount','depreciationExpenseAccount',
      'seriesForDepreciationEntry','depreciationCostCenter'])
   if (e.postedCompanyAccounts?.[key]) a[key]=e.postedCompanyAccounts[key];
  if (e.assetItem) a.assetItem = e.assetItem;
  assignHouses(a, assignment(e));
  setVersion(a,e);
  if (!opening) purchaseRefs.set(a, e.ref);
  assets.set(a.code, a);
  return a;
 }
 function editAsset(a, e) {
  if (a.disposed) fail('ألغِ قيد استبعاد الأصل قبل تعديل الأصل.');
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

  const construction=a.capitalWorkInProgressAccount || '130';
  const before = a.ready ? FIXED[a.category] : construction, after = a.ready ? FIXED[category] : construction;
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
   const offset = invoice?.account || '302';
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
  setVersion(a,e,financial || changed);
  return Math.abs(delta);
 }
 function activate(a,d){
  if (a.ready) fail('الأصل جاهز مسبقًا');
  if (a.residual > a.cost) fail('المتبقي يتجاوز تكلفة الأصل');
  if (revisions.has(a)) validateAsset(a.category, a.cost, a.residual, a.lifeMonths, a.accumulated);
  a.ready = d;
  a.end = addMonths(d, a.lifeMonths);
 }
 // A write-off closes only the residual debt. It never creates a receipt,
 // payment or tax adjustment, even if a partially paid bill is written off.
 function applyWriteOff(e,lines) {
  const {side,refs,foreign} = e.postedWriteOff;
  const ar = side==='ar';
  const offset = lines.at(-1)[0];
  if (e.opening || e.transfer || !['ar','ap'].includes(side) || !Array.isArray(refs) ||
      refs.length!==lines.length-1 || new Set(refs).size!==refs.length ||
      (foreign!==undefined && (!Array.isArray(foreign) || foreign.length!==refs.length)) ||
      !postable.has(offset) || accounts[offset][1] !== (ar?'expense':'income'))
   fail('راجع حساب الشطب وبنود الفواتير المختارة.');
  const loans = ledgersByBook.collections.financedInvoices();
  for (const [i,ref] of refs.entries()) {
   const bill = invoices.get(ref);
   const [account,debit,credit] = lines[i];
   if (originals.get(ref)?.type !== (ar?'sale':'purchase') || !bill?.balance ||
       bill.side!==side || bill.account!==account || (ar?credit:debit)!==bill.balance || loans.has(ref))
    fail('اختر فاتورة مستحقة دون تمويل قائم أو حركات لاحقة لشطب كامل رصيدها.');
   const f = bill.foreign, snapshot = foreign?.[i];
   if (!!f!==!!snapshot || f && (!f.balance || f.balance!==snapshot.amount || f.currency!==snapshot.currency ||
       f.precision!==snapshot.precision || f.rateRef!==snapshot.rateRef))
    fail('تغيّر رصيد الفاتورة {ref}. اجلب فواتير الشطب مجددًا.',{ref});
   if (f) {
    f.writtenOff = f.balance;
    f.balance = 0;
   }
   bill.writtenOff = bill.balance;
   bill.writeOffRef = e.ref;
   bill.balance = 0;
  }
 }
 function disposal({asset,lossAccount},day) {
  const a=assets.get(asset);
  if (!a?.ready || a.ready>day || a.disposed || !postable.has(lossAccount) || accounts[lossAccount][1]!=='expense')
   fail('اختر أصلًا جاهزًا لم يُستبعد وحساب مصروف لخسارة الاستبعاد.');
  const scope=dimensions;
  dimensions=undefined;
  depreciation(a,day);
  dimensions=scope;
  const rows=[[a.accumulatedDepreciationAccount || '139',a.accumulated,0],[lossAccount,a.cost-a.accumulated,0],[FIXED[a.category],0,a.cost]];
  return {versionRef:a.versionRef,lines:rows.filter(([,dr,cr])=>dr || cr)};
 }
 function disposeAsset(e,lines) {
  const {asset,lossAccount,versionRef}=e.postedDisposal;
  const expected=disposal(e.postedDisposal,e.date);
  if (e.transfer || e.opening || e.postedPeriodic || e.postedWriteOff || e.postedWithholding ||
      expected.versionRef!==versionRef || lines.length!==expected.lines.length ||
      expected.lines.some((row,i)=>row.some((value,k)=>lines[i][k]!==value)))
   fail('تغيّرت بيانات الأصل أو مبالغ الاستبعاد. أعد احتساب القيد.');
  assets.get(asset).disposed={date:e.date,ref:e.ref,lossAccount};
 }
 // A closing transfer is an explicit manual journal. A monthly report lock
 // or the date of an ordinary transaction cannot change its classification.
 function checkClosing(e,lines) {
  const invalid = () => fail('اختر بنود إيرادات أو مصروفات مع حساب حقوق ملكية بعملة الشركة، دون أطراف أو مراجع أو استقطاع.');
  if (e.opening || e.transfer || e.postedPeriodic || e.postedDisposal ||
      e.postedWithholding || e.postedWriteOff || e.paymentMode || e.journalTemplate) invalid();
  const remaining = new Map();
  let equityAccount, equitySide;
  for (const [account,debit,credit] of lines) {
   const group = accounts[account][1];
   if (group==='equity') {
    if (equityAccount && (equityAccount!==account || equitySide!==!!debit)) invalid();
    equityAccount = account;
    equitySide = !!debit;
    continue;
   }
   if (group!=='income' && group!=='expense') invalid();
   const before = remaining.get(account) ?? balances[account];
   const transfer = credit-debit;
   if (Math.sign(before)!==Math.sign(transfer) || Math.abs(transfer)>Math.abs(before))
    fail('يجب أن يخفض قيد الإقفال رصيد الحساب {account} دون أن يتجاوزه.',{account});
   remaining.set(account,before-transfer);
  }
  if (!equityAccount || !remaining.size) invalid();
 }
 function checkPeriodic(e,lines) {
  if (!periodicFrom || e.date<periodicFrom)
   fail('الجرد المستمر ساري في هذا التاريخ. لا يُسمح بقيد مخزون دوري.');
  const {scope,offset} = e.postedPeriodic;
  if (e.postedWriteOff || e.postedWithholding || e.transfer || e.opening ||
      !postable.has(offset) || !['expense','income'].includes(accounts[offset][1]))
   fail('اختر حساب فروق صالحًا للمخزون الدوري.');
  const expected = periodicEntries(stockDifferences(stockValues(),balances,scope),offset);
  if (!expected.length || lines.length!==expected.length ||
      expected.some((row,i)=>row.some((value,k)=>value!==lines[i][k])))
   fail('تغيّر فرق المخزون أو تمت تسويته. أعد احتساب الأرصدة قبل الاعتماد.');
  for (const [account] of expected) stockSettlements.get(account)?.push(e.ref);
 }
 function apply(e){const q=()=>quantity(e.stockQty ?? e.qty), amt=()=>money(e.amount);let value=0,detail='';
  const writtenOff = invoices.get(e.invoice)?.writeOffRef;
  if (writtenOff && e.type!=='electronic_record')
   fail('الفاتورة مشطوبة بالقيد {ref}. اعكس القيد أو ألغِه أولًا.',{ref:writtenOff});
  dimensions = ledgersByBook.setup.validate(e);
  const cash = e.cashAccount ?? '111';
  if (e.cashAccount && !cashAccounts.has(cash)) fail('اختر حسابًا نقديًا.');
  switch(e.type){
   default: {
    ({ value = 0, detail = '' } = ledgersByBook[bookFor.get(e.type)].apply(e));
    break;
   }
   case 'journal':
   case 'reverse_journal': {
    let lines;
    let closing = e.postedClosing;
    if (e.type === 'journal') {
     if (e.opening && (e.transfer || e.date !== start ||
         e.lines.some(l => !['asset','liability','equity'].includes(accounts[l.account]?.[1]))))
      fail('أدخل القيد الافتتاحي في تاريخ بداية التسجيل بحسابات الميزانية فقط.');
     lines = e.lines.map(({ account, debit, credit, ...scope }) => {
      if (!e.postedWriteOff && !e.postedPeriodic && !e.postedDisposal && !postable.has(account)) fail('لا يقبل الحساب {code} قيودًا يدوية.', { code: account });
      return [account, money(debit), money(credit), scope];
     });
     if (closing) checkClosing(e,lines);
     if (e.postedWriteOff) applyWriteOff(e,lines);
     if (e.postedPeriodic) checkPeriodic(e,lines);
     if (e.postedDisposal) disposeAsset(e,lines);
     if (e.postedWithholding) {
      const w = e.postedWithholding;
      const gross = lines.map(([account,debit,credit,scope])=>({account,debit,credit,scope}));
      const check = journalWithholding({...e,voucherType:'journal',party:w.party,withholding:w},
       gross,helpers.basePrecision,ledgersByBook.setup.definition(w.template));
      if (e.postedWriteOff || e.opening || e.transfer || !check ||
          ['taxable','gross','rate','tax','net','line'].some(k=>check[k]!==w[k]))
       fail('راجع مبلغ الاستقطاع وحساب المورد.');
      if (w.tax) {
       lines = withholdingRows(gross,w).map(l=>[l.account,l.debit,l.credit,l.scope ?? gross[w.line-1].scope]);
       ledgersByBook.collections.withholdJournal(e,w);
      }
     }
     // Reverse the exact posted lines, including their original offset
     // accounts, irrespective of later dimension changes.
     if (e.postedDimensionOffsets)
      lines = dimensionOffsetLines(lines,e.postedDimensionOffsets,accounts,postable,cashAccounts);
     if (!e.postedDisposal)
      reversible.set(e.ref,{lines,writeOff:e.postedWriteOff,withheld:e.postedWithholding?.tax,closing});
    } else {
     // Only the original, still-active entry supplies amounts for a reversal.
     const previous = reversible.get(e.journalRef);
     if (!previous) fail('القيد الأصلي غير متاح للعكس في هذا التاريخ.');
     closing = previous.closing;
     // Each later settlement uses the preceding GL balance. Undo them in
     // reverse order on the affected accounts, never across unrelated items.
     for (const [account] of previous.lines) if (stockSettlements.has(account)) {
      const stack = stockSettlements.get(account);
      if (stack.at(-1)!==e.journalRef) fail('اعكس تسوية المخزون الأحدث للحساب {account} أولًا.',{account});
      stack.pop();
     }
     if (previous.withheld) ledgersByBook.collections.reverseWithholding(e);
     for (const ref of previous.writeOff?.refs ?? []) {
      const bill = invoices.get(ref);
      if (bill.foreign) {
       bill.foreign.balance = bill.foreign.writtenOff;
       delete bill.foreign.writtenOff;
      }
      bill.balance = bill.writtenOff;
      delete bill.writtenOff;
      delete bill.writeOffRef;
     }
     lines = previous.lines.map(([account, debit, credit, scope]) => [account, credit, debit, scope]);
     reversible.delete(e.journalRef);
    }
    detail = e.journalRef ?? e.note;
    const description = t(TYPES[e.type]) + ' · ' + e.note;
    if (closing) {
     // Both sides affect the trial balance and equity, never operating profit.
     j(e.date,e.ref,description,lines);
     journal.at(-1).periodClosing = true;
    } else post(e.date,e.ref,description,lines);
    if (e.opening) recordOpening(journal.at(-1));
    for (const [, debit,, scope] of lines) if (!scope?.offsetDimension) value = safeAdd(value, debit);
    break;
   }
   case 'clearance': {
    const leg = cashLines.get(cashMovementKey(cash, e.transactionRef, e.lineNo));
    if (!leg) fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
    if (allocateBankAmount(leg, e, leg.amount)) leg.clearance = true;
    detail = e.lineNo ? e.transactionRef + ' · ' + e.lineNo : e.transactionRef;
    clearances.push({ ref: e.ref, date: e.date, transactionRef: e.transactionRef, cashAccount: cash,
      ...(e.lineNo && { lineNo: e.lineNo }), ...(e.allocatedAmount && { allocatedAmount:e.allocatedAmount }) });
    break;
   }
   case 'return_item':
    value = postReturn(e);
    detail = e.invoice;
    break;
   case 'open_cash':
    value = amt();
    pair(e.date, e.ref, t(TYPES[e.type]), cash, '302', value);
    recordOpening(journal.at(-1));
    break;
   case 'capital':value=amt();pair(e.date,e.ref,t(TYPES[e.type]),cash,'301',value);break;
   case 'draw':value=amt();pair(e.date,e.ref,t(TYPES[e.type]),'303',cash,value);break;
   case 'asset': {const a=newAsset(e);if(e.readyNow==='yes'||a.category==='land')activate(a,e.date);value=a.cost;vendor(e,value,a.ready?FIXED[a.category]:a.capitalWorkInProgressAccount || '130');detail=a.name;break}
   case 'asset_add':{const a=byRef(assets,e.asset,'الأصل');if(a.ready)fail('لا تضاف تكاليف إنشاء لأصل جاهز');value=amt();a.cost=safeAdd(a.cost,value);setVersion(a,e);vendor(e,value,a.capitalWorkInProgressAccount || '130');detail=a.name;break}
   case 'asset_ready':{const a=byRef(assets,e.asset,'الأصل');activate(a,e.date);setVersion(a,e);value=a.cost;pair(e.date,e.ref,t(TYPES[e.type]),FIXED[a.category],a.capitalWorkInProgressAccount || '130',value);detail=a.name;break}
   case 'asset_edit':{const a=byRef(assets,e.asset,'الأصل');value=editAsset(a,e);detail=a.name;break}
   case 'open_asset':{const a=newAsset(e,true);activate(a,e.date);value=a.cost;j(e.date,e.ref,t(TYPES[e.type]),[[FIXED[a.category],a.cost,0],[a.accumulatedDepreciationAccount || '139',0,a.accumulated],['302',0,a.cost-a.accumulated]]);detail=a.name;break}
   case 'flock': {
    const f=newFlock(e), freight=money(e.freight);
    value=unitAmount(f.count*1000,rate(e.price))+freight;
    f.rear=value;f.rearParts.chicks=value;vendor(e,value,'141',e.party,'211',f.code);
    traceCost(f,'rearing','chicks',value-freight,e.date,e.ref);
    traceCost(f,'rearing','transport',freight,e.date,e.ref);
    detail=f.code;break;
   }
   case 'open_flock':{const f=newFlock(e,true);value=amt();const loaded=money(e.accumulated),res=money(e.residual);if(e.producing==='yes'){if(e.lastDay<e.date||loaded+res>value)fail('رصيد أو مدة القطيع الافتتاحي غير صالح');f.ready=e.date;f.lastDay=e.lastDay;f.residual=res;f.gross=value;f.loaded=loaded;f.loadOpening=loaded;f.loadBase=value-loaded-res;f.loadStart=e.date;f.readyCount=null;j(e.date,e.ref,t(TYPES[e.type]),[['142',value,0],['149',0,loaded],['302',0,value-loaded]],f.code)}else{if(loaded||res)fail('قطيع التربية الافتتاحي لا يحتوي مجمع تحميل أو استبعاد');f.rear=value;f.rearParts.opening=value;pair(e.date,e.ref,t(TYPES[e.type]),'141','302',value,f.code)}detail=f.code;break}
   case 'ready':{const f=flock(e,true);if(f.ready)fail('القطيع جاهز مسبقًا');if(e.lastDay<e.date||!f.count)fail('تاريخ النهاية أو عدد الطيور غير صالح');f.ready=e.date;f.lastDay=e.lastDay;f.residual=money(e.residual);f.readyCount=f.count;f.loadStart=e.date;detail=f.code;break}
   case 'mortality':{const f=flock(e,true);if(phase(f,e.date)!=='rearing')fail('نفوق مرحلة الإنتاج يسجل في اليومية');const n=integer(e.count);if(n>f.count)fail('النفوق يتجاوز الطيور');f.count-=n;detail=f.code+' · '+t('{count} طائر',{count:n});break}
   case 'purchase':case 'sale':
    detail = postInvoice(e);
    withholding.invoice(e,invoices.get(e.ref),ledgersByBook.collections,lines=>j(e.date,e.ref,t(TYPES[e.type]),lines));
    break;
   case 'credit_note':case 'debit_note':
    value = postNote(e);
    detail = e.invoice;
    break;
   case 'open_stock':{const i=inventory(e);value=amt();add(i,e.location,q(),value);pair(e.date,e.ref,t(TYPES[e.type]),STOCK[i.group],'302',value);movement(e,i,q(),value);detail=i.name;break}
   case 'consume':{const i=inventory(e),f=flock(e,true);value=remove(i,e.location,q());cost(f,e.date,e.ref,t(TYPES[e.type])+' · '+i.name,i.group,value,STOCK[i.group],e);if(i.group==='feed'&&phase(f,e.date)==='production'){const r=row(f);r.feedQty+=q();f.feedDates??=new Set();f.feedDates.add(e.date)}movement(e,i,-q(),-value);detail=i.name+' · '+f.code;break}
   case 'transfer':{
    const i=inventory(e), units=q();
    byRef(locations,e.to,'الموقع');
    checkOwnedBin(i,e.location);
    checkOwnedBin(i,e.to);
    if(units>i.locations[e.location])fail('رصيد الموقع لا يكفي للنقل');
    const transferValue=layers?.transfer(i,e.location,e.to,units);
    i.locations[e.location]-=units;
    i.locations[e.to]+=units;
    movement(e,i,units,0,transferValue);
    detail=i.name+' · '+e.location+t(' ← ')+e.to;
    break;
   }
   case 'waste':{const i=inventory(e);value=remove(i,e.location,q());pair(e.date,e.ref,t(TYPES[e.type]),e.postedCompanyAccounts?.stockAdjustmentAccount || '515',STOCK[i.group],value);farmExpense+=value;movement(e,i,-q(),-value);detail=i.name;break}
   case 'stock_issue': case 'stock_receipt':{
    const i=inventory(e), out=e.type==='stock_issue';
    if (e.postedStockNote) {
     value=postPhysicalNote(e,i,q());
     detail=i.name;
     break;
    }
    const account=e.postedCompanyAccounts?.stockAdjustmentAccount || '515';
    const label=e.conversion ? ({repack:'إعادة تعبئة',disassemble:'تفكيك',manufacture:'تصنيع',subcontract:'استلام من مقاول'})[e.conversion.purpose] : TYPES[e.type];
    let landedCost=0;
    if (out) {
     value=remove(i,e.location,q());
     if (e.conversion) conversionValue(e,value);
     pair(e.date,e.ref,t(label),account,STOCK[i.group],value);
    } else {
     value=e.conversion?conversionValue(e,undefined,i):amt();
     pair(e.date,e.ref,t(label),STOCK[i.group],account,value);
     if (e.conversion?.extra) {
      const {expenseAccount,extra}=e.conversion;
      if (!postable.has(expenseAccount) || accounts[expenseAccount][1]!=='expense') fail('تعريف غير صالح');
      const fee=money(extra);
      pair(e.date,e.ref,t(label),STOCK[i.group],expenseAccount,fee);
      value=safeAdd(value,fee);
     }
     landedCost=postLandedCharges(e,i,q(),value);
     add(i,e.location,q(),safeAdd(value,landedCost),e.conversion?.purpose==='subcontract'?e:undefined);
    }
    if (e.conversion?.purpose==='subcontract')
     contractLegs.set(e.ref,{event:e,qty:q(),value:safeAdd(value,landedCost),used:0});
    farmExpense=safeAdd(farmExpense,out?value:-value);
    movement(e,i,out?-q():q(),out?-value:safeAdd(value,landedCost),undefined,landedCost);
    detail=i.name;
    break;
   }
   case 'adjust':{
    const i=inventory(e),delta=q()-i.locations[e.location];
    checkOwnedBin(i,e.location);
    const adjustment=e.postedCompanyAccounts?.stockAdjustmentAccount;
    if (e.revaluationRate!==undefined) {
     if (delta || !q() || standards || rate(e.price))
      fail('تتطلب تسوية القيمة رصيدًا موجبًا وعدًّا مطابقًا وطريقة تقييم غير معيارية.');
     const target=unitAmount(layers?q():owned(i),rate(e.revaluationRate));
     const change=layers?layers.revalue(i,e.location,q(),target):target-i.value;
     value=Math.abs(change);
     const account=adjustment || '515';
     pair(e.date,e.ref,t(TYPES[e.type]),change>0?STOCK[i.group]:account,change>0?account:STOCK[i.group],value);
     farmExpense=safeAdd(farmExpense,-change);
     i.value=safeAdd(i.value,change);
     movement({...e,valuationReset:true,resetValue:target},i,0,change);
    } else if(delta<0){
     value=remove(i,e.location,-delta);
     pair(e.date,e.ref,t(TYPES[e.type]),adjustment || '515',STOCK[i.group],value);
     farmExpense+=value;
     movement(e,i,delta,-value);
    } else if(delta>0){
     if(standards) value=mulDiv(owned(i)+delta,standard(i).rate,1000)-i.value;
     else {
      if(owned(i)===0&&rate(e.price)===0)fail('حدد تكلفة موثقة للزيادة عند عدم وجود رصيد');
      value=owned(i)?mulDiv(i.value,delta,owned(i)):unitAmount(quantity(e.qty),rate(e.price));
     }
     add(i,e.location,delta,value);
     pair(e.date,e.ref,t(TYPES[e.type]),STOCK[i.group],adjustment || '404',value);
     if(adjustment)farmExpense-=value;else farmIncome+=value;
     movement(e,i,delta,value);
    }
    detail=i.name;
    break;
   }
   case 'expense': {
    const f=e.flock?flock(e,e.admin!=='yes'):null;
    value=amt();
    const liab=e.wages==='yes'?'212':partyAccount(e,'ap'), category=e.wages==='yes'?'wages':'services';
    if (e.admin==='yes') {
     const saved=e.postedCompanyAccounts;
     const service=e.wages!=='yes' && saved?.serviceExpenseAccount;
     pair(e.date,e.ref,t(TYPES[e.type]),service || saved?.defaultExpenseAccount || '513',liab,value,f?.code??'');
     if (f) {
      row(f).admin+=value;
      traceCost(f,'admin',e.costItemId ?? category,value,e.date,e.ref);
     } else farmExpense+=value;
    } else cost(f,e.date,e.ref,t(TYPES[e.type])+' · '+e.category,category,value,liab,e);
    invoice(e,value,liab,e.party,'ap');detail=e.category;break;
   }
   case 'open_egg':{const f=flock(e);value=amt();const count=eggCount(e.qty,e.eggPack);if(!f.ready)fail('مخزون افتتاحي للبيض يتطلب قطيعًا منتجًا');f.eggQty+=count;f.eggValue+=value;const r=row(f);r.openingQty+=count;r.openingValue+=value;pair(e.date,e.ref,t(TYPES[e.type]),'124','302',value,f.code);detail=f.code;break}
   case 'daily':{const f=flock(e,true);if(phase(f,e.date)!=='production')fail('القطيع لم يبدأ الإنتاج');f.dailyDates??=new Set();if(f.dailyDates.has(e.date))fail('يوجد سجل يومي لهذا القطيع والتاريخ');f.dailyDates.add(e.date);const c=eggCount(e.collected,e.eggPack),reject=integer(e.rejected),dead=integer(e.dead),w=integer(e.waste);if(reject>c||dead>f.count||(!f.count&&c))fail('راجع المجمع والمرفوض والنفوق');const r=row(f);const good=c-reject;r.collected+=c;r.rejected+=reject;r.produced+=good;r.birdDays+=f.count;r.daysRecorded++;f.eggQty+=good;eggsOut(f,w);r.waste+=w;dailyRecords.push({date:e.date,ref:e.ref,flock:f.code,birds:f.count,collected:c,rejected:reject,good,dead,waste:w,endBirds:f.count-dead});f.count-=dead;detail=f.code+' · '+t('{count} بيضة',{count:good});break}
   case 'egg_waste':{const f=flock(e);const n=eggCount(e.qty,e.eggPack);eggsOut(f,n);row(f).waste+=n;detail=f.code;break}
   case 'dispose':{const f=flock(e,true);if(!f.ready)fail('استبعاد قطيع تحت التربية يحتاج معالجة خاصة خارج هذه النسخة');f.disposed=e.date;f.disposedCount=f.count;f.count=0;value=amt();row(f).disposalSales+=value;customer(e,value,'403',e.party,f.code);detail=f.code;break}
   case 'open_due':{value=amt();const a=['ar','ap'].includes(e.direction)?partyAccount(e,e.direction):'212';if(e.direction==='ar'){pair(e.date,e.ref,t(TYPES[e.type]),a,'302',value);invoice(e,value,a,e.party,'ar')}else{pair(e.date,e.ref,t(TYPES[e.type]),'302',a,value);invoice(e,value,a,e.party,'ap')}detail=e.party;break}
   case 'pay':case 'receive': {
    const inv = byRef(invoices,e.invoice,'الفاتورة');
    if ((e.type==='pay') !== (inv.side==='ap')) fail('نوع السند لا يطابق الفاتورة');
    if ((e.settlementRateRef && !inv.foreign) || (e.paymentRateRef && !e.fxAccount))
     fail('اختر سعر صرف صالحًا للعملة ونوع الحركة وتاريخها.');
    const gross=inv.foreign?scale(e.amount,inv.foreign.precision,'المبلغ بالعملة الأجنبية',false):amt();
    const plan=installmentPlan(context,e,inv,gross);
    const settlement = inv.foreign || e.fxAccount ? ledgersByBook.fx.settleInvoice(e, inv, withholding.payment,plan) : null;
    value = settlement?.value ?? plan?.net ?? gross;
    const applied = settlement?.applied ?? gross;
    const difference = settlement?.realized ?? 0;
    if (applied > inv.balance) fail('المبلغ يتجاوز رصيد الفاتورة');
    const category=e.fxAccount ? e.postedWithholding : withholding.payment(e,inv,value);
    const withheldAccount=category?.account || 'WH1';
    const tax = category?.tax ?? settlement?.tax ?? (e.withholdingRate ? mulDiv(value, scale(e.withholdingRate,2,'نسبة الاستقطاع'),10000) : 0);
    if (tax && (tax >= value || inv.side!=='ap' || inv.account==='212' || inv.withholding)) fail('راجع مبلغ الاستقطاع وحساب المورد.');
    if (tax) ledgersByBook.collections.withhold(e, tax, value, settlement);
    const allocation=recordInstallmentPayment(e,inv,plan,applied);
    if (plan?.freeze) installmentPayments.push({ref:e.ref,invoice:e.invoice,date:e.date,applied,value,tax,...allocation,
      paymentAmount:settlement?.paymentAmount ?? value,paymentTax:settlement?.paymentTax ?? tax,
      ...(inv.foreign && {foreign:{currency:inv.foreign.currency,amount:gross}})});
    payments.set(e.ref, { ...settlement,...allocation, applied,invoice:e.invoice, value, tax, ...(!e.fxAccount && {cashAccount:cash}) });
    inv.paid += applied;
    inv.balance -= applied;
    const lines = e.fxAccount
     ? [[inv.account,e.type === 'pay' ? applied : 0,e.type === 'receive' ? applied : 0], [withheldAccount,0,tax], ...settlement.walletLines]
     : e.type === 'pay'
     ? [[inv.account,applied,0],[cash,0,value-tax],[withheldAccount,0,tax]]
     : [[cash,value,0],[inv.account,0,applied]];
    if (plan?.baseDiscount) lines.push(e.type==='receive'?[plan.discountAccount,plan.baseDiscount,0]:
      [plan.discountAccount,0,plan.baseDiscount]);
    if (difference && !e.fxAccount) lines.push(difference > 0 ? ['FX2',0,difference] : ['FX3',-difference,0]);
    post(e.date,e.ref,t(TYPES[e.type]),lines);
    detail = inv.party+' · '+e.invoice;
    break;
   }
  }
  if (e.type === 'sale' || e.type === 'purchase') value = invoices.get(e.ref)?.total ?? value;
  records.push({date:e.date,ref:e.ref,type:e.type,...(payments.get(e.ref)?.installmentAllocations && {installmentAllocations:payments.get(e.ref).installmentAllocations}),...(e.opening && {opening:true}),detail,value,flock:e.flock??(e.type==='flock'||e.type==='open_flock'?e.code:''),note:e.note});
 }
 function depreciation(onlyAsset = null, through = finish) {
  if (through < from) return;
  const selected = onlyAsset ? [onlyAsset] : [...assets.values()].filter(a=>!a.disposed);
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
  const series=a=>'DEP-'+(a.seriesForDepreciationEntry?a.seriesForDepreciationEntry+'-':'');
  function group(a,barn, d) {
   const f = occupant(barn, d);
   // Separate assets carrying different historical posting instructions.
   const split=a.accumulatedDepreciationAccount || a.depreciationExpenseAccount || a.depreciationCostCenter || a.seriesForDepreciationEntry;
   const key=(f ? f.code+'|'+phase(f,d) : 'idle|'+barn)+(split?'|'+a.code:'');
   if (!groups.has(key)) {
    const ref=series(a)+(onlyAsset?through+'-'+onlyAsset.code:m)+'-'+key;
    groups.set(key, { f, ref, asset:a, raw: new Map(), posted: 0 });
   }
   const g = groups.get(key);
   g.last = d;
   return g;
  }
  function record(a, share, amount, date, {f, ref}) {
   if (amount) depreciationMoves.push({ asset:a.code, barn:share.barn, date, amount, cost:a.cost });
   if (f && amount) traceCost(f,phase(f,date),'depreciation',amount,date,depreciationRefs.get(a),ref);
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
     const g = group(a,share.barn, d);
     record(a, share, amount, d, g);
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
     const g = group(a,a.barn, d);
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
    record(a, a.allocations[0], amount, g.f ? g.last : through, g);
    g.posted = safeAdd(g.posted, amount);
    left -= amount;
    remaining -= raw;
   }
   charge(g.asset,g.f,g.f?g.last:through,g.ref,g.posted,g.f?t('إهلاك الفترة'):t('إهلاك أصل دون قطيع'));
  }
  // Shared targets already reach the exact depreciable amount at end of life.
  for (const a of selected) {
   if (revisions.has(a) || a.allocationScope !== 'single' || !a.ready || a.category === 'land' || !a.lifeMonths) continue;
   const d = prevDay(a.end), rem = a.cost - a.residual - a.accumulated;
   if (d < from || d > through || rem <= 0) continue;
   const f = occupant(a.barn, d);
   const ref = series(a)+'END-'+a.code;
   record(a, a.allocations[0], rem, d, {f,ref});
   charge(a,f,d,ref,rem,t('تسوية آخر العمر'));
  }
  function charge(asset,f,day,ref,value,description) {
   const accumulated=asset.accumulatedDepreciationAccount || '139';
   const previous=dimensions;
   if (asset.depreciationCostCenter) dimensions={center:asset.depreciationCostCenter};
   if (f) cost(f,day,ref,description,'depreciation',value,accumulated);
   else {
    pair(day,ref,description,asset.depreciationExpenseAccount || '516',accumulated,value);
    farmExpense+=value;
   }
   dimensions=previous;
  }
 }
 for(let first=start.slice(0,7)+'-01';first<=end;first=addMonths(first,1)){
  m=first.slice(0,7);from=max(first,start);finish=monthEnd(m);rows=new Map();farmExpense=0;farmIncome=0;itemSales=0;itemCogs=0;currentCashStart=cashBalance();const js=journal.length;
  for(const f of flocks.values())row(f);
  for (const a of assets.values()) {
   for (const share of a.allocations) share.periodDepreciation = 0;
   for (const share of a.priorAllocations) share.periodDepreciation = 0;
  }
  const cutoff=preview && m===month ? preview.date : finish;
  while(cursor<events.length&&events[cursor].date<=cutoff){
   const e=events[cursor++];
   if(standards) revalueThrough(e.date);
   posting?.through(e.date);
   try{apply(e)}catch(err){throw err instanceof FarmError ? err.at(e) : err}
  }
  if(standards) revalueThrough(cutoff);
  posting?.through(cutoff);
  if(conversions.size) fail('تعريف غير صالح');
  if (preview && m===month) return disposal(preview,cutoff);
  dimensions = undefined;
  for (const book of Object.values(ledgersByBook)) book.finishMonth?.(m, finish);
  depreciation();
  for(const f of flocks.values()){
   const r=row(f);
   if(f.ready&&f.loadStart===f.ready&&f.gross===0&&f.ready>=from&&f.ready<=finish&&f.rear>=0){if(f.residual>f.rear)fail('قيمة الاستبعاد تتجاوز تكلفة التهيئة للقطيع {code}',{code:f.code});f.gross=f.rear;f.loadBase=f.gross-f.residual;pair(f.ready,'READY-COST-'+f.code,t('نقل تكلفة التهيئة'),'142','141',f.rear,f.code);f.rear=0}
   if(f.ready&&f.ready<=finish){const lo=max(from,f.ready),hi=min(finish,f.disposed??finish);if(hi>=lo){for(let k=dayNo(lo);k<=dayNo(hi);k++){const d=fromDay(k);r.expectedDays++;if(!f.dailyDates?.has(d))r.missingDaily.push(d);if(!f.feedDates?.has(d))r.missingFeed.push(d)}
    const thru=min(hi,f.lastDay),duration=dayNo(f.lastDay)-dayNo(f.loadStart)+1,elapsed=Math.max(0,dayNo(thru)-dayNo(f.loadStart)+1);const target=f.loadOpening+mulDiv(f.loadBase,Math.min(elapsed,duration),duration);const load=target-f.loaded;if(load<0)fail('تحميل القطيع غير صالح');f.loaded+=load;r.costs.flockLoad+=load;
    const ref='LOAD-'+m+'-'+f.code;
    pair(finish,ref,t('تحميل تكلفة التهيئة'),'501','149',load,f.code);
    traceCost(f,'production','flockLoad',load,finish,undefined,ref);
   }
    if(f.disposed===null&&f.count===0)warnings.push({month:m,flock:f.code,message:t('عدد الطيور صفر؛ راجع الاستبعاد الكامل')});
   }
   if(r.missingDaily.length)warnings.push({month:m,flock:f.code,message:t('أيام إنتاج غير مسجلة: {count}',{count:r.missingDaily.length}),dates:r.missingDaily});
   if(r.missingFeed.length)warnings.push({month:m,flock:f.code,message:t('أيام دون استهلاك علف مسجل: {count}',{count:r.missingFeed.length}),dates:r.missingFeed});
   r.productionCost=sum(Object.values(r.costs));let addition=r.productionCost;
   if(r.produced===0&&addition){r.unallocated=addition;pair(finish,'UNALLOC-'+m+'-'+f.code,t('تكلفة إنتاج دون بيض صالح'),'517','501',addition,f.code);addition=0}
   if(r.produced){r.unitCost=r.productionCost/r.produced/moneyScale;pair(finish,'EGG-IN-'+m+'-'+f.code,t('تحويل تكلفة البيض المنتج'),'124','501',addition,f.code)}
   const availQ=r.openingQty+r.produced,availV=r.openingValue+addition;
   if(availQ){r.avgCost=availV/availQ/moneyScale;r.cogs=mulDiv(availV,r.sold,availQ);r.loss=mulDiv(availV,r.waste,availQ);if(f.eggQty===0){if(r.waste)r.loss=availV-r.cogs;else r.cogs=availV}else if(r.cogs+r.loss>availV)r.loss=availV-r.cogs}
   if(availQ-r.sold-r.waste!==f.eggQty)fail('فرق في مطابقة كمية البيض {code}',{code:f.code});
   f.eggValue=availV-r.cogs-r.loss;pair(finish,'COGS-'+m+'-'+f.code,t('تكلفة البيض المباع'),'511','124',r.cogs,f.code);pair(finish,'LOSS-'+m+'-'+f.code,t('تلف البيض'),'512','124',r.loss,f.code);
   if(f.disposed&&f.disposed>=from&&f.disposed<=finish){r.disposalCost=f.gross-f.loaded;j(finish,'DISPOSE-COST-'+f.code,t('استبعاد رصيد القطيع'),[['514',r.disposalCost,0],['149',f.loaded,0],['142',0,f.gross]],f.code);f.finalGross=f.gross;f.finalLoad=f.loaded;f.gross=0;f.loaded=0}
   r.closingQty=f.eggQty;r.closingValue=f.eggValue;r.birds=f.count;r.result=r.sales+r.manure+r.disposalSales-r.cogs-r.loss-r.admin-r.disposalCost-r.unallocated;
   r.feedPerBird=r.birdDays?r.feedQty/r.birdDays:null;r.layingRate=r.birdDays?r.collected/r.birdDays*100:null;
   r.rearingCost=f.ready?(f.finalGross??f.gross):f.rear;r.rearingParts={...f.rearParts};r.readyCount=f.readyCount;r.flockNet=f.ready?f.gross-f.loaded:f.rear;
  }
  const rlist=[...rows.values()];
  const operatingLines=journal.slice(js).filter(entry=>!entry.periodClosing).flatMap(entry=>entry.lines);
  const periodIncome=sum(operatingLines.filter(l=>accounts[l.account][1]==='income').map(l=>l.credit-l.debit));
  const periodExpense=sum(operatingLines.filter(l=>accounts[l.account][1]==='expense').map(l=>l.debit-l.credit));
  const result=periodIncome-periodExpense;
  if(result!==sum(rlist.map(r=>r.result))+farmIncome-farmExpense)fail('فرق في مطابقة نتيجة التشغيل {m}',{m});
  if(balances['501']!==0)fail('حساب تجميع الإنتاج غير مصفر');
  reports.push({month:m,flocks:rlist,result,income:periodIncome,expense:periodExpense,farmIncome,farmExpense,itemSales,itemCogs,cash:cashBalance(),cashChange:cashBalance()-currentCashStart,receivables:controlTotal('ar'),payables:-controlTotal('ap') || 0,stockValue:sum([...items.values()].map(bookValue)),eggValue:balances['124'],eggQty:sum([...flocks.values()].map(f=>f.eggQty)),productionCost:sum(rlist.map(r=>r.productionCost)),produced:sum(rlist.map(r=>r.produced)),birds:sum(rlist.map(r=>r.birds)),sales:sum(rlist.map(r=>r.sales)),cogs:sum(rlist.map(r=>r.cogs)),wasteCost:sum(rlist.map(r=>r.loss))});
 }
 if (chargesByReceipt.size) fail('تغيّرت بيانات الاستلام المرتبط بسند تكلفة الوصول.');
 const trial=Object.entries(balances).map(([account,b])=>({account,name:accounts[account][0],group:accounts[account][1],debit:Math.max(0,b),credit:Math.max(0,-b)}));const dr=sum(trial.map(x=>x.debit)),cr=sum(trial.map(x=>x.credit));if(dr!==cr)fail('ميزان المراجعة غير متوازن');
 const netAssets=sum(trial.filter(x=>x.group==='asset').map(x=>x.debit-x.credit));const liabilities=sum(trial.filter(x=>x.group==='liability').map(x=>x.credit-x.debit));const earnings=sum(trial.filter(x=>x.group==='income'||x.group==='expense').map(x=>x.credit-x.debit));const equity=sum(trial.filter(x=>x.group==='equity').map(x=>x.credit-x.debit))+earnings;
 if(netAssets!==liabilities+equity)fail('معادلة المركز المالي غير متوازنة');
 for (const {account,difference} of stockDifferences(stockValues(),balances)) {
  if (difference!==pendingStock[account]) fail('فشل مطابقة السجلات الفرعية مع الحسابات');
  // Check only the selected cutoff. A later catch-up journal may settle
  // several open months at once. The normal close guard consumes warnings.
  if (difference) warnings.push({month,flock:account,message:t('سوِّ فرق المخزون الدوري في القيود اليومية قبل الإقفال.')});
 }
 projectPaymentSchedules(context.paymentTerms,invoices);
 const outstanding=new Map();
 for (const {account,side,balance} of invoices.values())
  outstanding.set(account,safeAdd(outstanding.get(account) || 0,side==='ar'?balance:-balance));
 if (sum([...flocks.values()].map(f=>f.eggValue))!==balances['124'] ||
     [...controls.ar,...controls.ap].some(id=>(outstanding.get(id) || 0)!==balances[id]))
  fail('فشل مطابقة السجلات الفرعية مع الحسابات');
 const inventoryRows=[...items.values()].map(i=>posting?{...i,value:bookValue(i)}:i);const flockRows=[...flocks.values()].map(({dailyDates,feedDates,...f})=>f);
 const bookResults = Object.fromEntries(Object.entries(ledgersByBook).map(([key, book]) => [key, book.result()]));
 // A cheque and its payment share one allowance. A wallet cheque must
 // always be matched through the dated cheque, never through both paths.
 if (bookResults.banking.cheques.length) {
  const walletRows = new Map(bookResults.fx.movements.map(m => [m.ref,m]));
  for (const cheque of bookResults.banking.cheques) {
   if (!cheque.fxAccount) {
    const leg = cashLines.get(cashMovementKey(cheque.cashAccount, cheque.paymentRef));
    if (leg?.allocations && leg.allocations[0].date < cheque.chequeDate)
     fail('الشيك غير متاح للمطابقة في هذا التاريخ.');
    continue;
   }
   const movement = walletRows.get(cheque.paymentRef);
   if (!movement || movement.clearance || movement.allocations ||
       movement.units !== -cheque.paymentNet * 10 ** (3 - cheque.paymentPrecision))
    fail('الحركة غير متاحة للمطابقة في هذا الحساب والتاريخ.');
   if (cheque.allocations) {
    movement.allocations = cheque.allocations;
    movement.allocatedAmount = cheque.allocatedAmount;
    movement.remainingAmount = cheque.remainingAmount;
   }
   if (cheque.clearance) movement.clearance = {ref:cheque.clearance.ref,date:cheque.clearance.date};
  }
 }
 const posted = data.events.filter(e => e.postedAllocation && !e.voided && e.date <= end);
 if (posted.length) {
  const vouchers = new Map([...bookResults.fx.settlements, ...bookResults.collections.remittances,
    ...bookResults.collections.allocations, ...bookResults.collections.unlinks, ...installmentPayments].map(row=>[row.ref,row]));
  for (const e of posted) {
   const row = vouchers.get(e.ref);
   if (!row || Object.entries(settlementAllocation(row, baseCurrency)).some(([key,amount]) => e.postedAllocation[key] !== amount))
    fail('ستغيّر الحركة توزيع مبلغ سند سابق. راجع ترتيب السداد وتوريد الاستقطاع.');
  }
 }
 const costCards = flockCostCards({ reports, flocks, costItems:data.costItems, moves:costMoves, journal, events });
 if (withholding.pending.size) bookResults.pendingWithholding=withholding.pending;
 return {...bookResults,installmentPayments,baseCurrency,basePrecision,moneyScale,notes,depreciationMoves,accounts,chartOfAccounts,clearances,returns,month,costCards,report:reports.at(-1),history:reports,trial,trialTotal:dr,netAssets,liabilities,equity,earnings,balances,assets:[...assets.values()],flocks:flockRows,inventory:inventoryRows,invoices:[...invoices.values()],journal:journal.sort((a,b)=>a.date.localeCompare(b.date)),materialMoves,dailyRecords,records,warnings};
}
