import assert from 'node:assert/strict';
import test from 'node:test';
import {attachmentFile,attachmentValue,visibleAttachments} from '../lib/stock-attachments.mjs';
import {runMigrations} from '../lib/database.mjs';
import {isolate} from './fixtures/isolate.mjs';
import {stockFixture,date,feed} from './fixtures/stock-api.mjs';

const pdf=Buffer.from('%PDF-1.4\n%%EOF').toString('base64');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const path='inventory/attachments',kind='stock-custom-fields',target='stock-purchase-order';
const file={fieldname:'custom_file',fieldtype:'Attach',label:'المستند'};
const pic={fieldname:'custom_pic',fieldtype:'Attach Image',label:'الصورة'};
const group={fieldname:'custom_table',fieldtype:'Table',label:'العينات',fields:[pic]};
const meta={fields:[file,group],items:[file,group]};
const item={...feed,qty:1,price:10};
const order={date,dueDate:date,action:'draft',party:'مورد',lines:[item]};
const upload={name:'شهادة.pdf',field:'fields.custom_file',data:pdf,target};
const image={...upload,name:'عينة.PNG',data:png,field:'items.custom_table.custom_pic'};
const get=id=>path+'?id='+id;

test('التحقق من النوع الفعلي والحد الأقصى للمرفق قبل التخزين',()=>{
  assert.deepEqual(attachmentFile(upload),{name:upload.name,type:'application/pdf',size:14});
  assert.deepEqual(attachmentFile(image,true),{name:image.name,type:'image/png',size:68});
  assert.throws(()=>attachmentFile(upload,true));
  const tooWide=Buffer.from(png,'base64');
  tooWide.writeUInt32BE(65535,16);
  for (const attempt of [
    {name:'../x.pdf'},{name:'x\n.pdf'},{name:'x\u202e.pdf'},{name:'x\ud800.pdf'},{name:'x.exe'},{name:' '.repeat(129)+'.pdf'},
    {data:png},{data:pdf+' '},{data:Buffer.from('%PDF-1.4').toString('base64')},
    {name:'x.jpg',data:Buffer.from([255,216,255,217]).toString('base64')},
    {name:'x.png',data:tooWide.toString('base64')},{data:Buffer.alloc(512*1024+1).toString('base64')},
  ]) assert.throws(()=>attachmentFile({...upload,...attempt}));
});

test('معرّف مخفي أو نص يحمل معرّفًا لا يمنح صلاحية الوصول إلى الملف',()=>{
  const id='08afdb88-9422-4136-858a-65503013aac0';
  const stockAttachments=[{id,committed:true,type:'application/pdf',size:14,name:'test.pdf',actor:'other'}];
  const hidden={...file,permlevel:2};
  const draft={type:'purchase',customFieldMeta:[hidden],customFields:{custom_file:id}};
  const data={stockAttachments,stockActor:'accountant',stockRole:'accountant',purchaseDrafts:[draft],
    professional:[{kind,code:'purchase',fields:[hidden]}]};
  assert.throws(()=>attachmentValue(data,file,id));
  assert.throws(()=>attachmentValue(data,pic,id,{trusted:true}));
  assert.throws(()=>attachmentValue({...data,stockRole:undefined},file,id));
  assert.equal(attachmentValue({...data,stockRole:'owner'},file,id),id);
  assert.deepEqual(visibleAttachments({stockAttachments,events:[{...draft,customFieldMeta:[{...file,fieldtype:'Data'}]}]}),[]);
  const approval={kind:'stock-approval',effects:[draft]};
  assert.deepEqual(visibleAttachments({stockAttachments,professional:[approval]}),[
    {id,name:'test.pdf',type:'application/pdf',size:14}]);
});

