import { randomUUID } from 'node:crypto';
import { code, fail, txt } from './engine.mjs';
import { allocate } from './stock-tools.mjs';
import { movementKey, stockTrace } from '../public/stock-trace.js';

export const trackingRequired = item => !!(item?.hasBatchNo || item?.hasSerialNo);
const invalid = () => fail('راجع بيانات التتبع لكل بند من بنود الحركة.');

// Keep only user inputs. Derive the movement, direction, date, item, warehouse
// and quantities from the actual ledger after unit conversion and reconciliation.
export function trackingRows(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) invalid();
  return value.map(row=>{
    if (!row || typeof row !== 'object' || Array.isArray(row)) invalid();
    let serials=row.serials;
    if (Array.isArray(serials)) {
      if (serials.length>500 || serials.some(s=>typeof s!=='string')) invalid();
      serials=serials.join('\n');
    }
    return {
      item:row.item?code(row.item):'', batch:row.batch?code(row.batch):'',
      qty:row.qty == null ? '' : txt(String(row.qty),'الكمية',30,true),
      serials:txt(serials,'البيان',16000,true),
    };
  });
}

export function eventTracking(raw) {
  const lines=Array.isArray(raw?.lines) ? raw.lines : undefined;
  if (lines && raw.tracking !== undefined) invalid();
  const entries=(lines ?? [raw]).map(line=>trackingRows(line?.tracking));
  if (!entries.some(rows=>rows.length)) return;
  if (!['open_stock','purchase','sale','stock_issue','stock_receipt','transfer','consume','waste','adjust','return_item'].includes(raw.type)) invalid();
  return entries;
}

export function eventBundles(data,moves,event,entries) {
  const records=[];
  const source=moves.filter(m=>m.ref===event.ref);
  for (const [i,rows] of entries.entries()) {
    const posted=source.filter(m=>!event.lines || (m.saleLineNo ?? m.lineNo)===i+1);
    const grouped=new Map();
    for (const row of rows) {
      const candidates=posted.filter(m=>row.item ? m.item===row.item : !m.packaging);
      if (candidates.length!==1) invalid();
      const move=candidates[0];
      if (!grouped.has(move)) grouped.set(move,[]);
      grouped.get(move).push(row);
    }
    for (const [move,allocations] of grouped) {
      for (const row of allocations) {
        const qty=row.qty || (allocations.length===1 ? String(Math.abs(move.qty)/1000) : '');
        const allocation=allocate({...row,qty},move,data);
        records.push({kind:'stock-bundle',code:'SBB-'+randomUUID(),version:1,posted:true,
          item:move.item,ref:move.ref,lineNo:move.lineNo ?? 0,date:move.date,note:'',...allocation});
      }
    }
  }
  return records;
}

// Applied on every replay, including imports, back-dated postings, bulk
// invoices, edits and cancellations. Ignoring the UI cannot bypass the rule.
export function checkTracking(items,records,moves) {
  const required=new Map(items.filter(trackingRequired).map(row=>[row.code,row]));
  if (required.size) {
    const assigned=new Map(), byLine=new Map();
    for (const row of records) {
      if (row.kind !== 'stock-bundle' || row.cancelled) continue;
      const item=required.get(row.item);
      if (!item) continue;
      if ((item.hasBatchNo && !row.batch) || (item.hasSerialNo && !row.serials.length))
        fail('أكمل تتبع الصنف {item} في الحركة {ref} وفق إعدادات بطاقته.',{item:item.code,ref:row.ref});
      const key=movementKey(row);
      assigned.set(key,(assigned.get(key) ?? 0)+row.qty);
      if (item.hasBatchNo) {
        if (!byLine.has(key)) byLine.set(key,[]);
        byLine.get(key).push(row);
      }
    }
    // A warehouse can hold several batches for one SKU. A return still
    // has to reverse the batches of its own invoice line, exactly once.
    const available=new Map();
    for (const move of moves) {
      if (!required.has(move.item) || !move.qty) continue;
      const key=movementKey(move);
      if (assigned.get(key)!==Math.abs(move.qty))
        fail('أكمل تتبع الصنف {item} في الحركة {ref} وفق إعدادات بطاقته.',{item:move.item,ref:move.ref});
      const returning=move.type==='return_item';
      const subcontract=move.type==='stock_receipt' && move.conversion?.purpose==='subcontract';
      if (!returning && !move.rejected && !subcontract && !['purchase','sale'].includes(move.type)) continue;
      for (const row of byLine.get(key) ?? []) {
        const source=JSON.stringify([returning?(move.originNote || move.invoice):move.ref,
          move.originNote ? 1 : move.lineNo ?? 1,row.batch]);
        const rest=(available.get(source) ?? 0)+(returning?-row.qty:row.qty);
        if (rest<0) fail('راجع كميات التتبع والدفعة والأرقام التسلسلية للحركة {ref}.',{ref:move.ref});
        available.set(source,rest);
      }
    }
  }
  const policies=records.filter(row=>row.kind==='stock-coverage' && (row.warranty || row.service));
  if (policies.length) {
    const trace=stockTrace(records,moves);
    for (const row of policies) {
      const serial=trace.serials?.get(row.code);
      if (!serial || serial.item!==row.item || serial.receipt.ref!==row.receipt || serial.first!==row.date)
        fail('المستند مرتبط بمستند المخزون {ref}. افصل الارتباط أولًا.',{ref:row.code});
    }
  }
}

export function changeTracking(current,next,data,ledger) {
  if (!['hasBatchNo','hasSerialNo'].some(k=>!!current[k]!==!!next[k])) return;
  const moves=ledger().materialMoves.filter(m=>m.item===next.code);
  if (!moves.length) return;
  if ((current.hasBatchNo && !next.hasBatchNo) || (current.hasSerialNo && !next.hasSerialNo))
    fail('لا يمكن تعطيل التتبع بعد ترحيل حركات الصنف.');
  checkTracking([next],data.professional.filter(row=>row.item===next.code),moves);
}
