// The browser and the server share the same calculation. Input is always
// reconstructed from the trip's shipment references and validated coordinates.
const invalid=()=>{ throw new RangeError('Invalid delivery route'); };
const bounded=(v,min,max)=>Number.isFinite(v) && v>=min && v<=max ? v : invalid();
const flag=(v,fallback=false)=>v===undefined ? fallback : typeof v==='boolean' ? v : invalid();
const point=p=>({lat:bounded(p?.lat,-90,90),lng:bounded(p?.lng,-180,180)});
function date(value) {
  if (typeof value!=='string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10)!==value) invalid();
  return value;
}

export function routeInput(input,trip) {
  if (!Array.isArray(trip?.refs) || !trip.refs.length || trip.refs.length>100 ||
      !Array.isArray(input?.stops) || input.stops.length!==trip.refs.length) invalid();
  const expected=new Set(trip.refs);
  const stops=Array.from(input.stops,stop=>{
    if (typeof stop?.shipment!=='string' || !expected.delete(stop.shipment)) invalid();
    return {shipment:stop.shipment,...point(stop),locked:flag(stop.locked)};
  });
  const {departureTime,departureDate=trip.date,stopDelay=trip.stopDelay ?? 0,speed=40}=input;
  if (date(departureDate)<date(trip.date) || typeof departureTime!=='string' ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(departureTime) || !Number.isInteger(stopDelay)) invalid();
  return {origin:point(input.origin),stops,departureDate,departureTime,
    stopDelay:bounded(stopDelay,0,1440),speed:bounded(speed,1,200),
    returnHome:flag(input.returnHome,true),optimize:flag(input.optimize)};
}

// Spherical distance in metres. Use this only for the explicit offline mode.
function greatCircle(a,b) {
  const rad=Math.PI/180;
  const h=Math.sin((a.lat-b.lat)*rad/2)**2+
    Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((a.lng-b.lng)*rad/2)**2;
  return Math.round(12742000*Math.asin(Math.sqrt(Math.min(1,h))));
}

function costs(input,matrix) {
  const places=[input.origin,...input.stops];
  if (matrix===undefined) {
    const distances=places.map(a=>places.map(b=>greatCircle(a,b)));
    return {distances,durations:distances.map(row=>row.map(m=>Math.ceil(m*3.6/input.speed)))};
  }
  const size=places.length;
  function checked(grid,max) {
    if (!Array.isArray(grid) || grid.length!==size) invalid();
    return Array.from(grid,line=>{
      if (!Array.isArray(line) || line.length!==size) invalid();
      return Array.from(line,v=>Math.round(bounded(v,0,max)));
    });
  }
  // A null cell means that the road provider could not join two places.
  // It must never turn into a free leg or silently use an offline estimate.
  return {distances:checked(matrix?.distances,50000000),durations:checked(matrix?.durations,31536000)};
}

function sum(grid,order,end,start=0) {
  let total=0, previous=start;
  for (const i of order) { total+=grid[previous][i]; previous=i; }
  return total+(end===undefined?0:grid[previous][end]);
}

// Within a pair of pinned stops, solve a small path exactly by remembering
// each best suffix. The destination may be fixed, the origin, or unrestricted.
function shortest(grid,start,points,end) {
  const size=points.length;
  const memo=new Map();
  function best(at,remaining) {
    if (!remaining) return {cost:end===undefined?0:grid[at][end]};
    const key=at*(1<<size)+remaining;
    if (memo.has(key)) return memo.get(key);
    let cost=Infinity,next;
    for (let i=0;i<size;i++) if (remaining & (1<<i)) {
      const value=grid[at][points[i]]+best(points[i],remaining^(1<<i)).cost;
      if (value<cost) { cost=value; next=i; }
    }
    const result={cost,next};
    memo.set(key,result);
    return result;
  }
  const path=[];
  let remaining=(1<<size)-1, at=start;
  while (remaining) {
    const {next}=best(at,remaining);
    at=points[next];
    path.push(at);
    remaining^=1<<next;
  }
  return path;
}

// For longer paths improve both the user's order and a nearest-neighbour
// candidate. Reversing a segment changes its internal edges on one-way roads.
function improve(grid,start,points,end) {
  const order=points.slice();
  for (let pass=0;pass<order.length;pass++) {
    let gain=0,left,right;
    for (let i=0;i<order.length-1;i++) {
      const prev=i?order[i-1]:start;
      let internal=0;
      for (let j=i+1;j<order.length;j++) {
        const a=order[i],b=order[j],last=order[j-1],next=order[j+1] ?? end;
        internal+=grid[last][b]-grid[b][last];
        const saving=grid[prev][a]-grid[prev][b]+internal+
          (next===undefined?0:grid[b][next]-grid[a][next]);
        if (saving>gain) { gain=saving; left=i; right=j; }
      }
    }
    if (!gain) break;
    order.splice(left,right-left+1,...order.slice(left,right+1).reverse());
  }
  return order;
}

function segment(grid,start,points,end) {
  if (points.length<=1) return points;
  if (points.length<=10) return shortest(grid,start,points,end);
  const todo=new Set(points), nearest=[];
  let at=start;
  while (todo.size) {
    let next;
    for (const i of todo) if (next===undefined || grid[at][i]<grid[at][next]) next=i;
    nearest.push(next);
    todo.delete(next);
    at=next;
  }
  const a=improve(grid,start,points,end),b=improve(grid,start,nearest,end);
  return sum(grid,a,end,start)<=sum(grid,b,end,start)?a:b;
}

function optimize(grid,order,stops,end) {
  const result=[];
  let start=0, free=[];
  for (const index of order) {
    if (stops[index-1].locked) {
      result.push(...segment(grid,start,free,index),index);
      start=index;
      free=[];
    } else free.push(index);
  }
  result.push(...segment(grid,start,free,end));
  // Keep the manual order when there is no saving, including co-located stops.
  return sum(grid,result,end)<sum(grid,order,end)?result:order;
}

// Riyadh civil time (UTC+03:00), independent of the browser/server time zone.
// The saved travel times also allow dispatch to move a trip to a later date
// without fetching a new matrix or changing its approved stop order.
export function redateRoute(route,departureDate) {
  let clock=Date.parse(date(departureDate)+'T'+route.departureTime+':00Z');
  const timestamp=()=>{
    if (!Number.isFinite(clock) || new Date(clock).getUTCFullYear()>9999) invalid();
    return new Date(clock).toISOString().slice(0,19)+'+03:00';
  };
  const stops=route.stops.map(stop=>{
    clock+=stop.duration*1000;
    const estimatedArrival=timestamp();
    clock+=route.stopDelay*60000;
    return {...stop,estimatedArrival};
  });
  clock+=route.returnDuration*1000;
  return {...route,departureDate,stops,endsAt:timestamp()};
}

export function planRoute(input,trip,matrix) {
  const route=routeInput(input,trip);
  const {distances,durations}=costs(route,matrix);
  const initial=route.stops.map((_,i)=>i+1);
  const end=route.returnHome?0:undefined;
  const order=route.optimize?optimize(distances,initial,route.stops,end):initial;
  const service=route.stopDelay*60*order.length;
  const stops=order.map((index,i)=>{
    const prev=i?order[i-1]:0;
    return {...route.stops[index-1],distance:distances[prev][index],duration:durations[prev][index]};
  });
  const last=order.at(-1);
  return redateRoute({...route,source:matrix===undefined?'local':'road',stops,
    originalDistance:sum(distances,initial,end),originalDuration:sum(durations,initial,end)+service,
    distance:sum(distances,order,end),duration:sum(durations,order,end)+service,
    returnDistance:route.returnHome?distances[last][0]:0,returnDuration:route.returnHome?durations[last][0]:0,
  },route.departureDate);
}
