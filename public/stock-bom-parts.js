import { minorUnits } from './invoice-currency.js';

const units=value=>minorUnits(value,3) ?? 0;

// Combine exact fractions: two branches can each require a fraction of a
// stock unit, while their total is a perfectly valid stock quantity.
function accumulate(map,key,numerator,denominator) {
  const [n,d]=map.get(key) ?? [0n,1n];
  const sum=n*denominator+numerator*d,scale=d*denominator;
  let a=sum,b=scale;
  while (b) [a,b]=[b,a%b];
  map.set(key,[sum/a,scale/a]);
}

// Expand only explicitly approved child revisions. Visit each bill once
// even if multiple assemblies depend on it. Only final raw materials need
// to fit the stock unit precision. An inexact total blocks submission.
export function expandBom(bills,bom,qty) {
  if (!bom || bom.cancelled || !Number.isSafeInteger(qty) || qty<=0) return null;
  const revisions=new Map(bills.filter(b=>!b.cancelled).map(b=>[b.code,b]));
  const visiting=new Set(),done=new Set(),order=[],stack=[[bom,false]];
  while (stack.length) {
    const [current,exit]=stack.pop();
    if (done.has(current.code)) continue;
    if (exit) {
      done.add(current.code);
      visiting.delete(current.code);
      order.push(current);
      continue;
    }
    if (visiting.has(current.code) || !units(current.qty) || !current.lines?.length) return null;
    visiting.add(current.code);
    stack.push([current,true]);
    for (const line of current.lines) {
      if (line.item===bom.item || !units(line.qty)) return null;
      if (!line.child) continue;
      const child=revisions.get(line.child);
      if (!child || child.item!==line.item || child.date>current.date) return null;
      stack.push([child,false]);
    }
  }
  const demand=new Map([[bom.code,[BigInt(qty),1n]]]),parts=new Map();
  for (const current of order.reverse()) {
    const [required,factor]=demand.get(current.code);
    // The order is expressed in gross units. A parent's component quantity
    // is the usable yield required from a child, after that child's loss.
    const gross=BigInt(units(current.qty));
    const lost=current===bom?0n:(gross*BigInt(units(current.lossPercent))+50000n)/100000n;
    if (lost>=gross) return null;
    const basis=factor*(gross-lost);
    for (const line of current.lines)
      accumulate(line.child?demand:parts,line.child || line.item,required*BigInt(units(line.qty)),basis);
  }
  const result=[];
  for (const [item,[amount,factor]] of parts) {
    if (factor!==1n || amount>1000000000000n) return null;
    result.push({item,qty:Number(amount)});
  }
  return result;
}

// A plan shares one source warehouse and one production method. Its
// intermediate outputs can be combined only for the same approved revision.
// Finished orders always remain independent, including their destinations.
export function assemblyPlan(bills,bom,qty,items=[],options={}) {
  const revisions=new Map(bills.filter(b=>!b.cancelled).map(b=>[b.code,b]));
  const whole=new Set(items.filter(i=>i.wholeUnit).map(i=>i.code));
  const nodes=[],shared=new Map(),visiting=new Set();
  const valid=n=>Number.isSafeInteger(n) && n>0 && n<=1000000000000;
  function visit(bill,product) {
    if (!bill || bill.cancelled || visiting.has(bill.code) || !bill.lines?.length || !valid(units(bill.qty))) return;
    if (!product && shared.has(bill.code)) return shared.get(bill.code);
    if (nodes.length>=101) return;
    visiting.add(bill.code);
    const node={index:nodes.length,bill,product,depth:0,incoming:0,edges:[],parents:[],covered:[],
      qty:product?.qty ?? 0,required:product?.qty ?? 0};
    nodes.push(node);
    if (!product && options.combineSubassemblies!==false) shared.set(bill.code,node);
    for (const line of bill.lines) {
      if (!line.child) continue;
      const child=revisions.get(line.child);
      if (!child || child.item!==line.item || child.date>bill.date || !valid(units(line.qty))) return;
      const target=visit(child);
      if (!target) return;
      target.incoming++;
      node.edges.push({line,target});
    }
    visiting.delete(bill.code);
    return node;
  }
  if (!valid(qty) || !visit(bom,{qty,number:0})) return null;
  for (const [i,p] of (options.additionalProducts ?? []).entries()) {
    const amount=units(p.qty);
    if (!valid(amount) || !visit(revisions.get(p.bom),{...p,qty:amount,number:i+1})) return null;
  }
  // Release a revision only after every parent has contributed its demand.
  // Round for yield and whole units just once, before expanding the next level.
  const queue=nodes.filter(n=>n.product),available=new Map(options.available);
  for (const node of queue) {
    if (!node.product && node.required) {
      const step=whole.has(node.bill.item)?1000n:1n;
      const divisor=(100000n-BigInt(units(node.bill.lossPercent)))*step;
      if (divisor<=0n) return null;
      node.qty=Number(((BigInt(node.required)*100000n+divisor-1n)/divisor)*step);
    }
    if (node.qty && (!valid(node.qty) || whole.has(node.bill.item) && node.qty%1000)) return null;
    for (const {line,target} of node.edges) {
      if (--target.incoming===0) queue.push(target);
      if (!node.qty) continue;
      const n=BigInt(units(line.qty))*BigInt(node.qty),d=BigInt(units(node.bill.qty));
      const amount=Number(n/d);
      if (n%d || !valid(amount) || whole.has(line.item) && amount%1000) return null;
      const free=options.skipAvailable?available.get(line.item) ?? 0:0;
      const fromStock=Math.min(amount,free);
      if (fromStock) {
        available.set(line.item,free-fromStock);
        node.covered.push({item:line.item,qty:fromStock});
      }
      if (fromStock===amount) continue;
      target.required+=amount-fromStock;
      if (!valid(target.required)) return null;
      target.parents.push({index:node.index,qty:amount-fromStock});
      target.depth=Math.max(node.depth+1,target.depth);
    }
  }
  if (queue.length!==nodes.length) return null;
  // Preserve the historical numbering in plans with a single branch.
  const active=nodes.filter(n=>n.qty),indices=new Map(active.map((n,i)=>[n.index,i]));
  const result=active.map(({bill,qty,required,depth,product,parents,covered},index)=>{
    const allocations=parents.map(p=>({...p,index:indices.get(p.index)}));
    return {index,bill,qty,required,depth,product,parents:allocations,parent:allocations[0]?.index ?? null,
      covered,children:[]};
  });
  for (const node of result) for (const p of node.parents) result[p.index].children.push(node.index);
  return result;
}

export function assemblySequence(nodes) {
  return [...nodes].sort((a,b)=>b.depth-a.depth || b.index-a.index);
}
