import {code,date,fail,normalizeEvent,txt,quantity} from './engine.mjs';
import {trackingRows} from './stock-tracking.mjs';
import {inventoryTags} from './stock-inventory-dimensions.mjs';
import {validateInvoiceDate} from './sales-bulk.mjs';
import {isStockItem} from './items.mjs';
import {voucherBalances,voucherAt} from '../public/stock-voucher.js';

const invalid=()=>fail('راجع بنود قيد المخزون والمستودعات والكميات.');
const forbidden=()=>fail('ليست لديك صلاحية لهذه العملية');
const kind='stock-voucher';
const financialOnly=new Set(['open_stock','stock_receipt','repack','disassemble']);
const refOf=(id,i,receive=false)=>id+(receive?'-IN-':'-')+String(i+1).padStart(3,'0');

// One voucher owns all its posting references. Cancelling a single event
// through a generic accounting endpoint would leave an inconsistent transfer.
export function checkVoucherCancellation(records,refs,owner) {
  for (const row of records) {
    if (row.kind!==kind || row.cancelled || row.code===owner || row.status==='draft') continue;
    if (row.lines.some(l=>refs.has(l.ref) || refs.has(l.receipt)))
      fail('ألغِ قيد المخزون {ref} كاملًا من المخازن.',{ref:row.code});
  }
}

