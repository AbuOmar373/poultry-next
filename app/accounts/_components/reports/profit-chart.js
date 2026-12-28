// Match the accounting dashboard palette. Chart values stay in the selected
// currency, even when the table shows growth rates or margins.
const colors=['#39745c','#c29449','#4476a2'];

function axis({E,F},series,precision) {
  let low=0,high=0;
  for (const {values} of series) for (const n of values) {
    low=Math.min(low,n);
    high=Math.max(high,n);
  }
  if (low===high) return;
  // Tick intervals are whole minor units, including for three-decimal currencies.
  const span=Math.max(1,(high-low)/4);
  const base=10**Math.floor(Math.log10(span));
  const step=base*[1,2,5,10].find(m=>base*m>=span);
  const first=Math.floor(low/step),last=Math.ceil(high/step);
  const y=n=>100*(last-n/step)/(last-first);
  const scale=10**precision;
  const [factor,suffix]=[[1e12,'T'],[1e9,'B'],[1e6,'M'],[1e3,'k'],[1,'']]
    .find(([unit])=>unit===1 || step>=unit*scale);
  const ticks=[];
  for (let i=first;i<=last;i++) {
    const label=F(i*step/(scale*factor),step%scale?precision:0)+suffix;
    ticks.push('<div aria-hidden="true" class="dash-gridline'+(i?'':' baseline')+'" style="bottom:'+
      (100-y(i*step))+'%"><span class="num">'+E(label)+'</span></div>');
  }
  return {grid:ticks.join(''),y};
}

function paths(columns,series,y) {
  // A new cost center, project or dimension starts an independent sequence.
  const lines=series.map(({values},s)=>{
    const path=columns.map(({dimension},i)=>{
      const command=i && columns[i-1].dimension===dimension?'L':'M';
      return command+100*(i+.5)/columns.length+' '+y(values[i]);
    }).join(' ');
    return '<path d="'+path+'" data-series="'+s+'" stroke="'+colors[s]+'" vector-effect="non-scaling-stroke"/>';
  }).join('');
  return '<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" '+
    'stroke-width="2.5" stroke-linejoin="round">'+lines+'</svg>';
}

export function profitChart(ctx,{columns,series,accumulate,currency,precision,title}) {
  const {tr,E,F}=ctx;
  const plot=axis(ctx,series,precision);
  if (!columns.length || !plot) return '';
  const {grid,y}=plot;
  const legend=series.map(({label},i)=>'<button type="button" data-action="acc-pl-series" data-value="'+i+
    '" aria-pressed="true"><i aria-hidden="true" style="--swatch:'+colors[i]+'"></i>'+
    '<bdi>'+E(label)+'</bdi></button>').join('');
  const zero=y(0);
  const points=columns.map(({label},i)=>{
    const amounts=series.map(({values})=>F(values[i]/10**precision,precision));
    const marks=series.map(({values},s)=>{
      const top=y(values[i]);
      if (accumulate) return '<circle data-series="'+s+'" fill="'+colors[s]+'" cx="50%" cy="'+top+
        '%" r="4.5" stroke="white" stroke-width="1.5"/>';
      return '<rect data-series="'+s+'" fill="'+colors[s]+'" x="'+(3+s*33)+'%" width="28%" rx="3" y="'+
        Math.min(top,zero)+'%" height="'+Math.abs(zero-top)+'%"/>';
    }).join('');
    const description=[label,currency,...series.map((r,s)=>r.label+' '+amounts[s])].join(' · ');
    const tip=series.map((r,s)=>'<span data-series="'+s+'" dir="auto">'+E(r.label)+' <bdi class="num">'+
      E(amounts[s])+'</bdi></span>').join('');
    const align=columns.length===1?'':i===0?' tip-start':i===columns.length-1?' tip-end':'';
    return '<div class="dash-sample'+align+'" tabindex="0" role="img" aria-label="'+E(description)+'">'+
      '<svg aria-hidden="true">'+marks+'</svg><small dir="auto">'+E(label)+'</small>'+
      '<div class="dash-tip"><bdi>'+E(label)+' · '+E(currency)+'</bdi>'+tip+'</div></div>';
  }).join('');
  const width=columns.some(c=>c.label.length>14)?144:86;
  return '<figure class="panel pl-chart" data-pl-chart="'+(accumulate?'line':'bar')+'" aria-label="'+
    E((title || tr('الأرباح والخسائر'))+' · '+currency)+'"><div class="dash-scroll" dir="ltr">'+
    '<div class="dash-plot" style="min-width:'+columns.length*width+'px">'+grid+
    (accumulate?paths(columns,series,y):'')+points+'</div></div>'+
    '<figcaption class="dash-key">'+legend+'<bdi>'+E(currency)+'</bdi></figcaption></figure>';
}
