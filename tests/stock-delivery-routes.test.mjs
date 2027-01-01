import test from 'node:test';
import assert from 'node:assert/strict';
import { planRoute,redateRoute,routeInput } from '../public/delivery-route.js';

const trip={date:'2026-12-31',refs:['A','B','C'],stopDelay:5};
const origin={lat:0,lng:0};
const stops=trip.refs.map((shipment,i)=>({shipment,lat:0,lng:[3,1,2][i]}));
const input={origin,stops,departureTime:'23:55',speed:60,returnHome:false};

test('مسار الرحلة يحصر الترتيب في شحناتها ويتحقق من الإحداثيات والوقت ولا يقبل نتائج مرسلة من المتصفح',()=>{
  const clean=routeInput({...input,source:'road',distance:1,stops:stops.map(s=>({...s,estimatedArrival:'fake'}))},trip);
  assert.equal(clean.source,undefined);
  assert.equal(clean.distance,undefined);
  assert.equal(clean.stops[0].estimatedArrival,undefined);
  assert.equal(clean.stopDelay,5);
  assert.equal(clean.departureDate,trip.date);
  assert.deepEqual(clean.stops.map(s=>s.shipment),trip.refs);
  const invalid=[
    {origin:null},{origin:{lat:'',lng:0}},{origin:{lat:NaN,lng:0}},{origin:{lat:91,lng:12}},
    {origin:{lat:-23,lng:-181}},{departureDate:'2027-02-29'},{departureDate:'2026-12-30'},
    {departureTime:'24:00'},{departureTime:'8:00'},{departureTime:'09:65'},
    {speed:0},{speed:'40'},{speed:201},{speed:Infinity},{stopDelay:1.2},{stopDelay:-1},{stopDelay:1441},
    {returnHome:'true'},{optimize:0},{stops:null},{stops:[]},{stops:stops.slice(0,2)},
    {stops:Array(3)},{stops:[stops[0],stops[1],stops[0]]},
    ...[{shipment:'UNKNOWN'},{lng:181},{lat:null},{locked:1}].map(p=>({stops:[{...stops[0],...p},...stops.slice(1)]})),
  ];
  for (const patch of invalid) assert.throws(()=>planRoute({...input,...patch},trip),RangeError);
  assert.throws(()=>planRoute(input,{...trip,refs:Array(101).fill('A')}),RangeError);
  assert.throws(()=>planRoute(input,{...trip,refs:['A','B','B']}),RangeError);
});

test('الحساب المحلي يحافظ على الترتيب اليدوي ويحسب المسافة القصيرة عبر خط تغيير التاريخ',()=>{
  const r=planRoute(input,trip);
  assert.equal(r.source,'local');
  assert.deepEqual(r.stops.map(s=>s.shipment),trip.refs);
  assert.equal(r.originalDistance,r.distance);
  assert.equal(r.distance,333585+222390+111195);
  assert.equal(r.returnDistance,0);
  assert.equal(r.stops[0].duration,Math.ceil(333585*3.6/60));
  const improved=planRoute({...input,optimize:true},trip);
  assert.deepEqual(improved.stops.map(s=>s.shipment),['B','C','A']);
  assert.equal(improved.distance,333585);
  assert.equal(improved.originalDistance,r.distance);
  assert.equal(improved.originalDuration,r.duration);
  const crossings=planRoute({...input,origin:{lat:0,lng:179.99},
    stops:[{shipment:'A',lat:0,lng:-179.99}]},{...trip,refs:['A']});
  assert.equal(crossings.distance,2224);
});

