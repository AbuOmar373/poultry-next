import {pageRows} from './statement-files.js';

// Project only the text layer to keep the account file and page resources
// local. The same coordinates feed the preview and the extracted table.
export function regionRows({runs,height},box,tr=String) {
  const [left,top,right,bottom]=box;
  return pageRows(runs.filter(run=>{
    const x=run.transform[4]+run.width/2,y=height-run.transform[5]-run.height/2;
    return x>=left && x<=right && y>=top && y<=bottom;
  }),tr);
}

export function mountRegion(root,{page,region},{tr,E},commit) {
  const {width,height,runs}=page;
  const full=[0,0,width,height];
  let box=region || full;
  const title=tr('اسحب لتحديد جدول من نص الصفحة، ثم اضغط تحديث.');
  root.innerHTML='<details><summary>'+E(tr('معاينة'))+' · PDF</summary><p class="caption">'+E(title)+'</p>'+
    '<canvas aria-label="'+E(title)+'" dir="ltr"></canvas><div class="actions">'+
    '<button type="button" class="btn small" data-region-reset>'+E(tr('إعادة ضبط'))+'</button>'+
    '<button type="button" class="btn small primary" data-region-apply>'+E(tr('تحديث'))+'</button></div>'+
    '<div class="bad" role="alert"></div></details>';
  const canvas=root.querySelector('canvas'),error=root.querySelector('[role=alert]');
  const scale=1600/Math.max(width,height);
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  const layer=document.createElement('canvas');
  layer.width=canvas.width;
  layer.height=canvas.height;
  const paint=layer.getContext('2d');
  paint.scale(scale,scale);
  paint.fillStyle='#fff';
  paint.fillRect(0,0,width,height);
  paint.fillStyle='#17362c';
  const fontFamily=getComputedStyle(canvas).fontFamily;
  for (const run of runs) {
    paint.font=Math.max(1,run.height)+'px '+fontFamily;
    paint.fillText(run.str,run.transform[4],height-run.transform[5],run.width);
  }
  const drawing=canvas.getContext('2d');
  function render() {
    drawing.drawImage(layer,0,0);
    const [x,y,right,bottom]=box.map(n=>n*scale);
    drawing.fillStyle='rgba(36,90,70,.12)';
    drawing.fillRect(x,y,right-x,bottom-y);
    drawing.lineWidth=3;
    drawing.strokeStyle='#245a46';
    drawing.strokeRect(x,y,right-x,bottom-y);
  }
  function point(e) {
    const rect=canvas.getBoundingClientRect();
    return [Math.max(0,Math.min(width,(e.clientX-rect.left)*width/rect.width)),
      Math.max(0,Math.min(height,(e.clientY-rect.top)*height/rect.height))];
  }
  let start;
  canvas.onpointerdown=e=>{
    if (!e.isPrimary || e.button!==0) return;
    canvas.setPointerCapture(e.pointerId);
    error.textContent='';
    start=point(e);
  };
  canvas.onpointermove=e=>{
    if (!start || !canvas.hasPointerCapture(e.pointerId)) return;
    const [x,y]=point(e),[a,b]=start;
    box=[Math.min(x,a),Math.min(y,b),Math.max(x,a),Math.max(y,b)];
    render();
  };
  canvas.onlostpointercapture=()=>{start=null;};
  root.querySelector('[data-region-reset]').onclick=()=>{box=full;error.textContent='';render();};
  root.querySelector('[data-region-apply]').onclick=()=>{
    const rows=regionRows(page,box,tr);
    if (!rows.some(r=>r.length>=2)) {
      error.textContent=tr('تعذّرت قراءة جدول الكشف. راجع نوع الملف وتنسيقه.');
      return;
    }
    commit(rows,box);
  };
  render();
}
