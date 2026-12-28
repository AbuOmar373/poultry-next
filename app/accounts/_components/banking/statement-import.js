import {validDay,walletMinor} from './statements.js';

// A mapping only identifies columns. Keep amounts as minor units until the
// editable statement form, where the exact decimal string is submitted.
export const maxRecords=600, maxColumns=48;
export const validReference=s=>!!s && s.length<=80 && !/^[=+@-]|[\p{Cc}\p{Cf}\uFFFD]/u.test(s);
const numeric=s=>s.replace(/[٠-٩۰-۹]/g,char=>String(char.charCodeAt(0)&15))
  .replace(/[\u200e\u200f\u061c]/g,'').trim();
const label=s=>s.toLowerCase().replace(/[_\-\s./()]+/g,' ').trim();
const fields={
  date:['date','value date','booking date','posted date','posting date','transaction date','txn date','تاريخ','التاريخ','تاريخ القيد','تاريخ العملية','تاريخ الحركة','تاريخ المعاملة','तारीख','दिनांक'],
  reference:['reference','ref','reference number','reference no','transaction reference','transaction id','check number','cheque no','id','المرجع','مرجع الحركة','مرجع كشف البنك','مرجع','رقم المرجع','رقم العملية','رقم الحركة','संदर्भ'],
  description:['description','narration','details','particulars','memo','الوصف','التفاصيل','وصف العملية','البيان','بيان','विवरण'],
  amount:['amount','value','transaction amount','المبلغ','مبلغ','مبلغ العملية','القيمة','राशि'],
  withdrawal:['withdrawal','withdrawals','debit amount','debit','dr','المدين','مدين','المسحوبات','السحب','سحب','دفع','خصم','निकासी'],
  deposit:['deposit','deposits','credit amount','credit','cr','الدائن','دائن','الإيداعات','الإيداع','إيداع','قبض','जमा'],
  direction:['debit credit','dr cr','cr dr','d c','transaction type','direction','type','النوع','نوع الحركة','نوع العملية','مدين دائن','دائن مدين','प्रकार'],
  currency:['currency','currency code','ccy','العملة','رمز العملة','عملة','मुद्रा'],
  balance:['balance','running balance','closing balance','الرصيد','الرصيد المتبقي','الرصيد الختامي','शेष'],
};
export const columnFields=Object.keys(fields);
export function inferMapping(header) {
  const map=header.map(()=>''), used=new Set();
  for (const [i,name] of header.entries()) {
    const key=columnFields.find(field=>fields[field].includes(label(name)));
    if (key && !used.has(key)) { map[i]=key; used.add(key); }
  }
  return map;
}

export function inferHeader(rows) {
  let index=-1, high=1;
  for (const [i,row] of rows.slice(0,40).entries()) {
    const score=inferMapping(row).filter(Boolean).length;
    if (score>high) { index=i; high=score; }
  }
  return index;
}

export function readDelimited(text,tr=String) {
  const invalid=()=>Error(tr('راجع تنسيق CSV وترتيب الأعمدة وأدخل من حركة واحدة إلى 100 حركة.'));
  const lines=text.replace(/^\uFEFF/,'').split(/\r\n?|\n/).filter(line=>line.trim());
  if (!lines.length || lines.length>maxRecords || text.includes('\0')) throw invalid();
  const explicit=lines[0].match(/^sep=([,;\t|])$/i)?.[1];
  if (explicit) lines.shift();
  function parse(line,delimiter) {
    let value='',quote=false,closed=false;
    const row=[];
    for (let i=0;i<line.length;i++) {
      const c=line[i];
      if (!quote && c===delimiter) {
        row.push(value.trim());
        if (row.length>=maxColumns) return null;
        value=''; closed=false;
      } else if (c==='"') {
        if (quote && line[i+1]==='"') { value+=c; i++; }
        else if (quote) { closed=true; quote=false; }
        else if (!closed && !value.trim()) quote=true;
        else return null;
      } else if (!closed || c.trim()==='') value+=c;
      else return null;
    }
    return quote?null:[...row,value.trim()];
  }
  const choices=explicit?[explicit]:[',',';','\t','|'];
  const rated=choices.map(delimiter=>{
    const widths=new Map();
    let score=0, matching=0;
    for (const line of lines.slice(0,40)) {
      const row=parse(line,delimiter);
      if (!row || row.length<2) continue;
      const count=(widths.get(row.length) || 0)+1;
      widths.set(row.length,count);
      matching=Math.max(matching,inferMapping(row).filter(Boolean).length);
      score=Math.max(score,count);
    }
    return {delimiter,score:score+(matching>1?matching*40:0)};
  }).sort((a,b)=>b.score-a.score);
  const rows=lines.map(line=>parse(line,rated[0].delimiter));
  if (!rated[0].score || rows.some(row=>!row)) throw invalid();
  // An unquoted thousands separator would shift the remaining cells and
  // could turn a transaction for 1,250 into 1. Flag its row for review.
  const header=inferHeader(rows);
  if (header>=0 && rows.slice(header+1).some(row=>row.length>rows[header].length)) throw invalid();
  return rows;
}

export function inferFormats(rows,map) {
  const dateIndex=map.indexOf('date');
  const amounts=map.map((name,index)=>['amount','withdrawal','deposit'].includes(name)?index:-1).filter(i=>i>=0);
  let dateFormat='dmy', decimal='.';
  for (const row of rows) {
    const date=numeric(row[dateIndex] || '');
    if (/^\d{1,2}[./-](?:1[3-9]|[23]\d)[./-]\d{4}$/.test(date)) dateFormat='mdy';
    for (const column of amounts) {
      const value=numeric(row[column] || '');
      if (/\d{1,3}(?:\.\d{3})*,\d{1,2}$/.test(value)) decimal=',';
    }
  }
  return {dateFormat,decimal};
}