export async function saveVoucher(body,data,{role,ledger,post,cancel,write}) {
  const financial=['owner','accountant'].includes(role);
  if (!financial && role!=='warehouse') forbidden();
  const id=code(body.code),v=body.values;
  if (!v || !Number.isSafeInteger(body.version) || body.version<0) invalid();
  const prev=data.professional.find(r=>r.kind===kind && r.code===id);
  if (body.version!==(prev?.version ?? 0)) return null;
  if (prev?.cancelled) invalid();
  if ((!financial && (financialOnly.has(prev?.purpose) || financialOnly.has(v.purpose) ||
      prev?.lines.some(l=>Number(l.price)>0 || l.revaluationRate!==undefined)))) forbidden();
  const persist=async record=>{
    const saved={...record,kind,code:id,version:body.version+1};
    await write(saved,v.action);
    return voucherAt(saved,'9999-12-31',financial);
  };
  if (v.action==='cancel') {
    if (!prev) invalid();
    const reason=txt(v.reason,'سبب الإلغاء',500);
    if (prev.status!=='draft') {
      if (!financial) forbidden();
      const refs=new Set(prev.lines.flatMap(l=>l.receipt?[l.ref,l.receipt]:[l.ref]));
      const targets=data.events.filter(e=>refs.has(e.ref));
      if (targets.length!==refs.size) invalid();
      await cancel(targets,reason,id);
    }
    return persist({...prev,reason,cancelled:true,status:'cancelled'});
  }
  const day=date(v.date);
  validateInvoiceDate(data,day);
  if (v.action==='receive') {
    if (!prev?.transit || !['partial','transit'].includes(prev.status) || day<prev.date ||
        !Array.isArray(v.refs) || !v.refs.length || new Set(v.refs).size!==v.refs.length) invalid();
    const requested=new Set(v.refs),events=[];
    const lines=prev.lines.map((line,i)=>{
      if (!requested.delete(line.ref)) return line;
      if (line.receipt) invalid();
      const receipt=refOf(id,i,true);
      events.push({type:'transfer',date:day,ref:receipt,item:line.item,location:prev.transit,
        to:prev.to,qty:line.qty,tracking:line.tracking,note:prev.note});
      return {...line,receipt,receivedOn:day};
    });
    if (requested.size) invalid();
    await post(events);
    return persist({...prev,lines,status:lines.every(l=>l.receipt)?'received':'partial'});
  }
  const {purpose}=v,draft=v.action==='draft';
  const conversion=purpose==='repack' || purpose==='disassemble';
  if (prev && prev.status!=='draft' || !draft && v.action!=='submit' ||
      !conversion && !['transfer','waste','consume','adjust','open_stock','stock_issue','stock_receipt'].includes(purpose) ||
      !Array.isArray(v.lines) || !v.lines.length || v.lines.length>100) invalid();
  const warehouse=value=>{
    const key=code(value);
    if (!data.locations.some(l=>l.code===key)) invalid();
    return key;
  };
  const location=warehouse(v.location);
  const to=purpose==='transfer' || conversion?warehouse(v.to):'';
  const transit=purpose==='transfer' && v.transit?warehouse(v.transit):'';
  if (!conversion && to===location || transit && (transit===to || transit===location) || v.transit && !transit) invalid();
  const flock=purpose==='consume'?code(v.flock):'';
  const note=txt(v.note,'الملاحظة',500,true);
  const stock=new Set(data.items.filter(isStockItem).map(i=>i.code));
  const before=voucherBalances(ledger().materialMoves,day,purpose);
  const seen=new Set(),events=[],outputs=[];
  let totalShares=0;
  const lines=v.lines.map((input,i)=>{
    const item=code(input?.item);
    const output=conversion && input.output===true;
    if (!stock.has(item)) invalid();
    if (!financial && (input.amount!==undefined || input.price!==undefined || input.revaluationRate!==undefined)) forbidden();
    const bin=output?to:location;
    const balance=before(item,bin);
    if (!draft && purpose==='adjust' && input.expected!==balance)
      fail('تغيّر رصيد الصنف {item}. حدّث الجرد وراجع الفرق قبل الاعتماد.',{item});
    const qty=String(quantity(input.qty,'الكمية',purpose==='adjust')/1000);
    const changed=purpose!=='adjust' || quantity(qty,'الكمية',true)!==balance;
    const tags=inventoryTags(input,data,purpose==='transfer',!draft && changed);
    // A physical count is for the entire bin. Other voucher purposes can
    // split the same product across several distinct tag combinations.
    const key=purpose==='adjust'?item:JSON.stringify([output,item,tags.inventoryDimensions,
      {...tags.inventoryDimensions,...tags.toInventoryDimensions}]);
    if (seen.has(key)) invalid();
    seen.add(key);
    const tracking=trackingRows(input.tracking);
    if (input.revaluationRate!==undefined &&
        (purpose!=='adjust' || !balance || quantity(qty)!==balance || tracking.length || input.price!==undefined))
      fail('تتطلب تسوية القيمة رصيدًا موجبًا وعدًّا مطابقًا وطريقة تقييم غير معيارية.');
    const ref=refOf(id,i);
    const share=output ? quantity(input.share,'النسبة',false) : 0;
    if (conversion && (input.amount!==undefined || input.price!==undefined || share>100000)) invalid();
    totalShares+=share;
    const fields={item,qty,...(tracking.length && {tracking}),
      ...(input.revaluationRate!==undefined && {revaluationRate:input.revaluationRate}),
      ...(purpose==='adjust' && financial && input.price!==undefined && {price:input.price}),
      ...(['open_stock','stock_receipt'].includes(purpose) && {amount:input.amount})};
    const type=conversion ? (output?'stock_receipt':'stock_issue') : purpose;
    const event={...fields,ref,type,date:day,location:bin,note,
      ...(conversion && {conversion:{purpose,voucher:id,...(output && {share})}}),
      ...(purpose==='transfer' && {to:transit || to}),...(flock && {flock})};
    const normalized=normalizeEvent(event,data.baseCurrency);
    if (fields.amount!==undefined) fields.amount=normalized.amount;
    if (fields.revaluationRate!==undefined) fields.revaluationRate=normalized.revaluationRate;
    if (fields.price!==undefined) fields.price=normalized.price;
    (output?outputs:events).push(event);
    return {...fields,...(changed && tags),expected:balance,...(conversion && {output}),...(output && {share:String(share/1000)}),...(!draft && {ref})};
  });
  if (conversion && (!events.length || totalShares!==100000))
    fail('أضف مواد مصروفة ومواد ناتجة، ووزّع 100٪ من التكلفة على المواد الناتجة.');
  if (!draft) await post([...events,...outputs]);
  return persist({date:day,purpose,location,lines,note,status:draft?'draft':transit?'transit':'posted',
    ...(to && {to}),...(transit && {transit}),...(flock && {flock})});
}
