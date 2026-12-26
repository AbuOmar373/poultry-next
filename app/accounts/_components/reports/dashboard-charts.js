import { moneyScale, currencyPrecision } from '../../../../public/base-currency.js';

// The visual and tabular views share one array. Each month's data is
// keyboard accessible even when the axis is showing abbreviated amounts.
const colors = ['#39745c','#c29449','#4476a2','#aa6251','#7770a6','#849071'];
const swatch = i => '<i aria-hidden="true" style="--swatch:'+colors[i]+'"></i>';

function plotScale({state,F},rows) {
  let lo=0, hi=0;
  for (const row of rows) for (const value of row.values) {
    lo = Math.min(lo,value);
    hi = Math.max(hi,value);
  }
  const span = Math.max(1,(hi-lo)/4);
  const step = 10**Math.floor(Math.log10(span));
  const unit = step * [1,2,2.5,5,10].find(n=>n*step>=span && Number.isInteger(n*step));
  lo = Math.floor(lo/unit)*unit;
  hi = Math.ceil(hi/unit)*unit;
  const level = value => 100*(value-lo)/(hi-lo || 1);
  const ticks = [];
  const scale = moneyScale(state);
  for (let value=lo;value<=hi;value+=unit) {
    const size = Math.abs(value)/scale;
    const factor = size>=1e9 ? 1e9 : size>=1e6 ? 1e6 : size>=1e4 ? 1e3 : 1;
    const suffix = factor===1 ? '' : factor===1e9 ? 'B' : factor===1e6 ? 'M' : 'k';
    const digits = factor===1 ? (unit%scale ? currencyPrecision(state) : 0) : 1;
    ticks.push({y:level(value),zero:value===0,text:F(value/(factor*scale),digits)+suffix});
  }
  return {level,ticks};
}

function donut({E,M,tr,F},chart) {
  const total = chart.rows.reduce((sum,r)=>sum+r.values[0],0);
  let angle = 0;
  const segments = [],labels = [];
  chart.rows.forEach(({label,values:[n]},i)=>{
    const share = 100*n/total;
    segments.push(colors[i]+' '+angle+'% '+(angle+share)+'%');
    angle+=share;
    labels.push('<li>'+swatch(i)+'<span>'+E(label)+'</span><strong>'+M(n)+'</strong>'+
      '<small class="num">'+E(F(share,1))+'%</small></li>');
  });
  return '<div class="dash-age"><div class="dash-ring" style="background:conic-gradient('+segments.join(',')+')">'+
    '<div><small>'+E(tr('الإجمالي'))+'</small>'+M(total)+'</div></div><ul class="dash-key">'+labels.join('')+'</ul></div>';
}

function axisLabel(label) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) return label.slice(8)+'/'+label.slice(5,7);
  if (/^\d{4}-\d{2}$/.test(label)) return label.slice(5)+'/'+label.slice(2,4);
  return label;
}

function series(ctx,chart) {
  const {E,M} = ctx;
  const {rows,labels,id} = chart;
  const {ticks,level} = plotScale(ctx,rows);
  const zero = level(0), line = id==='bank';
  const pointWidth = labels.length===1 ? 43 : 73;
  const grid = ticks.map(t=>'<div class="dash-gridline'+(t.zero?' baseline':'')+'" style="bottom:'+t.y+
    '%"><span class="num">'+E(t.text)+'</span></div>').join('');
  const path = !line ? '' : '<svg viewBox="0 0 100 100" aria-hidden="true" preserveAspectRatio="none"><polyline points="'+
    rows.map((row,i)=>100*(i+0.5)/rows.length+','+(100-level(row.values[0]))).join(' ')+
    '" fill="none" stroke="'+colors[0]+'" stroke-width="2.5" vector-effect="non-scaling-stroke"/></svg>';
  const points = rows.map(({label,start,end,values},index)=>{
    const title = start===end ? start : start+' – '+end;
    const tooltip = '<span class="dash-tip"><bdi dir="ltr">'+E(title)+'</bdi>'+
      values.map((n,i)=>'<span dir="auto">'+E(labels[i])+' '+M(n)+'</span>').join('')+'</span>';
    const marks = values.map((n,i)=>{
      const y = level(n);
      if (line) return '<i class="dash-dot" style="bottom:'+y+'%"></i>';
      return '<i class="dash-bar" style="background:'+colors[i]+';bottom:'+Math.min(y,zero)+
        '%;height:'+Math.abs(y-zero)+'%"></i>';
    }).join('');
    const align = rows.length===1 ? '' : index<2 ? ' tip-start' : index>=rows.length-2 ? ' tip-end' : '';
    return '<div class="dash-sample'+align+'" tabindex="0">'+marks+tooltip+
      '<small class="num">'+E(axisLabel(label))+'</small></div>';
  }).join('');
  const legend = labels.map((label,i)=>'<span>'+swatch(i)+E(label)+'</span>').join('');
  return '<div class="dash-scroll" dir="ltr"><div class="dash-plot" style="min-width:'+pointWidth*rows.length+'px">'+
    grid+path+points+'</div></div><div class="dash-key">'+legend+'</div>';
}

export function chartBody(ctx,chart) {
  const {E,I} = ctx;
  if (!chart.rows.some(r=>r.values.some(v=>v!==0))) return '<div class="dash-empty">'+
    '<span class="metric-icon">'+I(chart.icon)+'</span><span>'+E(chart.empty)+'</span></div>';
  return chart.age ? donut(ctx,chart) : series(ctx,chart);
}
