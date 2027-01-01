import {fail,quantity} from './engine.mjs';
import {productionIndex,withAssemblyInputs} from '../public/stock-assembly-stock.js';
import {incomingReady} from '../public/stock-plan-sourcing.js';

const orderKind='stock-work-order';
const mismatch=()=>fail('أكمل أوامر التجميعات الفرعية بالكميات السليمة المطلوبة قبل تنفيذ الأمر الأب.');
const protectedChild=()=>fail('اعكس حركات الأمر الأب وفترات عمله قبل عكس إنتاج التجميعة الفرعية.');
const production=r=>r.kind===orderKind || r.kind==='stock-subcontract-order';
const getOrder=(data,id,root)=>data.professional.find(r=>production(r) && r.code===id &&
  (r.rootOrder===root || r.kind===orderKind && id===root && !r.rootOrder));
const activeLog=(data,id)=>data.professional.some(r=>r.kind==='stock-job-card' && !r.cancelled && r.order===id && r.logs.length);
const posted=r=>r.operations.some(op=>!op.cancelled);

export function assertSubassemblies(data,order,day,start) {
  if (order.lines.some(l=>l.incoming) && !incomingReady(withAssemblyInputs(order,productionIndex(data.professional),day)))
    fail('أكمل استلام التوريدات المرتبطة بخطة الإنتاج حتى تاريخ التنفيذ أولًا.');
  if (!order.childOrders?.length) return;
  for (const line of order.lines) if (line.childOrder) {
    const child=getOrder(data,line.childOrder,order.rootOrder || order.code);
    if (!child || child.cancelled || !(child.parentOrders ?? [child.parentOrder]).includes(order.code) || child.status!=='completed' ||
        child.item!==line.item || child.target!==order.source || quantity(child.produced)<quantity(child.requiredQty ?? line.qty) ||
        child.operations.some(op=>!op.cancelled && op.date>day)) mismatch();
  }
  // A receipt only carries a day. For a parent timer on that day also
  // enforce the actual completion time, even on a different workstation.
  if (start) {
    const children=new Set(order.lines.filter(l=>l.childOrder && (!l.childOrderKind || l.childOrderKind===orderKind))
      .map(l=>l.childOrder));
    if (data.professional.some(r=>r.kind==='stock-job-card' && !r.cancelled && children.has(r.order) &&
        r.logs.some(log=>!log.end || log.end>start))) mismatch();
  }
}

export function protectChild(data,row,action) {
  if (!row.parentOrder && !row.planLeader) return;
  if (action==='cancel' || action==='close') fail('تُلغى أوامر التجميعات الفرعية من أمر التصنيع الرئيسي.');
  if (action==='reverse' && row.parentOrder) for (const id of row.parentOrders ?? [row.parentOrder]) {
    const parent=getOrder(data,id,row.rootOrder);
    if (!parent || posted(parent) || parent.kind===orderKind && activeLog(data,parent.code)) protectedChild();
  }
}

// Do not silently remove promised supply. A dependent plan must be
// cancelled first, including when its physical holds have been released.
export function protectSupply(records,source,action,ref) {
  if (!source || !['stop','cancel','unlink','reverse','close'].includes(action)) return;
  for (const order of records) {
    if (!production(order) || order.cancelled || order.status==='draft') continue;
    for (const line of order.lines) for (const part of line.incoming ?? []) {
      if (part.kind!==source.kind || part.code!==source.code) continue;
      const linked=['stock-request','stock-purchase-order'].includes(source.kind);
      const filled=linked?source.lines[part.index].fulfilled:source.produced;
      const end=quantity(part.offset)+quantity(part.qty);
      if (['stop','close'].includes(action) && quantity(filled)>=end) continue;
      if (action==='unlink' && linked) {
        const links=source.lines[part.index].links;
        const n=links.findIndex(l=>l.ref===String(ref).trim());
        if (n<0 || links.slice(0,n).reduce((sum,l)=>sum+quantity(l.qty),0)>=end) continue;
      }
      if (action==='reverse' && production(source)) {
        const last=source.operations.findLast(o=>!o.cancelled);
        if (last?.action!=='receive' || quantity(filled)-quantity(last.goodQty ?? last.qty)>=end ||
            quantity(filled)<=quantity(part.offset)) continue;
        // Allow correcting a failed yield before dependent work has begun.
        if (quantity(filled)<end && !posted(order) && (order.kind!==orderKind || !activeLog({professional:records},order.code))) continue;
      }
      fail('التوريد مخصّص لخطة إنتاج. ألغِ الخطة المرتبطة قبل تغيير مصدر التوريد.');
    }
  }
}

// A parent cannot leave an orphaned tree. A financial reversal always
// remains an explicit action against the originating work order.
export function cancellationTree(data,row) {
  const pending=[...(row.childOrders ?? []),...(row.planOrders ?? [])],result=[];
  const seen=new Set([row.code]);
  while (pending.length) {
    const id=pending.pop(),child=getOrder(data,id,row.code);
    if (seen.has(id)) continue;
    if (!child || child.rootOrder!==row.code || posted(child) || child.cancelled)
      fail('اعكس حركات التجميعات الفرعية قبل إلغاء أمر التصنيع الرئيسي.');
    seen.add(id);
    result.push(child);
    pending.push(...(child.childOrders ?? []));
  }
  return result;
}
