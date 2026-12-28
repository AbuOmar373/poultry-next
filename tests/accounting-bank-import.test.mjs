import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import {inferFormats,inferHeader,inferMapping,readDelimited,statementPreview,stagedMovement} from '../app/accounts/_components/banking/statement-import.js';
import {pageRows,readStatementFile,readWorkbook} from '../app/accounts/_components/banking/statement-files.js';
import {regionRows} from '../app/accounts/_components/banking/statement-region.js';

const account={currency:'KWD',precision:3};
const config={account,from:'2025-01-01',to:'2025-02-28'};
function preview(text,options={}) {
  const rows=readDelimited(text);
  const header=inferHeader(rows);
  return statementPreview(rows,{header,map:inferMapping(rows[header]),...config,...options});
}

test('يستورد كشفًا عربيًا بأعمدة سحب وإيداع مستقلة ويحفظ الدقة والتاريخ والبيان',()=>{
  const header='التاريخ;المرجع;مدين;دائن;العملة;البيان;الرصيد\n';
  const [first,second]=preview('\uFEFFكشف الحساب\n'+header+
    '٢١/١/٢٠٢٥;R-1;١٬٢٣٤٫٠٠١;;KWD;"تحويل; ""مورد""";-5.4\r\n'+
    '2025-02-07;R-2;0;٠٫٠٠٢;kwd;وارد;2500');
  assert.equal(first.error,undefined);
  assert.deepEqual(stagedMovement(first,3),{date:'2025-01-21',reference:'R-1',memo:'تحويل; "مورد"',direction:'payment',amount:'1234.001'});
  assert.equal(first.balance,-5400);
  assert.equal(second.amount,2);
  assert.equal(stagedMovement(second,3).amount,'0.002');
  assert.equal(deriveAmount('2025-01-15\tX\tDR 1,000.001'),-1000001);
  function deriveAmount(row) { return preview('date\tref\tamount\n'+row)[0].amount; }
});

test('يراجع اتجاه الحركة والتنسيق والعملة ويرفض فقدان الدقة أو التواريخ الملتبسة',()=>{
  const header='date|reference|amount|debit/credit|currency\n';
  const [a,b,c,d,e,f,g]=preview(header+
    '1/31/2025|A|1.345,12|CR|KWD\n'+
    '1/12/2025|B|0,0020|مدين|KWD\n'+
    '01/13/2025|C|0,0001|CR|KWD\n'+
    '02/29/2025|D|10|DR|KWD\n'+
    '2/20/2025|E|10|CR|USD\n'+
    '2/21/2025|F|1 CR|DR|KWD\n'+
    '2/24/2025|G|(25)||KWD',{decimal:',',dateFormat:'mdy'});
  assert.equal(a.amount,1345120);
  assert.equal(b.amount,-2);
  assert.equal(b.date,'2025-01-12');
  assert(c.error && d.error && e.error && f.error);
  assert.equal(g.amount,-25000);
  assert.deepEqual(inferFormats([['1/31/2025','A','1.234,56']],['date','reference','amount']),{dateFormat:'mdy',decimal:','});
  assert.throws(()=>preview('date;ref;amount;debit\n2025-02-01;A;10;10'));
  assert(preview('date,reference,debit,credit\n2025-01-01,A,1,2')[0].error);
  assert(preview('date,reference,amount\n2025-01-01,A,1.001',{account:{precision:0,currency:'JPY'}})[0].error);
});

test('تعزل المعاينة الحركات المتكررة والمتعارضة وتستبعد المراجع غير الصالحة',()=>{
  const existing=new Map([['R',{date:'2025-01-01',amount:1000}],['S',{date:'2025-01-01',amount:-1000}]]);
  const values=['R,1','S,1','A,1','A,2','B,1','B,1','=2,1','bad,1e2','C,0','D,1.000'];
  const items=preview('date,ref,amount\n'+values.map(s=>'2025-01-01,'+s).join('\n'),{existing});
  assert.notEqual(items[0].error,items[1].error);
  assert.deepEqual(items.filter(item=>!item.error).map(item=>item.reference),['B','D']);
  assert.throws(()=>readDelimited('date,ref,amount\n2025-01-01,"bad,1'));
  assert.throws(()=>readDelimited('date,ref,amount\n2025-01-01,X,1,250'));
  assert.throws(()=>readDelimited('a,b,c\n'.repeat(601)));
  assert.throws(()=>readDelimited('a,'.repeat(50)));
  assert.throws(()=>statementPreview([['a']],{...config,header:-1,map:['date','amount','amount','reference']}));
});

test('تقرأ المعاينة أوراق Excel الظاهرة وتفصل حقول التاريخ والصيغ وجداول PDF ذات الخانات الفارغة',async()=>{
  const wb=new ExcelJS.Workbook();
  const sheet=wb.addWorksheet('Local');
  sheet.addRows([['Date','Reference','Amount'],[new Date('2025-01-03'),'X',4.01],['2025-01-14','Y',{formula:'1+1',result:2}]]);
  const hidden=wb.addWorksheet('Archive',{state:'hidden'});
  hidden.addRow(['Do','not','read']);
  const bytes=await wb.xlsx.writeBuffer();
  const tables=await readWorkbook(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));
  assert.equal(tables.length,1);
  assert.deepEqual(tables[0].rows[1],['2025-01-03','X','4.01']);
  assert.equal(tables[0].rows[2][2],'');
  await assert.rejects(readWorkbook(new ArrayBuffer(8)));
  await assert.rejects(readStatementFile({name:'sample.xlsx',size:3*1024**2},String));
  const marks=(y,cols)=>cols.map((str,i)=>({str,width:50,transform:[1,0,0,1,i*100,y]}));
  const rows=pageRows([...marks(20,['Date','Reference','Debit','Credit']),
    ...marks(10,['2025-01-01','A','','50']),...marks(0,['2025-01-01','B','10',''])]);
  const items=statementPreview(rows,{...config,header:0,map:inferMapping(rows[0])});
  assert.deepEqual(items.map(item=>item.amount),[50000,-10000]);
  const runs=[...marks(40,['Date','Reference','Amount']),...marks(25,['2025-01-01','A','5']),
    ...marks(0,['2025-01-01','B','25'])].map(item=>({...item,height:10}));
  const cropped=regionRows({runs,height:100},[0,50,300,85]);
  assert.deepEqual(cropped,[['Date','Reference','Amount'],['2025-01-01','A','5']]);
});
