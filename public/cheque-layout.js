// Physical positions are measured in millimetres from the left and top of
// the cheque, including on RTL pages. Use tenths for exact boundary checks.
export const chequeFields = {
  date: [32,8],
  payee: [85,22],
  amount: [46,8],
  words: null,
  signature: [65,11],
  account: [70,8],
  crossing: [42,11],
};

// ERPNext's Regular layout, converted once from centimetres. Keep the original
// frames for older templates, whose text may need the entire available space.
export const standardCheque = {
  paper:'regular',compact:'yes',width:200,height:90,
  crossingLeft:90,crossingTop:10,crossingText:'Acc. Payee',
  dateLeft:150,dateTop:10,payeeLeft:30,payeeTop:20,
  wordsLeft:40,wordsTop:30,wordsWidth:150,wordsSpacing:5,
  amountLeft:160,amountTop:35,accountLeft:40,accountTop:50,
  signatureLeft:150,signatureTop:60,
};
const compactFields = {payee:[85,10],amount:[40,8],signature:[50,11],crossing:[20,10]};

export function chequeFieldSize(t,key) {
  if (key==='words') return [t.wordsWidth,2*t.wordsSpacing];
  return (t.compact==='yes' && compactFields[key]) || chequeFields[key];
}

// Figures on the right of the second line reserve just that corner of the
// words area. Use the same exclusion in the renderer and the collision test.
export function chequeWordInset(t) {
  if (t.compact!=='yes' || !t.wordsWidth) return 0;
  const delta = t.amountTop*10 - t.wordsTop*10;
  if (delta < t.wordsSpacing*10 || delta >= t.wordsSpacing*20 ||
      t.amountLeft*10 - t.wordsLeft*10 < 350) return 0;
  return Math.max(0,t.wordsLeft*10 + t.wordsWidth*10 - t.amountLeft*10)/10;
}

// The form can display hundredths of a centimetre. Never round an invalid
// extra decimal into a valid placement or accumulate drift while switching.
export function chequeDistance(value,from,to) {
  if (value==='' || from===to) return String(value);
  const scale = from==='cm' ? 100 : 10;
  const tenths = Math.round(Number(value)*scale);
  if (!Number.isSafeInteger(tenths) || Number(value)!==tenths/scale) return '';
  return String(tenths/(to==='cm'?100:10));
}

function mm(value,min,max) {
  if ((typeof value !== 'number' && typeof value !== 'string') ||
      !/^\d+(?:\.\d0*)?$/.test(String(value).trim())) return NaN;
  const n = Number(value);
  return n >= min && n <= max ? n : NaN;
}

// The ledger stores data, never arbitrary print HTML, scans or account
// numbers. Omitted fields stay omitted when replaying old template events.
export function chequeLayout(raw) {
  const t = {width:mm(raw.width,1,200),height:mm(raw.height,1,130)};
  if (!t.width || !t.height) return;
  if (raw.compact!==undefined) {
    if (raw.compact!=='yes') return;
    t.compact = 'yes';
  }
  if (raw.paper !== undefined) {
    if (!['regular','A4'].includes(raw.paper)) return;
    t.paper = raw.paper;
  }
  if (t.paper === 'A4') {
    t.offsetTop = mm(raw.offsetTop ?? 0,0,297);
    if (!(t.offsetTop*10+t.height*10 <= 2970)) return;
  } else if (raw.offsetTop !== undefined && mm(raw.offsetTop,0,0) !== 0) return;

  const frames = [];
  for (const key of Object.keys(chequeFields)) {
    const x = raw[key+'Left'], y = raw[key+'Top'];
    if (['words','account','signature','crossing'].includes(key) && x===undefined && y===undefined) {
      if (key==='words' && (raw.wordsWidth!==undefined || raw.wordsSpacing!==undefined) ||
          key==='crossing' && raw.crossingText!==undefined) return;
      continue;
    }
    if (key==='words') {
      t.wordsSpacing = mm(raw.wordsSpacing,4,12);
      t.wordsWidth = mm(raw.wordsWidth,35,200);
      if (!t.wordsSpacing || !t.wordsWidth) return;
    }
    if (key==='crossing') {
      if (typeof raw.crossingText!=='string' || !raw.crossingText.trim() ||
          raw.crossingText.length>40 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(raw.crossingText)) return;
      t.crossingText = raw.crossingText.trim();
    }
    const [w,h] = chequeFieldSize(t,key);
    const left = t[key+'Left'] = mm(x,0,200);
    const top = t[key+'Top'] = mm(y,0,130);
    const right = left*10 + w*10, bottom = top*10 + h*10;
    if (!(right <= t.width*10 && bottom <= t.height*10)) return;
    if (frames.some(f=>left*10 < f.right && right > f.left && top*10 < f.bottom && bottom > f.top &&
      !(key==='words' && f.key==='amount' && chequeWordInset(t)))) return;
    frames.push({key,left:left*10,top:top*10,right,bottom});
  }
  return t;
}
