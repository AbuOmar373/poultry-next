import { baseCurrency, currencyPrecision, moneyScale } from '../../../../public/base-currency.js';

// One scale for the whole comparison, including when printed across several
// rows. Tick positions are whole minor units, so 0.001 is distinct from zero.
function scale(data,format) {
  let min=0,max=0;
  for (const {budget,actual} of data) {
    min=Math.min(min,budget,actual);
    max=Math.max(max,budget,actual);
  }
  const interval=Math.max((max-min)/4,1);
  const unit=10**Math.floor(Math.log10(interval));
  const step=[1,2,5,10].find(n=>n*unit>=interval)*unit;
  const first=Math.floor(min/step),last=Math.ceil(max/step);
  const position=value=>100*(value/step-first)/(last-first || 1);
  const ticks=[];
  for (let i=first;i<=last;i++) {
    ticks.push('<span class="bv-tick'+(i?'':' bv-zero')+'" style="bottom:'+position(i*step)+'%">'+
      '<bdi class="num">'+format(i*step)+'</bdi></span>');
  }
  const zero=position(0);
  const bar=(key,n)=>{
    const end=position(n);
    return '<i class="bv-bar bv-'+key+'" style="bottom:'+Math.min(end,zero)+'%;height:'+Math.abs(end-zero)+'%"></i>';
  };
  return {grid:ticks.join(''),bar};
}

export function varianceChart(ctx,labels,data) {
  if (!data.length) return '';
  const {state,tr,E,M,F=(n,d)=>n.toFixed(d)}=ctx;
  const currency=baseCurrency(state),precision=currencyPrecision(state),units=moneyScale(state);
  const format=n=>F(n/units,precision);
  const {grid,bar}=scale(data,n=>{
    const magnitude=Math.abs(n)/units;
    const [divisor,suffix]=[[1e12,'T'],[1e9,'B'],[1e6,'M'],[1e3,'k']].find(([v])=>magnitude>=v) || [];
    if (divisor) return E(F(n/units/divisor,1)+suffix);
    return E(F(n/units,n%units?precision:0));
  });
  const title=tr('مقارنة الميزانية بالمصروفات الفعلية');
  const budgetLabel=tr('ميزانية'),actualLabel=tr('المصروفات الفعلية'),varianceLabel=tr('الانحراف');
  const point=({budget,actual,variance=budget-actual},i)=>{
    const description=[labels[i],currency,budgetLabel+' '+format(budget),actualLabel+' '+format(actual),
      varianceLabel+' '+format(variance)].join(' · ');
    const tone=variance>0?'good':variance<0?'bad':'';
    return '<div class="bv-point"><label class="bv-hit">'+
      '<input type="radio" name="bv-point" value="'+i+'" aria-label="'+E(description)+'"'+(i?'':' checked')+'>'+
      '<span class="bv-pair" aria-hidden="true">'+bar('budget',budget)+bar('actual',actual)+'</span>'+
      '<small dir="auto" title="'+E(labels[i])+'">'+E(labels[i])+'</small></label>'+
      '<div class="bv-readout" aria-hidden="true"><bdi>'+E(labels[i])+'</bdi>'+
      '<span><i class="bv-budget"></i>'+E(budgetLabel)+' '+M(budget)+'</span>'+
      '<span><i class="bv-actual"></i>'+E(actualLabel)+' '+M(actual)+'</span>'+
      '<span class="'+tone+'">'+E(varianceLabel)+' '+M(variance)+'</span></div></div>';
  };
  // Wrap at fiscal-sized intervals only on paper. Screen readers and touch
  // users can select any period to review both exact amounts and the variance.
  const frames=[];
  for (let i=0;i<data.length;i+=12) {
    const items=data.slice(i,i+12);
    frames.push('<div class="bv-frame" style="--bv-count:'+items.length+'">'+
      '<div class="bv-grid" aria-hidden="true">'+grid+'</div><div class="bv-points">'+items.map((row,j)=>point(row,i+j)).join('')+'</div></div>');
  }
  return '<section class="panel bv-chart" data-bv-chart="bar"><div class="panel-header"><div><h2>'+E(title)+
    '</h2></div><bdi class="caption">'+E(currency)+'</bdi></div><div class="bv-visual">'+
    '<div class="bv-track" dir="ltr" role="radiogroup" aria-label="'+E(title)+'">'+frames.join('')+'</div></div>'+
    '<div class="bv-legend"><span><i class="bv-budget"></i>'+E(budgetLabel)+'</span>'+
    '<span><i class="bv-actual"></i>'+E(actualLabel)+'</span></div></section>';
}
