import { movementKey } from './stock-trace.js';

// Accept both comma forms and the digits used by the three app locales.
// Bound the number of generated column pairs in print, CSV and table views.
export function ageRanges(input) {
  if (input == null || input === '') return [30,60,90];
  const values = String(input).replace(/[٠-٩۰-۹०-९]/gu, digit => {
    const code = digit.charCodeAt(0);
    return String(code - (code < 0x6f0 ? 0x660 : code < 0x966 ? 0x6f0 : 0x966));
  }).split(/[,،]/u).map(v=>v.trim());
  if (values.length > 12 || values.some(v=>!/^\d{1,7}$/.test(v))) return null;
  const ranges = values.map(Number).sort((a,b)=>a-b);
  return new Set(ranges).size === ranges.length ? ranges : null;
}

// Physical stock follows the identified serial or batch first, then FIFO
// within that population. Financial issue order is a separate ledger policy.
export function stockAgeing(state, to, ranges, share) {
  const bundles = new Map(), serialDates = new Map(), queues = new WeakMap();
  let sequence=0;
  for (const row of state.stockRecords ?? []) {
    if (row.kind !== 'stock-bundle' || row.cancelled || row.date > to) continue;
    const key = movementKey(row);
    if (!bundles.has(key)) bundles.set(key, []);
    bundles.get(key).push(row);
  }
  function lots(bin) {
    if (!queues.has(bin)) queues.set(bin,new Map());
    return queues.get(bin);
  }
  function queue(bin,id) {
    const map=lots(bin);
    if (!map.has(id)) map.set(id,{head:0,slots:[]});
    return map.get(id);
  }
  function add(bin,id,lot) {
    const q=queue(bin,id);
    // Transfers may bring in an older receipt. Insert into the unconsumed
    // part only. Ordinary receipts in posting order just append.
    let i=q.slots.length;
    while (i>q.head && q.slots[i-1].date>lot.date) i--;
    q.slots.splice(i,0,{...lot,original:lot.qty,sequence:sequence++});
  }
  function take(source,id,qty,move,target) {
    const q=queue(source,id);
    function consume(lot) {
      const amount=Math.min(qty,lot.qty);
      if (!amount) return;
      const before=lot.original-lot.qty;
      if (target) {
        const value=share(lot.value,before+amount,lot.original)-share(lot.value,before,lot.original);
        add(target,id,{...lot,qty:amount,value});
      }
      lot.qty-=amount;
      qty-=amount;
    }
    // A supplier return reverses its own remaining purchase line first.
    if (move.type==='return_item' && move.invoice) {
      for (let i=q.head; qty && i<q.slots.length; i++) {
        const lot=q.slots[i];
        if (lot.ref===(move.originNote || move.invoice) && (lot.lineNo ?? 1)===(move.originNote ? 1 : move.lineNo ?? 1)) consume(lot);
      }
    }
    while (qty && q.head<q.slots.length) {
      const lot=q.slots[q.head];
      consume(lot);
      if (!lot.qty) q.head++;
    }
    return qty;
  }
  function post(move,source,target) {
    if (move.valuationReset) {
      // Keep the original age, purchase reference and physical identity.
      // Only the cost of remaining quantities changes at reconciliation.
      if (state.valuationMethod!=='FIFO' || move.resetValue==null) return;
      let assigned=0,qty=0;
      const remaining=[];
      for (const q of lots(source).values()) for (let i=q.head;i<q.slots.length;i++) {
        if (q.slots[i].qty) remaining.push(q.slots[i]);
      }
      // Tracked lots have separate queues. Round in posting order even
      // when an older physical receipt was transferred into this bin.
      for (const lot of remaining.sort((a,b)=>a.sequence-b.sequence)) {
        qty+=lot.qty;
        const through=share(move.resetValue,qty,source.qty);
        lot.original=lot.qty;
        lot.value=through-assigned;
        assigned=through;
      }
      return;
    }
    const total=Math.abs(move.qty);
    let used=0;
    function apply(id,qty,date=move.date) {
      qty=Math.min(qty,total-used);
      if (!qty) return;
      if (target || move.qty<0) {
        let missing=take(source,id,qty,move,target);
        // Legacy movements can be only partly tagged. Cover any unlabelled
        // outflow from the oldest available lots without losing quantities.
        while (missing) {
          let oldest, key;
          for (const [candidate,q] of lots(source)) {
            const first=q.slots[q.head];
            if (first && (!oldest || first.date<oldest.date)) { oldest=first; key=candidate; }
          }
          if (!oldest) break;
          const amount=Math.min(missing,oldest.qty);
          if (!amount) { queue(source,key).head++; continue; }
          take(source,key,amount,move,target);
          missing-=amount;
        }
      } else {
        const value=share(move.value,used+qty,total)-share(move.value,used,total);
        add(source,id,{date,qty,value,ref:move.ref,lineNo:move.lineNo});
      }
      used+=qty;
    }
    for (const link of bundles.get(movementKey(move)) ?? []) {
      if (link.serials?.length) {
        for (const serial of link.serials) {
          const id='s:'+serial;
          if (!serialDates.has(id)) serialDates.set(id,move.date);
          apply(id,1000,serialDates.get(id));
        }
      } else if (link.batch && link.qty) apply('b:'+link.batch,link.qty);
    }
    apply('',total-used);
  }
  function summary(bin) {
    const buckets=Array(ranges.length+1).fill(0),weights=buckets.slice();
    let days=0,oldest=0,newest=Infinity;
    for (const q of lots(bin).values()) {
      for (let i=q.head;i<q.slots.length;i++) {
        const lot=q.slots[i];
        if (!lot.qty) continue;
        const age=(Date.parse(to)-Date.parse(lot.date))/86400000;
        const index=ranges.findIndex(limit=>age<=limit);
        const bucket=index<0?ranges.length:index;
        oldest=Math.max(oldest,age);
        newest=Math.min(newest,age);
        days+=age*lot.qty;
        buckets[bucket]+=lot.qty;
        weights[bucket]+=lot.value-share(lot.value,lot.original-lot.qty,lot.original);
      }
    }
    // For FIFO use the remaining receipt costs, including landed charges.
    // Pool valuation and LIFO have no one-to-one match to physical age.
    // Assign their carrying amount by quantity, preserving every minor unit.
    const basis=state.valuationMethod==='FIFO' && weights.some(Boolean)?weights:buckets;
    const total=basis.reduce((sum,n)=>sum+BigInt(n),0n);
    let through=0n,prior=0;
    const bucketValues=basis.map(weight=>{
      through+=BigInt(weight);
      const cumulative=share(bin.value,through,total), amount=cumulative-prior;
      prior=cumulative;
      return amount;
    });
    return {buckets,bucketValues,oldest,newest:newest===Infinity?0:newest,average:bin.qty?days/bin.qty:0};
  }
  return {post,summary};
}