function statementDate(cell,format) {
  const m=/^(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})(?:[ T]\d\d?:\d\d(?::\d\d)?)?$/.exec(numeric(cell));
  if (!m) return '';
  const [,a,b,c]=m;
  const [year,month,day]=a.length===4?[a,b,c]:format==='mdy'?[c,a,b]:[c,b,a];
  const value=[year,month.padStart(2,'0'),day.padStart(2,'0')].join('-');
  return validDay(value)?value:'';
}

function direction(s) {
  const key=label(s);
  if (['dr','d','debit','payment','withdrawal','مدين','دفع','سحب','خصم','निकासी'].includes(key)) return -1;
  if (['cr','c','credit','receipt','deposit','دائن','قبض','إيداع','ايداع','जमा'].includes(key)) return 1;
  return 0;
}

// Reject ambiguous grouping and excess non-zero decimals instead of rounding.
function readMoney(value,precision,decimal,indicator='') {
  let raw=numeric(value).replace(/−/g,'-').replace(/[\u00a0\u202f]/g,' ');
  const marker=/(?:^([a-z]{1,2})\s*|\s*([a-z]{1,2})$)/i.exec(raw);
  const annotated=marker && direction(marker[1]||marker[2]);
  if (marker && !annotated) return null;
  if (marker) raw=raw.replace(marker[0],'').trim();
  const sign=direction(indicator);
  if (indicator && !sign || annotated && sign && annotated!==sign) return null;
  if (/^\([\d,.٫٬ ]+\)$/.test(raw)) raw='-'+raw.slice(1,-1);
  if (/^[\d,.٫٬ ]+-$/.test(raw)) raw='-'+raw.slice(0,-1);
  if (decimal===',') raw=raw.replace(/[.,]/g,ch=>ch===','?'.':',');
  raw=raw.replace(/٬/g,',').replace(/٫/g,'.');
  if (!/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+)(?:\.\d+)?$/.test(raw)) return null;
  raw=raw.replace(/[, ]/g,'');
  if (/^[+-]?0+(?:\.0+)?$/.test(raw)) return 0;
  const parsed=walletMinor(raw,precision);
  return parsed && (sign || annotated)?(sign || annotated)*Math.abs(parsed):parsed;
}

export function statementPreview(rows,{header,map,dateFormat='dmy',decimal='.',account,from,to,existing=new Map()},tr=String) {
  const {precision,currency}=account;
  const split=map.includes('withdrawal') || map.includes('deposit');
  if (map.includes('amount')===split || !map.includes('date') || !(map.includes('reference') || map.includes('description')) ||
      split && map.includes('direction') || map.some((key,i)=>key && (!columnFields.includes(key) || map.indexOf(key)!==i)))
    throw Error(tr('اختر التاريخ والمرجع أو البيان، ثم المبلغ أو عمودي السحب والإيداع.'));
  const first=new Map();
  return rows.slice(header+1).map((row,index)=>{
    const cell=key=>row[map.indexOf(key)]?.trim() || '';
    const reference=cell('reference') || cell('description');
    const description=cell('description').replace(/\s+/g,' ');
    const date=statementDate(cell('date'),dateFormat);
    const money=key=>!cell(key) || cell(key)==='-' ? 0:readMoney(cell(key),precision,decimal);
    const withdrawal=money('withdrawal'),deposit=money('deposit');
    const amount=split?withdrawal==null || deposit==null || withdrawal && deposit?null:
      Math.abs(deposit)-Math.abs(withdrawal):readMoney(cell('amount'),precision,decimal,cell('direction'));
    const balance=cell('balance')?readMoney(cell('balance'),precision,decimal):null;
    const memo=description===reference?'':description;
    const item={index:index+header+1,date,reference,memo,amount,balance};
    const old=existing.get(reference);
    if (!date || date<from || date>to) item.error=tr('تاريخ المطابقة غير متاح');
    else if (!validReference(reference)) item.error=tr('راجع مرجع كشف البنك وتأكد من عدم تكراره.');
    else if (memo.length>250 || /[\p{Cc}\p{Cf}\uFFFD]/u.test(memo)) item.error=tr('راجع بيان الحركة وحدّه الأقصى 250 حرفًا.');
    else if (map.includes('currency') && cell('currency').toUpperCase()!==currency) item.error=tr('عملة الحركة لا تطابق عملة الحساب.');
    else if (!amount) item.error=tr('راجع المبلغ وإشارته');
    else if (old) item.error=old.date===date && old.amount===amount?tr('مرجع مكرر'):tr('المرجع موجود بتاريخ أو مبلغ مختلف.');
    else if (first.has(reference)) {
      const prior=first.get(reference);
      item.error=tr('مرجع مكرر');
      if (prior.date!==date || prior.amount!==amount) prior.error=item.error;
    } else first.set(reference,item);
    return item;
  });
}

export function stagedMovement(item,precision) {
  const n=String(Math.abs(item.amount)).padStart(precision+1,'0');
  return {date:item.date,reference:item.reference,memo:item.memo,direction:item.amount<0?'payment':'receipt',
    amount:precision?n.slice(0,-precision)+'.'+n.slice(-precision):n};
}