test('رفع خاص مؤقت للمستند والصنف والجداول المتداخلة ومنع كشف الملفات بعد تغيير الصلاحيات',async t=>{
  await isolate(t);
  await runMigrations();
  const {command,state,staff,api}=await stockFixture('attachment-test');
  await staff('accountant');
  await staff('warehouse');
  await command(kind,target,0,meta);
  const stage=await api(path,upload,201);
  assert.deepEqual(Object.keys(stage).sort(),['id','name','size','type']);
  assert.equal((await api(get(stage.id))).data,pdf);
  assert.equal(JSON.stringify(await state()).includes(stage.id),false);
  await api(get(stage.id),undefined,400,'accountant');
  await api(get(stage.id),undefined,403,'warehouse');
  await api(path,{action:'discard',id:stage.id},400,'accountant');
  await api(path,{action:'discard',id:stage.id},201);
  await api(get(stage.id),undefined,400);
  await api(path,{...upload,field:image.field},400);
  await api(path,{...upload,field:'fields.custom_nonexistent'},400);
  await api(path,{...upload,target:{toString:'purchase'}},400);
  await api(path,{...image,data:'invalid'},400);
  const parent=await api(path,upload,201,'accountant');
  const child=await api(path,image,201,'accountant');
  const itemFile=await api(path,{...upload,field:'items.custom_file'},201,'accountant');
  await command(target,'P',0,{...order,customFields:{custom_file:itemFile.id}},400,'accountant');
  await command(target,'P',0,{...order,customFields:{custom_file:'https://example.com/file.pdf'}},400);
  const customFields={custom_file:parent.id,items:[{custom_file:itemFile.id,custom_table:[{custom_pic:child.id}]}]};
  const doc=await command(target,'P',0,{...order,customFields},200,'accountant');
  assert.deepEqual(doc.customFields.items[0],customFields.items[0]);
  const snapshot=await state();
  assert.deepEqual(snapshot.stockAttachments.map(m=>m.id).sort(),[parent.id,child.id,itemFile.id].sort());
  assert(!JSON.stringify(snapshot).includes(png));
  assert(!JSON.stringify(snapshot).includes(pdf));
  const staged=await api(path,upload,201);
  const {stockFiles}=await api('backup');
  assert.equal(stockFiles.length,6);
  assert.ok(!stockFiles.some(r=>r.code===staged.id));
  assert.equal(JSON.parse(stockFiles.find(r=>r.kind==='stockFile' && r.code===child.id).payload).data,png);
  await api('backup',undefined,403,'accountant');
  assert.equal((await api(get(child.id))).data,png);
  await api(path,{action:'discard',id:child.id},400,'accountant');
  await command(kind,target,1,{fields:[{...file,permlevel:2}],items:[]});
  assert.deepEqual((await state('accountant')).stockAttachments ?? [],[]);
  for (const file of [child,parent,itemFile]) await api(get(file.id),undefined,400,'accountant');
  await api(path,upload,400,'accountant');
  assert.equal((await api(get(parent.id))).data,pdf);
  const another=await stockFixture('attachment-other');
  await another.api(get(parent.id),undefined,400);
});

test('تثبيت مرفقات الفاتورة والمسودة وانتهاء المرفق المتروك وحذف بياناته فقط',async t=>{
  const transact=await isolate(t);
  await runMigrations();
  const {api,command,staff,post,state}=await stockFixture('attachment-life');
  await staff('accountant');
  await command(kind,'purchase',0,meta);
  const attach=fields=>api(path,{...fields,target:'purchase'},201,'accountant');
  const doc=await attach(upload);
  const photo=await attach(image);
  const unused=await attach(upload);
  const event={type:'purchase',date,ref:'PD',party:'مورد',lines:[item],
    customFields:{custom_file:doc.id,items:[{custom_table:[{custom_pic:photo.id}]}]}};
  const saved=await api('accounting/purchase-draft',{action:'save',version:0,event},201,'accountant');
  assert.equal((await state()).stockAttachments.length,2);
  await api(path,{action:'discard',id:photo.id},400,'accountant');
  await api('accounting/purchase-draft',{action:'submit',drafts:[{originalRef:'PD',version:saved.version}]});
  assert.equal((await api(get(doc.id),undefined,200,'accountant')).data,pdf);
  const stage={kind:'stockAttachment',code:unused.id};
  await transact(async db=>{
    const records=db.manager.getRepository('masters');
    const file=await records.findOneByOrFail(stage);
    await records.update(stage,{payload:JSON.stringify({...JSON.parse(file.payload),createdAt:'2024-01-01T00:00:00Z'})});
  });
  await api(get(unused.id),undefined,400,'accountant');
  const quick={type:'purchase',ref:'QUICK',...feed,party:'مورد',qty:2,price:10};
  await post({...quick,customFields:{custom_file:unused.id}},400,'accountant');
  const quickFile=await attach(upload);
  await post({...quick,customFields:{custom_file:quickFile.id}},201,'accountant');
  const committed=(await state('accountant')).stockAttachments.map(m=>m.id).sort();
  assert.deepEqual(committed,[doc.id,photo.id,quickFile.id].sort());
  await transact(async db=>{
    const records=db.manager.getRepository('masters');
    assert.equal(await records.countBy({code:unused.id}),0);
    assert.equal(await records.countBy({code:photo.id}),2);
  },false);
  await command(kind,'purchase',1,{fields:[],items:[]});
  await api(get(photo.id),undefined,400,'accountant');
  await api(get(quickFile.id),undefined,400,'accountant');
  assert.equal((await api(get(quickFile.id))).data,pdf);
});
