// Match ALL selected components in the same list. Follow only revisions
// explicitly linked as sub-assemblies, never a product with a similar name.
export function searchMaterials(records,components=[],nested=false) {
  const bills=new Map(records.filter(r=>r.kind==='stock-bom' && !r.cancelled).map(b=>[b.code,b]));
  const parents=[...bills.values(),...records.filter(r=>r.kind==='stock-product' && !r.disabled)];
  return parents.filter(parent=>{
    const items=new Set(),seen=new Set(),queue=[parent];
    while (queue.length) {
      for (const line of queue.pop().lines) {
        items.add(line.item);
        if (nested && line.child && !seen.has(line.child) && bills.has(line.child)) {
          queue.push(bills.get(line.child));
          seen.add(line.child);
        }
      }
    }
    return components.every(item=>!item || items.has(item));
  });
}

export function unquotedLines(records) {
  const covered=new Set();
  for (const q of records) if (q.kind==='stock-supplier-quote' && !q.cancelled)
    for (const l of q.lines) covered.add(q.request+':'+l.index);
  return records.filter(r=>r.kind==='stock-request' && r.purpose==='purchase' &&
    ['submitted','partial','completed'].includes(r.status)).sort((a,b)=>a.date.localeCompare(b.date))
    .flatMap(request=>request.lines.flatMap((l,index)=>covered.has(request.code+':'+index)?[]:[{request,index,...l}]));
}
