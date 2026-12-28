import {inferHeader,maxRecords,maxColumns,readDelimited} from './statement-import.js';

export class StatementFileError extends Error {}
const oversized=tr=>new StatementFileError(tr('تجاوز الكشف حدود الحجم أو عدد الصفوف أو الأعمدة.'));
const invalid=tr=>new StatementFileError(tr('تعذّرت قراءة جدول الكشف. راجع نوع الملف وتنسيقه.'));
const checked=(rows,tr)=>{
  if (!rows.length || !rows.some(row=>row.length>=2)) throw invalid(tr);
  if (rows.length>maxRecords || rows.some(row=>row.length>maxColumns)) throw oversized(tr);
  return rows;
};

// Check the declared uncompressed workbook size before opening a ZIP. This
// also excludes ZIP64 archives and encrypted files from the local preview.
function inspectZip(buffer,tr) {
  const data=new DataView(buffer);
  let offset=data.byteLength-22;
  while (offset>=0 && data.getUint32(offset,true)!==0x06054b50) offset--;
  if (offset<0) throw invalid(tr);
  const count=data.getUint16(offset+10,true);
  if (count>400) throw oversized(tr);
  let p=data.getUint32(offset+16,true), total=0;
  for (let i=0;i<count;i++) {
    if (p+46>offset || data.getUint32(p,true)!==0x02014b50 || data.getUint16(p+8,true)&1) throw invalid(tr);
    total+=data.getUint32(p+24,true);
    if (total>12*1024*1024) throw oversized(tr);
    p+=46+data.getUint16(p+28,true)+data.getUint16(p+30,true)+data.getUint16(p+32,true);
  }
}

export async function readWorkbook(buffer,tr=String) {
  inspectZip(buffer,tr);
  const {default:ExcelJS}=await import('exceljs/dist/exceljs.bare.min.js');
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(buffer,{ignoreNodes:['drawing','picture','hyperlinks','mergeCells','dataValidations']});
  const tables=[];
  for (const sheet of book.worksheets) {
    if (sheet.state!=='visible') continue;
    if (sheet.rowCount>maxRecords || sheet.columnCount>maxColumns || tables.length>=12) throw oversized(tr);
    const rows=[];
    sheet.eachRow(row=>{
      if (row.hidden) return;
      const values=Array(row.cellCount).fill('');
      row.eachCell((cell,i)=>{
        const v=cell.value;
        if (v instanceof Date) values[i-1]=v.toISOString().slice(0,10);
        else if (v?.formula || v?.sharedFormula || v?.error) values[i-1]='';
        else values[i-1]=cell.text.trim();
      });
      rows.push(values);
    });
    if (rows.some(row=>row.length>=2)) tables.push({name:sheet.name,rows:checked(rows,tr)});
  }
  if (!tables.length) throw invalid(tr);
  return tables;
}

// PDF text operators are glyph runs, not cells. Keep the actual x positions
// of columns so a missing debit/credit cell never shifts the other amount.
export function pageRows(items,tr=String) {
  const bands=[];
  const runs=items.filter(item=>item.str?.trim()).map(item=>({
    x:item.transform[4], y:item.transform[5], right:item.transform[4]+item.width, text:item.str.trim(),
  })).sort((a,b)=>b.y-a.y || a.x-b.x);
  for (const run of runs) {
    if (!bands.length || Math.abs(bands.at(-1)[0].y-run.y)>2) bands.push([]);
    bands.at(-1).push(run);
  }
  if (bands.length>maxRecords) throw oversized(tr);
  const lines=bands.map(band=>{
    const cells=[];
    for (const run of band.sort((a,b)=>a.x-b.x)) {
      const prev=cells.at(-1);
      if (prev && run.x-prev.right<7) {
        prev.text+=' '+run.text;
        prev.right=Math.max(prev.right,run.right);
      } else cells.push({...run});
    }
    return cells;
  });
  const raw=lines.map(line=>line.map(cell=>cell.text));
  const header=inferHeader(raw);
  if (header<0) return raw;
  const columns=lines[header];
  const mid=cell=>(cell.x+cell.right)/2;
  const gaps=columns.slice(1).map((column,i)=>(columns[i].right+column.x)/2);
  return lines.map(line=>{
    if (line.length>=columns.length) return line.map(c=>c.text);
    const row=Array(columns.length).fill('');
    for (const cell of line) {
      const i=gaps.findIndex(gap=>mid(cell)<gap);
      const column=i<0?gaps.length:i;
      row[column]=[row[column],cell.text].filter(Boolean).join(' ');
    }
    return row;
  });
}

async function readPDF(buffer,tr,password) {
  const pdf=await import('pdfjs-dist/build/pdf.mjs');
  pdf.GlobalWorkerOptions.workerSrc=new URL('pdfjs-dist/build/pdf.worker.min.mjs',import.meta.url).toString();
  const task=pdf.getDocument({data:new Uint8Array(buffer),password,disableFontFace:true,useSystemFonts:false,
    useWorkerFetch:false,useWasm:false,isEvalSupported:false,stopAtErrors:true});
  try {
    const doc=await task.promise;
    if (doc.numPages>30) throw oversized(tr);
    const tables=[];
    let count=0;
    for (let page=1;page<=doc.numPages;page++) {
      const handle=await doc.getPage(page);
      const {items}=await handle.getTextContent();
      if (items.length>20000) throw oversized(tr);
      // Retain plain text positions only, never the PDF or its password.
      const viewport=handle.getViewport({scale:1});
      const {width,height}=viewport;
      const runs=items.filter(t=>t.str?.trim()).map(item=>{
        const [x,y]=viewport.convertToViewportPoint(item.transform[4],item.transform[5]);
        return {str:item.str,width:item.width,height:item.height,transform:[1,0,0,1,x,height-y]};
      });
      const rows=pageRows(runs,tr);
      count+=rows.length;
      if (count>maxRecords) throw oversized(tr);
      if (rows.some(row=>row.length>=2))
        tables.push({name:tr('الصفحة')+' '+page,rows:checked(rows,tr),page:{width,height,runs}});
      handle.cleanup();
    }
    if (!tables.length) throw new StatementFileError(tr('لم تُكتشف جداول نصية في PDF. استخدم كشفًا نصيًا أو ملف CSV.'));
    if (tables.length>1) tables.unshift({name:tr('جميع الصفحات'),rows:tables.flatMap(table=>table.rows)});
    return tables;
  } finally { await task.destroy(); }
}

export async function readStatementFile(file,tr,password) {
  const pdf=/\.pdf$/i.test(file.name), spreadsheet=/\.xlsx$/i.test(file.name);
  if (pdf || spreadsheet) {
    if (file.size>(pdf?8:2)*1024*1024) throw oversized(tr);
    const data=await file.arrayBuffer();
    return pdf?readPDF(data,tr,password):readWorkbook(data,tr);
  }
  if (file.size>256*1024) throw new StatementFileError(tr('الحد الأقصى لحجم الكشف 256 كيلوبايت.'));
  const data=await file.arrayBuffer();
  const encoding=new DataView(data).byteLength>=2 && new DataView(data).getUint16(0,true)===0xfeff?'utf-16le':'utf-8';
  const text=new TextDecoder(encoding,{fatal:true}).decode(data);
  try { return [{name:file.name,rows:readDelimited(text,tr)}]; }
  catch (error) { throw new StatementFileError(error.message); }
}