test('مصفوفة الطرق تستخدم المسافة والوقت في اتجاه الرحلة وتحفظ التوقفات والعودة عبر منتصف الليل',()=>{
  const matrix={
    distances:[[0,100.1,200,300],[400,0,500.6,600],[700,800,0,900],[1000,1100,1200,0]],
    durations:[[0,120,5,6],[7,0,60,8],[9,10,0,180],[300,11,12,0]],
  };
  const r=planRoute({...input,returnHome:true},trip,matrix);
  assert.equal(r.source,'road');
  assert.equal(r.distance,100+501+900+1000);
  assert.equal(r.duration,(2+1+3+5+3*5)*60);
  assert.equal(r.returnDistance,1000);
  assert.equal(r.returnDuration,300);
  assert.deepEqual(r.stops.map(s=>s.estimatedArrival),[
    '2026-12-31T23:57:00+03:00','2027-01-01T00:03:00+03:00','2027-01-01T00:11:00+03:00',
  ]);
  assert.equal(r.endsAt,'2027-01-01T00:21:00+03:00');
  const shifted=redateRoute(r,'2028-02-28');
  assert.equal(shifted.endsAt,'2028-02-29T00:21:00+03:00');
  assert.equal(shifted.distance,r.distance);
  assert.equal(r.endsAt,'2027-01-01T00:21:00+03:00');
  const noDelay=planRoute({...input,stopDelay:0,departureDate:'2027-05-02'},trip,matrix);
  assert.equal(noDelay.endsAt,'2027-05-03T00:01:00+03:00');
  assert.equal(noDelay.duration,360);
  assert.equal(noDelay.returnDuration,0);
  assert.equal(noDelay.returnDistance,0);
});

test('يتعذر الاعتماد عند فقد مسار طريق أو نقص خلية بدل اعتمادها كمسافة صفرية',()=>{
  const grid=Array.from({length:4},()=>[1,2,3,4]);
  for (const distances of [null,[],grid.slice(1),[[],...grid.slice(1)],Array(4),
    ...[null,'',undefined,-0.2,Infinity,NaN,50000001].map(x=>[[1,2,3,x],...grid.slice(1)])]) {
    assert.throws(()=>planRoute(input,trip,{distances,durations:grid}),RangeError);
    assert.throws(()=>planRoute(input,trip,{durations:distances,distances:grid}),RangeError);
  }
  assert.throws(()=>planRoute(input,trip,null),RangeError);
});

function sample(count,locked=[]) {
  const refs=Array.from({length:count},(_,i)=>'S'+(i+1));
  const stops=refs.map((shipment,i)=>({shipment,lat:0,lng:i,locked:locked.includes(i+1)}));
  const distances=Array.from({length:count+1},(_,i)=>Array.from({length:count+1},
    (_,j)=>i===j?0:((13*i*i+31*j+5*i*j+17)%113)+1));
  return {context:{...trip,refs},data:{...input,stops,optimize:true},matrix:{distances,durations:distances}};
}

test('تحسين المقاطع لا يعبر محطة ثابتة، حتى حين يكون العبور أقصر',()=>{
  const {context,data,matrix}=sample(8,[3,7]);
  const route=planRoute({...data,returnHome:true},context,matrix);
  const order=route.stops.map(s=>Number(s.shipment.slice(1)));
  assert.deepEqual(order.slice(0,2).sort(),[1,2]);
  assert.equal(order[2],3);
  assert.deepEqual(order.slice(3,6).sort(),[4,5,6]);
  assert.equal(order[6],7);
  assert.equal(order[7],8);
  function best(start,free,end) {
    if (!free.length) return matrix.distances[start][end];
    return Math.min(...free.map(n=>matrix.distances[start][n]+best(n,free.filter(k=>k!==n),end)));
  }
  assert.equal(route.distance,best(0,[1,2],3)+best(3,[4,5,6],7)+best(7,[8],0));
  const pinned=planRoute({...data,stops:data.stops.map(s=>({...s,locked:true}))},context,matrix);
  assert.deepEqual(pinned.stops.map(s=>s.shipment),context.refs);
});

test('عند تساوي التكلفة يبقى الترتيب الأصلي، والرحلات الطويلة لا تتجاوز المسافة السابقة',()=>{
  const same=planRoute({...input,stops:stops.map(s=>({...s,lng:0})),optimize:true},trip);
  assert.deepEqual(same.stops.map(s=>s.shipment),trip.refs);
  for (const returnHome of [true,false]) {
    const {context,data,matrix}=sample(100,[53]);
    const r=planRoute({...data,returnHome},context,matrix);
    const order=r.stops.map(s=>s.shipment);
    assert.equal(order.length,100);
    assert.deepEqual(new Set(order),new Set(context.refs));
    assert.equal(order[52],'S53');
    assert.deepEqual(new Set(order.slice(0,52)),new Set(context.refs.slice(0,52)));
    assert.ok(r.distance<r.originalDistance);
    assert.equal(r.distance,r.stops.reduce((n,s)=>n+s.distance,r.returnDistance));
    assert.equal(r.duration,r.distance+100*trip.stopDelay*60);
    assert.deepEqual(r,planRoute({...data,returnHome},context,matrix));
  }
});
